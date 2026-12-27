/* Charter & Crown — playable digital implementation */
(function () {
  'use strict';

  const CC = window.CC;
  const SAVE_KEY = 'charterAndCrown.save.v1';
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
  const ORDER_KEYS = ['charter', 'raise', 'harvest', 'muster', 'trade', 'court'];
  const TERRAIN_KEYS = ['plains', 'forest', 'highlands', 'coast', 'ruins'];
  const AI_NAMES = ['Lady Elowen', 'Lord Maddox', 'Dame Sabine', 'Prince Orin', 'Chancellor Vale'];
  const NEIGHBOR_OFFSETS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

  const RESOURCE_META = {
    grain: { name: 'Grain', short: 'Grain', icon: 'wheat' },
    wood: { name: 'Wood', short: 'Wood', icon: 'wood' },
    stone: { name: 'Stone', short: 'Stone', icon: 'stone' },
    gold: { name: 'Gold', short: 'Gold', icon: 'coin' }
  };

  const ORDER_BONUS_SHORT = {
    charter: '+1 resource of the hex',
    raise: 'Save 1 Wood or 1 Stone',
    harvest: '+1 Grain or +1 Wood',
    muster: '+1 strength in one Skirmish',
    trade: '+1 Gold',
    court: '+1 Influence'
  };

  let state = null;
  let flowTimer = null;
  let aiMusterTimer = null;
  let toastTimer = null;
  let toastId = 0;

  const ui = {
    setup: { players: 4, mode: 'solo', name: '', house: 'vance' },
    codexOpen: false,
    codexTab: 'rules',
    inspectIndex: null,
    confirmNew: false,
    hideResult: false,
    toast: null
  };

  /* ============================================================
     Small utilities
     ============================================================ */
  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function unique(arr) { return Array.from(new Set(arr)); }
  function pName(p) { return state.players[p].name; }
  function houseOf(p) { return CC.HOUSES_BY_ID[state.players[p].house]; }
  function P(p) { return state.players[p]; }
  function hexAt(i) { return state.hexes[i]; }
  function key(q, r) { return q + ',' + r; }
  function totalBannersAt(i) { return state.hexes[i].banners.reduce((a, b) => a + b, 0); }
  function enemyBannersAt(i, p) {
    const bs = state.hexes[i].banners;
    let t = 0;
    for (let q = 0; q < bs.length; q++) if (q !== p) t += bs[q];
    return t;
  }
  function clearTimers() {
    if (flowTimer) { clearTimeout(flowTimer); flowTimer = null; }
    if (aiMusterTimer) { clearTimeout(aiMusterTimer); aiMusterTimer = null; }
  }
  function scheduleFlow(fn, ms) {
    if (flowTimer) clearTimeout(flowTimer);
    flowTimer = setTimeout(function () { flowTimer = null; fn(); }, ms == null ? 550 : ms);
  }
  function scheduleAIMuster(ms) {
    if (aiMusterTimer) clearTimeout(aiMusterTimer);
    aiMusterTimer = setTimeout(function () { aiMusterTimer = null; runAIMusterNext(); }, ms == null ? 420 : ms);
  }

  /* Stateful deterministic RNG so a saved realm resumes exactly. */
  function rand() {
    state.rngState = (Math.imul(state.rngState || 1, 1664525) + 1013904223) >>> 0;
    return state.rngState / 4294967296;
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  function logEvent(text, tone) {
    if (!state) return;
    state.log.push({ round: state.round || 1, text: text, tone: tone || 'normal' });
    if (state.log.length > 180) state.log = state.log.slice(-180);
  }

  function showToast(text, tone) {
    ui.toast = { text: text, tone: tone || '', id: ++toastId };
    const myId = ui.toast.id;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (ui.toast && ui.toast.id === myId) {
        ui.toast = null;
        const el = document.getElementById('toast-root');
        if (el) el.innerHTML = '';
      }
    }, 2700);
    const root = document.getElementById('toast-root');
    if (root) root.innerHTML = '<div class="toast ' + esc(tone || '') + '">' + esc(text) + '</div>';
  }

  function save() {
    try {
      if (state) localStorage.setItem(SAVE_KEY, JSON.stringify(state));
      else localStorage.removeItem(SAVE_KEY);
    } catch (err) { /* file:// storage can be disabled — the game still works in this tab. */ }
  }
  function loadSaved() {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const s = JSON.parse(raw);
      if (!s || s.version !== 1 || !Array.isArray(s.players) || !Array.isArray(s.hexes) || s.players.length < 4) return null;
      return s;
    } catch (err) { return null; }
  }

  /* ============================================================
     Realm construction
     ============================================================ */
  function pickStartSeats(coords, playerCount) {
    const distOf = function (c) { return Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.s)); };
    const maxD = Math.max.apply(null, coords.map(distOf));
    const rim = coords.filter(function (c) { return distOf(c) === maxD; }).map(function (c) {
      return {
        key: key(c.q, c.r),
        angle: (Math.atan2(1.5 * c.r, Math.sqrt(3) * (c.q + c.r / 2)) + 2 * Math.PI) % (2 * Math.PI)
      };
    });
    const idealGap = (2 * Math.PI) / playerCount;
    let best = null;
    const steps = rim.length * 4;
    for (let k = 0; k < steps; k++) {
      const base = (k / steps) * 2 * Math.PI;
      const chosen = new Map();
      for (let i = 0; i < playerCount; i++) {
        const target = (base + i * idealGap) % (2 * Math.PI);
        let bestHex = null, bestDiff = Infinity;
        rim.forEach(function (h) {
          let diff = Math.abs(h.angle - target);
          if (diff > Math.PI) diff = 2 * Math.PI - diff;
          if (diff < bestDiff) { bestDiff = diff; bestHex = h; }
        });
        if (bestHex) chosen.set(bestHex.key, bestHex.angle);
      }
      if (chosen.size < playerCount) continue;
      const angles = Array.from(chosen.values()).sort(function (a, b) { return a - b; });
      let minGap = Infinity;
      for (let i = 0; i < angles.length; i++) {
        const gap = i === angles.length - 1 ? angles[0] + 2 * Math.PI - angles[i] : angles[i + 1] - angles[i];
        if (gap < minGap) minGap = gap;
      }
      if (!best || minGap > best.minGap + 1e-12) {
        best = { minGap: minGap, keys: Array.from(chosen.keys()) };
      }
    }
    const result = best ? best.keys : [];
    result.sort(function (a, b) {
      const ka = rim.findIndex(function (x) { return x.key === a; });
      const kb = rim.findIndex(function (x) { return x.key === b; });
      return rim[ka].angle - rim[kb].angle;
    });
    return result;
  }

  function buildRealm() {
    const n = state.players.length;
    const radius = n === 4 ? 3 : 4;
    const coords = [];
    for (let q = -radius; q <= radius; q++) {
      for (let r = -radius; r <= radius; r++) {
        const s = -q - r;
        if (Math.abs(s) > radius) continue;
        const dist = Math.max(Math.abs(q), Math.abs(r), Math.abs(s));
        if (n === 5 && dist === 4) {
          const edgeOffset = Math.min(Math.abs(q), Math.abs(r), Math.abs(s));
          if (edgeOffset % 2 !== 0) continue;
        }
        coords.push({ q: q, r: r, s: s });
      }
    }

    const seatKeys = pickStartSeats(coords, n);
    const nonCenter = coords.filter(function (c) { return c.q !== 0 || c.r !== 0; });
    const ratios = [['plains', 0.25], ['forest', 0.22], ['highlands', 0.22], ['coast', 0.18], ['ruins', 0.13]];
    const basePool = [];
    ratios.forEach(function (pair) {
      const count = Math.round(nonCenter.length * pair[1]);
      for (let i = 0; i < count; i++) basePool.push(pair[0]);
    });
    while (basePool.length < nonCenter.length) basePool.push('plains');
    const terrainDeck = shuffle(basePool.slice(0, nonCenter.length));

    /* Starting seats are never Ancient Ruins: swap any ruins tile with a non-seat, non-ruins tile. */
    const seatSet = new Set(seatKeys);
    for (let i = 0; i < nonCenter.length; i++) {
      const k = key(nonCenter[i].q, nonCenter[i].r);
      if (!seatSet.has(k) || terrainDeck[i] !== 'ruins') continue;
      const j = nonCenter.findIndex(function (c, idx) {
        return idx !== i && !seatSet.has(key(c.q, c.r)) && terrainDeck[idx] !== 'ruins';
      });
      if (j !== -1) { terrainDeck[i] = terrainDeck[j]; terrainDeck[j] = 'ruins'; }
    }

    let tIdx = 0;
    const hexes = coords.map(function (c) {
      const isCenter = c.q === 0 && c.r === 0;
      const terrain = isCenter ? 'citadel' : terrainDeck[tIdx++];
      const seatIdx = seatKeys.indexOf(key(c.q, c.r));
      return {
        q: c.q, r: c.r, s: c.s, dist: Math.max(Math.abs(c.q), Math.abs(c.r), Math.abs(c.s)),
        terrain: terrain, home: seatIdx >= 0 ? seatIdx : null,
        building: null, buildingOwner: null, banners: new Array(n).fill(0),
        ruinsClaimed: false, nb: []
      };
    });

    const lookup = new Map();
    hexes.forEach(function (h, idx) { lookup.set(key(h.q, h.r), idx); });
    hexes.forEach(function (h, idx) {
      NEIGHBOR_OFFSETS.forEach(function (off) {
        const j = lookup.get(key(h.q + off[0], h.r + off[1]));
        if (j != null) h.nb.push(j);
      });
    });

    state.hexes = hexes;
    state.maxDist = radius;
    state.centerIndex = lookup.get('0,0');
    state.coastHexes = hexes.map(function (h, i) { return h.terrain === 'coast' ? i : -1; }).filter(function (i) { return i >= 0; });

    hexes.forEach(function (h) {
      if (h.home != null) {
        h.building = 'settlement';
        h.buildingOwner = h.home;
        h.banners[h.home] = 1;
      }
    });
  }

  /* ============================================================
     New game / round setup
     ============================================================ */
  function makePlayer(name, isHuman, houseId, id) {
    return {
      id: id, name: name, isHuman: !!isHuman, house: houseId,
      resources: { grain: 0, wood: 0, stone: 0, gold: 0 },
      influence: 0,
      vp: { citadel: 0, pilgrimage: 0, solis: 0 },
      orders: { charter: 'ready', raise: 'ready', harvest: 'ready', muster: 'ready', trade: 'ready', court: 'ready' },
      charters: [], pact: null, solisVpUsed: false, citadelRounds: 0
    };
  }

  function createGame(config) {
    clearTimers();
    const n = clamp(Number(config.players) || 4, 4, 6);
    const mode = config.mode === 'pass' ? 'pass' : 'solo';
    const seed = ((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0 || 1;
    state = {
      version: 1, rngState: seed,
      config: {
        players: n, mode: mode,
        name: (config.name || '').trim() || 'Sovereign',
        house: CC.HOUSES_BY_ID[config.house] ? config.house : 'vance'
      },
      round: 1, maxRound: 6, phase: 'decree',
      players: [], hexes: [], log: [], centerIndex: 0, maxDist: 3, coastHexes: [],
      herald: 0, seasonDeck: [], cathedralPool: 0, cathedralPoolMax: 0,
      charterDeck: [], charterDiscard: [], nextCardUid: 0,
      roundData: null, activeIndex: 0, pending: null, pick: null,
      upkeepIndex: null, upkeepDraft: null, skirmish: null, aiMuster: null,
      finalScores: null, winnerIds: null
    };

    let houses;
    let players;
    if (mode === 'pass') {
      houses = shuffle(CC.HOUSES.map(function (h) { return h.id; })).slice(0, n);
      players = houses.map(function (hid, i) {
        return makePlayer('Player ' + (i + 1), true, hid, i);
      });
    } else {
      const chosen = CC.HOUSES_BY_ID[state.config.house] ? state.config.house : 'vance';
      const rest = shuffle(CC.HOUSES.map(function (h) { return h.id; }).filter(function (id) { return id !== chosen; }));
      houses = [chosen].concat(rest.slice(0, n - 1));
      const names = shuffle(AI_NAMES).slice(0, n - 1);
      players = [makePlayer(state.config.name, true, houses[0], 0)];
      for (let i = 1; i < n; i++) players.push(makePlayer(names[i - 1], false, houses[i], i));
    }
    state.players = players;

    buildRealm();

    const startingGold = n === 4 ? 2 : 3;
    state.players.forEach(function (p) {
      p.resources = { grain: 2, wood: 2, stone: 1, gold: startingGold + (p.house === 'vance' ? 1 : 0) };
      p.influence = 0;
    });

    state.cathedralPoolMax = n === 4 ? 6 : n === 5 ? 7 : 8;
    state.cathedralPool = state.cathedralPoolMax;
    state.seasonDeck = shuffle(CC.EVENTS.map(function (e) { return e.id; }));
    state.charterDeck = shuffle(CC.CHARTERS.flatMap(function (c) { return [c.id, c.id]; }));
    state.charterDiscard = [];
    state.nextCardUid = 0;
    state.herald = 0;
    state.round = 1;

    /* Every house starts with one secret Charter; House Solis begins with an extra one. */
    for (let p = 0; p < n; p++) drawCharterToHand(p, 1);
    for (let p = 0; p < n; p++) if (state.players[p].house === 'solis') drawCharterToHand(p, 1);

    ui.inspectIndex = null;
    ui.hideResult = false;
    ui.codexOpen = false;
    ui.confirmNew = false;
    ui.toast = null;

    logEvent('The realm is charted. ' + (mode === 'pass' ? 'Six seasons of rivalry begin.' : 'You take the first Herald’s crown.'), 'gold');
    beginRound();
    save();
    render();
  }

  function beginRound() {
    const n = state.players.length;
    const ev = state.seasonDeck.pop() || CC.EVENTS[0].id;
    state.phase = 'decree';
    state.activeIndex = 0;
    state.pending = null;
    state.upkeepIndex = null;
    state.upkeepDraft = null;
    state.skirmish = null;
    state.aiMuster = null;
    state.roundData = {
      eventId: ev,
      startHerald: state.herald,
      chosenOrders: new Array(n).fill(null),
      orderDone: new Array(n).fill(false),
      musterBonus: new Array(n).fill(false),
      lastCathedralBuilt: false
    };
    logEvent('Season ' + ROMAN[state.round - 1] + ' begins — ' + CC.EVENTS_BY_ID[ev].title + ' is decreed.', 'gold');

    const humans = [];
    for (let pos = 0; pos < n; pos++) {
      const p = orderPlayerAt(pos);
      if (state.players[p].isHuman) humans.push(p);
      else state.roundData.chosenOrders[pos] = aiChooseOrder(p);
    }
    state.pick = humans.length ? {
      queue: humans, idx: 0, stage: humans.length > 1 ? 'pass' : 'pick', selected: null
    } : null;
  }

  /* ============================================================
     Basic realm queries
     ============================================================ */
  function orderPlayerAt(pos) {
    const n = state.players.length;
    return (state.roundData.startHerald + pos) % n;
  }
  function controllerOf(h) {
    let owner = null;
    for (let p = 0; p < h.banners.length; p++) {
      if (h.banners[p] > 0) {
        if (owner !== null) return null;
        owner = p;
      }
    }
    return owner;
  }
  function controls(p, idx) { return controllerOf(state.hexes[idx]) === p; }
  function controlledList(p) {
    const out = [];
    state.hexes.forEach(function (h, i) { if (controllerOf(h) === p) out.push(i); });
    return out;
  }
  function territoryOf(p) {
    const set = new Set();
    state.hexes.forEach(function (h, i) {
      const c = controllerOf(h);
      if (c === p || (c === null && h.building && h.buildingOwner === p)) set.add(i);
    });
    return set;
  }
  function bannerTotal(p) {
    let t = 0;
    state.hexes.forEach(function (h) { t += h.banners[p] || 0; });
    return t;
  }
  function bannerSupply(p) { return Math.max(0, 8 - bannerTotal(p)); }
  function hasControlledBuilding(p, type) {
    return state.hexes.some(function (h) { return controllerOf(h) === p && h.building === type; });
  }
  function countControlledBuilding(p, type) {
    let c = 0;
    state.hexes.forEach(function (h) { if (controllerOf(h) === p && h.building === type) c++; });
    return c;
  }
  function controlledCount(p) { return controlledList(p).length; }
  function earnedVP(p) { const vp = P(p).vp; return vp.citadel + vp.pilgrimage + vp.solis; }
  function eventId() { return state.roundData ? state.roundData.eventId : null; }
  function eventIs(id) { return eventId() === id; }
  function citadelVP() { return state.players.length === 6 ? 3 : 2; }

  function terrainResource(terrain) {
    if (terrain === 'plains') return 'grain';
    if (terrain === 'forest') return 'wood';
    if (terrain === 'highlands') return 'stone';
    if (terrain === 'coast') return 'gold';
    if (terrain === 'citadel') return 'gold';
    return 'choice';
  }

  function addRes(p, res, n) {
    P(p).resources[res] = (P(p).resources[res] || 0) + (n == null ? 1 : n);
  }
  function addInfluence(p, n) { P(p).influence = Math.max(0, P(p).influence + n); }
  function addVP(p, key, n) { P(p).vp[key] = (P(p).vp[key] || 0) + n; }
  function canPay(p, cost) {
    for (const k in cost) if ((cost[k] || 0) > (P(p).resources[k] || 0)) return false;
    return true;
  }
  function payCost(p, cost) {
    for (const k in cost) P(p).resources[k] = Math.max(0, (P(p).resources[k] || 0) - (cost[k] || 0));
  }
  function costIsEmpty(cost) { return !cost || Object.keys(cost).every(function (k) { return !cost[k]; }); }

  function drawCharterCards(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      if (!state.charterDeck.length) {
        if (!state.charterDiscard.length) break;
        state.charterDeck = shuffle(state.charterDiscard.slice());
        state.charterDiscard = [];
      }
      const cid = state.charterDeck.pop();
      out.push({ uid: 'ch' + (++state.nextCardUid), cid: cid });
    }
    return out;
  }
  function drawCharterToHand(p, n) {
    const cards = drawCharterCards(n == null ? 1 : n);
    P(p).charters.push.apply(P(p).charters, cards);
    return cards;
  }
  function discardDrawn(cards) {
    cards.forEach(function (c) { state.charterDiscard.push(c.cid); });
  }

  function claimRuinsFirst(p, idx) {
    const h = state.hexes[idx];
    if (h.terrain !== 'ruins' || h.ruinsClaimed) return false;
    h.ruinsClaimed = true;
    drawCharterToHand(p, 1);
    addInfluence(p, 1);
    logEvent(pName(p) + ' claims the Ancient Ruins at ' + coordLabel(idx) + ': +1 Influence and a secret Charter.', 'good');
    return true;
  }
  function coordLabel(idx) {
    const h = state.hexes[idx];
    return '(' + h.q + ', ' + h.r + ')';
  }

  /* ============================================================
     Order availability and costs
     ============================================================ */
  function isOrderAvailable(p, order) {
    return order === 'court' || P(p).orders[order] !== 'exhausted';
  }
  function availableOrders(p) { return ORDER_KEYS.filter(function (k) { return isOrderAvailable(p, k); }); }
  function exhaustedOrders(p) { return ORDER_KEYS.filter(function (k) { return k !== 'court' && P(p).orders[k] === 'exhausted'; }); }
  function markOrderExhausted(p, order) {
    if (order !== 'court') P(p).orders[order] = 'exhausted';
  }

  function baseBuildCost(p, type) {
    const b = CC.BUILDINGS[type];
    const cost = Object.assign({}, b.cost);
    if (P(p).house === 'ironhold' && (type === 'keep' || type === 'watchtower') && cost.stone) {
      cost.stone = Math.max(1, cost.stone - 1);
    }
    if (type === 'cathedral' && eventIs('pilgrimage')) cost.stone = Math.max(0, (cost.stone || 0) - 1);
    return cost;
  }
  function raiseCost(p, type, isSecond, bonusState) {
    const cost = baseBuildCost(p, type);
    if (isSecond) cost.gold = (cost.gold || 0) + 1;
    let discount = 0;
    if (bonusState && bonusState.empowered && !bonusState.discountUsed && bonusState.bonusChoice) {
      const choice = bonusState.bonusChoice;
      if ((cost[choice] || 0) > 0) {
        cost[choice] -= 1;
        if (cost[choice] === 0) delete cost[choice];
        discount = 1;
      }
    }
    return { cost: cost, discount: discount };
  }
  function cathedralAdjacentKeep(p, idx) {
    return state.hexes[idx].nb.some(function (j) {
      return controllerOf(state.hexes[j]) === p && state.hexes[j].building === 'keep';
    });
  }
  function validBuildTargets(p, type) {
    const out = [];
    if (type === 'cathedral' && state.cathedralPool <= 0) return out;
    state.hexes.forEach(function (h, idx) {
      if (controllerOf(h) !== p) return;
      if (idx === state.centerIndex || h.terrain === 'citadel') return;
      if (type === 'keep') {
        if (h.building === 'settlement') out.push(idx);
      } else {
        if (h.building !== null) return;
        if (type === 'cathedral' && !cathedralAdjacentKeep(p, idx)) return;
        out.push(idx);
      }
    });
    return out;
  }

  function adjGranaryFor(p, idx) {
    return state.hexes[idx].nb.some(function (j) {
      return controllerOf(state.hexes[j]) === p && state.hexes[j].building === 'granary';
    });
  }
  function harvestSingle(p, idx, ruinChoice) {
    const h = state.hexes[idx];
    if (controllerOf(h) !== p) return {};
    let count = h.building === 'keep' ? 2 : 1;
    const out = {};
    if (h.terrain === 'ruins') {
      out[ruinChoice || 'grain'] = count;
    } else {
      const res = terrainResource(h.terrain);
      out[res] = count;
    }
    if (h.terrain === 'plains') {
      if (adjGranaryFor(p, idx)) { out.grain = (out.grain || 0) + 1; }
      if (eventIs('bountiful')) out.grain = (out.grain || 0) + 1;
    }
    if (eventIs('frost') && h.dist === state.maxDist && h.building !== 'keep' && !adjGranaryFor(p, idx)) {
      if (h.terrain === 'ruins') {
        const rr = ruinChoice || 'grain';
        out[rr] = Math.max(1, (out[rr] || 0) - 1);
      } else {
        const rr = terrainResource(h.terrain);
        out[rr] = Math.max(1, (out[rr] || 0) - 1);
      }
    }
    return out;
  }
  function harvestGuildhallFlat(p) {
    const gh = countControlledBuilding(p, 'guildhall');
    const base = Math.min(4, gh * 2);
    const fairExtra = eventIs('fair') ? gh : 0;
    return { base: base, fairExtra: fairExtra, total: base + fairExtra, count: gh };
  }
  function harvestTotals(p, selected, ruinChoice) {
    const totals = { grain: 0, wood: 0, stone: 0, gold: 0 };
    selected.forEach(function (idx) {
      const y = harvestSingle(p, idx, ruinChoice);
      for (const r in y) totals[r] = (totals[r] || 0) + y[r];
    });
    const gh = harvestGuildhallFlat(p);
    totals.gold = (totals.gold || 0) + gh.total;
    return { totals: totals, gh: gh };
  }

  function marketRates(p) {
    const gh = hasControlledBuilding(p, 'guildhall');
    const fair = eventIs('fair');
    const iron = eventIs('iron');
    const buyCosts = {};
    ['grain', 'wood', 'stone'].forEach(function (r) {
      let c = (gh || fair) ? 1 : 2;
      if (r === 'stone' && iron) c += 1;
      buyCosts[r] = c;
    });
    return {
      guildhall: gh, fair: fair, iron: iron,
      sellNeed: fair ? 1 : 2,
      buyCosts: buyCosts,
      maxUpkeepExchanges: gh ? 2 : 1
    };
  }

  /* ============================================================
     Order effects
     ============================================================ */
  function resourceSummary(obj) {
    const parts = [];
    ['grain', 'wood', 'stone', 'gold'].forEach(function (r) {
      if (obj[r]) parts.push(obj[r] + ' ' + RESOURCE_META[r].short);
    });
    return parts.length ? parts.join(', ') : 'nothing';
  }

  function performCharter(p, idx, opts) {
    opts = opts || {};
    const h = state.hexes[idx];
    h.building = 'settlement';
    h.buildingOwner = p;
    if (h.terrain === 'ruins' && !h.ruinsClaimed) claimRuinsFirst(p, idx);
    let extra = '';
    if (opts.empowered) {
      addInfluence(p, -1);
      const res = h.terrain === 'ruins' ? (opts.bonusChoice || 'grain') : terrainResource(h.terrain);
      addRes(p, res, 1);
      extra += ', empowered (+1 ' + RESOURCE_META[res].short + ')';
    }
    if (P(p).house === 'briar') {
      const wood = h.terrain === 'forest' ? 2 : 1;
      addRes(p, 'wood', wood);
      extra += ', Briar banner (+' + wood + ' Wood)';
    }
    logEvent(pName(p) + ' charters a Settlement on ' + CC.TERRAINS[h.terrain].name + ' ' + coordLabel(idx) + extra + '.', 'good');
    return true;
  }

  function charterTargets(p) {
    const territory = territoryOf(p);
    const out = [];
    state.hexes.forEach(function (h, idx) {
      if (idx === state.centerIndex || h.terrain === 'citadel') return;
      if (h.building !== null || totalBannersAt(idx) > 0) return;
      if (h.terrain === 'coast' || h.nb.some(function (j) { return territory.has(j); })) out.push(idx);
    });
    return out;
  }

  function applyBuild(p, type, idx, cost) {
    if (!canPay(p, cost)) return false;
    payCost(p, cost);
    const h = state.hexes[idx];
    const wasSettlement = h.building === 'settlement';
    h.building = type;
    h.buildingOwner = p;
    if (wasSettlement && type === 'keep') {
      logEvent(pName(p) + ' raises a Keep at ' + coordLabel(idx) + '.', 'good');
    } else {
      logEvent(pName(p) + ' raises a ' + CC.BUILDINGS[type].name + ' at ' + coordLabel(idx) + '.', 'good');
    }
    if (type === 'settlement' && h.terrain === 'ruins' && !h.ruinsClaimed) claimRuinsFirst(p, idx);
    if (type === 'cathedral') {
      addInfluence(p, 2);
      state.cathedralPool = Math.max(0, state.cathedralPool - 1);
      if (eventIs('pilgrimage')) {
        addVP(p, 'pilgrimage', 2);
        logEvent('Pilgrimage: the new Cathedral earns +2 immediate Prestige.', 'gold');
      }
      if (state.cathedralPool === 0) {
        state.roundData.lastCathedralBuilt = true;
        logEvent('The last Cathedral has risen. This season will close the age.', 'war');
      }
    }
    return true;
  }

  function performHarvest(p, selected, opts) {
    opts = opts || {};
    const ids = (selected || []).filter(function (idx, at, a) {
      return a.indexOf(idx) === at && controllerOf(state.hexes[idx]) === p;
    }).slice(0, 3);
    const result = harvestTotals(p, ids, opts.ruinYield || 'grain');
    for (const r in result.totals) addRes(p, r, result.totals[r]);
    let extra = '';
    if (opts.empowered) {
      addInfluence(p, -1);
      const bonusRes = opts.bonusChoice === 'wood' ? 'wood' : 'grain';
      addRes(p, bonusRes, 1);
      result.totals[bonusRes] = (result.totals[bonusRes] || 0) + 1;
      extra = ', empowered (+1 ' + RESOURCE_META[bonusRes].short + ')';
    }
    if (ids.length) {
      logEvent(pName(p) + ' harvests ' + ids.length + ' hex' + (ids.length === 1 ? '' : 'es') + ': ' + resourceSummary(result.totals) + extra + '.', 'good');
    } else {
      logEvent(pName(p) + ' plays Harvest but gathers nothing' + extra + '.');
    }
    return result;
  }

  /* ---------- Trade pacts ---------- */
  function formPact(p, q) {
    if (p === q) return;
    const oldP = P(p).pact;
    const oldQ = P(q).pact;
    if (oldP != null && oldP !== q) P(oldP).pact = null;
    if (oldQ != null && oldQ !== p) P(oldQ).pact = null;
    P(p).pact = q;
    P(q).pact = p;
  }
  function triggerPact(p) {
    const q = P(p).pact;
    if (q == null) return 0;
    addRes(p, 'gold', 1);
    addRes(q, 'gold', 1);
    let vanceExtra = 0;
    if (P(p).house === 'vance') { addRes(p, 'gold', 1); vanceExtra++; }
    if (P(q).house === 'vance') { addRes(q, 'gold', 1); vanceExtra++; }
    logEvent('Trade Pact of ' + pName(p) + ' and ' + pName(q) + ' pays out: +1 Gold each' +
      (vanceExtra ? ' (+1 Vance windfall)' : '') + '.', 'gold');
    return 1 + vanceExtra;
  }
  function settleTradePact(p, choice) {
    const current = P(p).pact;
    if (typeof choice === 'number' && !Number.isNaN(choice)) {
      if (choice === p) choice = current;
      if (choice != null && choice !== current) {
        formPact(p, choice);
        logEvent(pName(p) + ' and ' + pName(choice) + ' swear a new Trade Pact.', 'gold');
      }
      triggerPact(p);
    } else if (current != null) {
      triggerPact(p);
    }
  }
  function settleCourtPact(p, choice) {
    const current = P(p).pact;
    if (typeof choice === 'number' && !Number.isNaN(choice) && choice !== p && choice !== current) {
      formPact(p, choice);
      logEvent(pName(p) + ' exchanges Pact Seals with ' + pName(choice) + ' at Court.', 'court');
    }
  }

  /* ---------- Market exchanges ---------- */
  function buyResource(p, res) {
    const rates = marketRates(p);
    const cost = rates.buyCosts[res];
    if (P(p).resources.gold < cost) return false;
    P(p).resources.gold -= cost;
    addRes(p, res, 1);
    logEvent(pName(p) + ' buys 1 ' + RESOURCE_META[res].short + ' for ' + cost + ' Gold.', 'gold');
    return true;
  }
  function sellResource(p, res) {
    const rates = marketRates(p);
    const need = rates.sellNeed;
    if ((P(p).resources[res] || 0) < need) return false;
    P(p).resources[res] -= need;
    addRes(p, 'gold', 1);
    logEvent(pName(p) + ' sells ' + need + ' ' + RESOURCE_META[res].short + ' for 1 Gold.', 'gold');
    return true;
  }

  /* ---------- Court ---------- */
  function performCourt(p, opts) {
    opts = opts || {};
    ORDER_KEYS.forEach(function (k) { if (k !== 'court') P(p).orders[k] = 'ready'; });
    if (opts.empowered) addInfluence(p, -1);
    addInfluence(p, 2 + (opts.empowered ? 1 : 0));
    state.herald = p;
    let cardNote = 'drew no Charter.';
    if (opts.solisMode === 'vp' && P(p).house === 'solis' && !P(p).solisVpUsed) {
      P(p).solisVpUsed = true;
      addVP(p, 'solis', 2);
      cardNote = 'invoked House Solis’s once-per-game +2 Prestige.';
    } else if (opts.keepCards && opts.keepCards.length) {
      P(p).charters.push.apply(P(p).charters, opts.keepCards);
      cardNote = 'kept ' + opts.keepCards.length + ' of ' + ((opts.keepCards.length + (opts.discardCards ? opts.discardCards.length : 0))) + ' drawn Charters.';
    }
    if (opts.discardCards && opts.discardCards.length) discardDrawn(opts.discardCards);
    if (typeof opts.pactChoice === 'number' || opts.pactChoice === null) settleCourtPact(p, opts.pactChoice);
    logEvent(pName(p) + ' holds Court: recalls exhausted Orders, gains 2 Influence, claims the First Herald, and ' + cardNote, 'court');
  }

  /* ============================================================
     Human order setup
     ============================================================ */
  function createPendingForOrder(p, pos, type) {
    if (type === 'charter') {
      return { type: 'charter', player: p, pos: pos, empowered: false, bonusChoice: 'grain' };
    }
    if (type === 'raise') {
      return { type: 'raise', player: p, pos: pos, built: 0, buildType: null, empowered: false, bonusChoice: 'wood', bonusDiscountUsed: false };
    }
    if (type === 'harvest') {
      return { type: 'harvest', player: p, pos: pos, selected: [], ruinYield: 'grain', empowered: false, bonusChoice: 'grain' };
    }
    if (type === 'muster') {
      return {
        type: 'muster', player: p, pos: pos, stage: 'recruit', empowered: false, bonusCommitted: false,
        recruited: 0, locked: {}, origin: null, count: 1, wasLockedOut: controlledList(p).length === 0
      };
    }
    if (type === 'trade') {
      return { type: 'trade', player: p, pos: pos, empowered: false, exchangeUsed: 0, pactChoice: P(p).pact };
    }
    if (type === 'court') {
      const isSolis = P(p).house === 'solis' && !P(p).solisVpUsed;
      const wantedKeep = isSolis ? 2 : 1;
      const drawn = drawCharterCards(wantedKeep + 1);
      return {
        type: 'court', player: p, pos: pos, empowered: false,
        solisMode: isSolis ? 'draw' : 'none', drawn: drawn, keepCount: Math.min(wantedKeep, drawn.length),
        keepUids: [], pactChoice: P(p).pact
      };
    }
    return null;
  }

  function beginHumanOrder(p, pos, type) {
    state.pending = createPendingForOrder(p, pos, type);
    save();
    render();
  }

  function completeHumanOrder() {
    if (!state.pending) return;
    const pend = state.pending;
    markOrderExhausted(pend.player, pend.type);
    state.roundData.orderDone[state.activeIndex] = true;
    state.pending = null;
    state.skirmish = null;
    save();
    render();
    scheduleFlow(continueResolution, 620);
  }

  function finishAIOrder(p, type) {
    markOrderExhausted(p, type);
    if (state.roundData && state.activeIndex != null) state.roundData.orderDone[state.activeIndex] = true;
    state.aiMuster = null;
    state.pending = null;
    save();
    render();
    scheduleFlow(continueResolution, 560);
  }

  /* ============================================================
     Banners, movement and skirmishes
     ============================================================ */
  function movementDistances(p, start) {
    const dist = new Map();
    dist.set(start, 0);
    const queue = [start];
    let qi = 0;
    while (qi < queue.length) {
      const cur = queue[qi++];
      const d = dist.get(cur);
      if (d >= 2) continue;
      let nexts = state.hexes[cur].nb.slice();
      if (P(p).house === 'alver' && state.hexes[cur].terrain === 'coast') {
        nexts = nexts.concat(state.coastHexes);
      }
      for (let k = 0; k < nexts.length; k++) {
        const nb = nexts[k];
        if (nb === cur || dist.has(nb)) continue;
        const c = controllerOf(state.hexes[nb]);
        const blocked = c !== null && c !== p;
        dist.set(nb, d + 1);
        if (!blocked) queue.push(nb);
      }
    }
    return dist;
  }

  function movableAt(p, idx, locked) {
    const lk = (locked && locked[idx]) || 0;
    return Math.max(0, (state.hexes[idx].banners[p] || 0) - lk);
  }

  function lockedForMuster(p) {
    if (state.pending && state.pending.type === 'muster' && state.pending.player === p) return state.pending.locked;
    if (state.aiMuster && state.aiMuster.p === p) return state.aiMuster.locked;
    return {};
  }

  function canRecruitAt(p, idx, wasLockedOut) {
    if (enemyBannersAt(idx, p) > 0) return false;
    if (wasLockedOut) return true; /* Never locked out: Home or any uncontrolled hex. */
    if (controlledList(p).length === 0) return true;
    return controllerOf(state.hexes[idx]) === p;
  }

  function applyBannerMove(p, origin, target, count, locked) {
    const hO = state.hexes[origin];
    const hT = state.hexes[target];
    count = clamp(count, 1, movableAt(p, origin, locked));
    hO.banners[p] -= count;
    hT.banners[p] = (hT.banners[p] || 0) + count;
    locked[target] = (locked[target] || 0) + count;
    logEvent(pName(p) + ' marches ' + count + ' Banner' + (count === 1 ? '' : 's') + ' from ' + coordLabel(origin) + ' to ' + coordLabel(target) +
      (hT.building ? ', garrisoning the ' + CC.BUILDINGS[hT.building].name + '.' : '.'), '');
    return true;
  }

  function terrainDefenseFor(defender, idx) {
    const h = state.hexes[idx];
    if (h.terrain === 'citadel') return 2;
    if (h.terrain === 'highlands') return 1 + (P(defender).house === 'ironhold' ? 1 : 0);
    return 0;
  }

  function skirmishDetails(sk, golds) {
    const a = sk.attacker, d = sk.defender;
    const hT = state.hexes[sk.target];
    const aBonus = state.roundData.musterBonus[a] ? 1 : 0;
    const dBonus = state.roundData.musterBonus[d] ? 1 : 0;
    const buildingDef = hT.building ? CC.BUILDINGS[hT.building].defense : 0;
    const terrainDef = terrainDefenseFor(d, sk.target);
    const defBanners = hT.banners[d] || 0;
    const aGold = golds && golds.attackerGold != null ? golds.attackerGold : (sk.attackerGold || 0);
    const dGold = golds && golds.defenderGold != null ? golds.defenderGold : (sk.defenderGold || 0);
    const aBase = sk.count + aBonus;
    const dBase = defBanners + buildingDef + terrainDef + dBonus;
    return {
      aBonus: aBonus, dBonus: dBonus, buildingDef: buildingDef, terrainDef: terrainDef,
      defBanners: defBanners, aBase: aBase, dBase: dBase, aGold: aGold, dGold: dGold,
      aTotal: aBase + aGold, dTotal: dBase + dGold,
      korrTie: P(a).house === 'korr' && sk.count >= 3 && hT.terrain !== 'citadel'
    };
  }

  function aiChooseDefenderGold(sk) {
    const a = sk.attacker, d = sk.defender;
    const det = skirmishDetails(sk, { attackerGold: sk.attackerGold || 0, defenderGold: 0 });
    /* Defender wins ties unless Korr is attacking a non-Citadel hex with 3+ Banners. */
    const needed = det.korrTie ? det.aTotal - det.dBase + 1 : det.aTotal - det.dBase;
    if (needed <= 0) return 0;
    const max = Math.min(2, P(d).resources.gold);
    if (needed > max) return 0; /* Cannot hold — do not throw good Gold after bad. */
    return needed;
  }

  function startSkirmish(opts) {
    const sk = {
      attacker: opts.attacker, defender: opts.defender, origin: opts.origin, target: opts.target,
      count: opts.count, context: opts.context, stage: '',
      attackerGold: null, defenderGold: null, result: null,
      retreatCandidates: null, retreatRemaining: 0
    };
    state.skirmish = sk;
    if (state.pending && state.pending.type === 'muster' && state.pending.player === opts.attacker) {
      state.pending.stage = 'skirmish';
    }
    if (P(sk.attacker).isHuman) {
      sk.stage = 'attackerCommit';
      save();
      render();
      return;
    }
    const max = Math.min(2, P(sk.attacker).resources.gold);
    sk.attackerGold = Number.isFinite(opts.attackerGold) ? clamp(opts.attackerGold, 0, max) : 0;
    afterAttackerCommit();
  }

  function afterAttackerCommit() {
    const sk = state.skirmish;
    if (!sk) return;
    if (P(sk.defender).isHuman) {
      sk.stage = countHumans() > 1 ? 'defenderPass' : 'defenderCommit';
      save();
      render();
    } else {
      sk.defenderGold = aiChooseDefenderGold(sk);
      settleSkirmish();
    }
  }

  function settleSkirmish() {
    const sk = state.skirmish;
    if (!sk) return;
    const a = sk.attacker, d = sk.defender;
    const hT = state.hexes[sk.target];
    const hO = state.hexes[sk.origin];
    const aGold = clamp(sk.attackerGold || 0, 0, Math.min(2, P(a).resources.gold));
    const dGold = clamp(sk.defenderGold || 0, 0, Math.min(2, P(d).resources.gold));
    sk.attackerGold = aGold;
    sk.defenderGold = dGold;
    const det = skirmishDetails(sk, { attackerGold: aGold, defenderGold: dGold });
    const defBannersBefore = hT.banners[d] || 0;
    P(a).resources.gold -= aGold;
    P(d).resources.gold -= dGold;
    if (det.aBonus) state.roundData.musterBonus[a] = false;
    if (det.dBonus) state.roundData.musterBonus[d] = false;

    const attackerWins = det.aTotal > det.dTotal || (det.aTotal === det.dTotal && det.korrTie);
    const locked = lockedForMuster(a);

    hO.banners[a] = Math.max(0, hO.banners[a] - sk.count);
    const result = {
      attackerWins: attackerWins, aTotal: det.aTotal, dTotal: det.dTotal, det: det,
      attackerGold: aGold, defenderGold: dGold, defenderLoss: 0, attackerLoss: 0,
      retreatTo: null, retreatCount: 0, target: sk.target, attacker: a, defender: d,
      bannersMoved: sk.count
    };

    if (attackerWins) {
      result.defenderLoss = 1;
      const remaining = Math.max(0, defBannersBefore - 1);
      hT.banners[d] = 0;
      hO.banners[a] += sk.count - 1;
      if (sk.count - 1 > 0) locked[sk.origin] = (locked[sk.origin] || 0) + (sk.count - 1);
      hT.banners[a] = (hT.banners[a] || 0) + 1;
      locked[sk.target] = (locked[sk.target] || 0) + 1;
      if (remaining > 0) {
        const candidates = hT.nb.filter(function (j) { return controllerOf(state.hexes[j]) === d; });
        result.retreatCount = remaining;
        if (candidates.length > 0) {
          sk.retreatCandidates = candidates;
          sk.retreatRemaining = remaining;
        } else {
          result.retreatTo = 'supply';
          logEvent('No retreat remained for ' + pName(d) + ' — ' + remaining + ' Banner' + (remaining === 1 ? '' : 's') + ' lost to the supply.', 'war');
        }
      }
    } else {
      result.attackerLoss = 1;
      hO.banners[a] += sk.count - 1;
      if (sk.count - 1 > 0) locked[sk.origin] = (locked[sk.origin] || 0) + (sk.count - 1);
    }
    sk.result = result;

    if (attackerWins && sk.retreatCandidates && sk.retreatCandidates.length > 0) {
      if (!P(d).isHuman) {
        applyDefenderRetreat(aiChooseRetreat(d, sk));
        return;
      }
      if (sk.retreatCandidates.length === 1) {
        applyDefenderRetreat(sk.retreatCandidates[0]);
        return;
      }
      sk.stage = 'retreat';
      save();
      render();
      return;
    }
    afterSkirmishResolved();
  }

  function aiChooseRetreat(d, sk) {
    let best = null;
    (sk.retreatCandidates || []).forEach(function (idx) {
      const h = state.hexes[idx];
      let score = h.banners[d] * 2 + h.dist * 2;
      if (idx === state.centerIndex) score += 40;
      if (h.building) score += CC.BUILDINGS[h.building].vp * 4;
      if (h.terrain === 'highlands') score += 10;
      h.nb.forEach(function (j) {
        const c = controllerOf(state.hexes[j]);
        if (c === sk.attacker) score -= 5;
      });
      if (!best || score > best.score) best = { idx: idx, score: score };
    });
    return best ? best.idx : 'supply';
  }

  function applyDefenderRetreat(to) {
    const sk = state.skirmish;
    if (!sk || !sk.result) return;
    const d = sk.defender;
    const hT = state.hexes[sk.target];
    if (to !== 'supply') {
      const dest = state.hexes[to];
      dest.banners[d] = (dest.banners[d] || 0) + sk.retreatRemaining;
      sk.result.retreatTo = to;
      logEvent(pName(d) + ' retreats ' + sk.retreatRemaining + ' Banner' + (sk.retreatRemaining === 1 ? '' : 's') + ' from ' + coordLabel(sk.target) + ' to ' + coordLabel(to) + '.', 'war');
    } else if (sk.result.retreatTo !== 'supply') {
      sk.result.retreatTo = 'supply';
      logEvent(pName(d) + ' has no retreat — ' + sk.retreatRemaining + ' Banner' + (sk.retreatRemaining === 1 ? '' : 's') + ' lost to the supply.', 'war');
    }
    sk.retreatCandidates = null;
    sk.retreatRemaining = 0;
    afterSkirmishResolved();
  }

  function afterSkirmishResolved() {
    const sk = state.skirmish;
    if (!sk) return;
    const r = sk.result;
    const tieNote = r.aTotal === r.dTotal ? (r.attackerWins ? ' Korr’s banner breaks the tie.' : ' The defender takes the tie.') : '';
    logEvent(
      (r.attackerWins ? pName(sk.attacker) + ' storms ' + coordLabel(sk.target) : pName(sk.defender) + ' holds ' + coordLabel(sk.target)) +
      ' (' + r.aTotal + '–' + r.dTotal + '). ' +
      (r.attackerWins
        ? pName(sk.defender) + ' loses 1 Banner' + (r.retreatTo === 'supply' ? '; the rest scatter.' : (r.retreatCount ? '; the rest retreat.' : '.'))
        : pName(sk.attacker) + ' loses 1 Banner.') + tieNote,
      'war'
    );
    sk.stage = 'result';
    const humanInvolved = P(sk.attacker).isHuman || P(sk.defender).isHuman;
    if (humanInvolved) {
      save();
      render();
    } else {
      finishSkirmish();
    }
  }

  function finishSkirmish() {
    const sk = state.skirmish;
    if (!sk) return;
    const context = sk.context;
    state.skirmish = null;
    if (context === 'humanMuster' && state.pending && state.pending.type === 'muster') {
      state.pending.stage = 'move';
      state.pending.origin = null;
      state.pending.count = 1;
      save();
      render();
    } else {
      save();
      render();
      scheduleAIMuster(420);
    }
  }

  function submitAttackerGold(val) {
    const sk = state.skirmish;
    if (!sk || sk.stage !== 'attackerCommit') return;
    const max = Math.min(2, P(sk.attacker).resources.gold);
    sk.attackerGold = clamp(Number(val) || 0, 0, max);
    afterAttackerCommit();
  }
  function submitDefenderGold(val) {
    const sk = state.skirmish;
    if (!sk || sk.stage !== 'defenderCommit') return;
    const max = Math.min(2, P(sk.defender).resources.gold);
    sk.defenderGold = clamp(Number(val) || 0, 0, max);
    settleSkirmish();
  }
  function submitRetreat(val) {
    const sk = state.skirmish;
    if (!sk || sk.stage !== 'retreat') return;
    const idx = val === 'supply' ? 'supply' : Number(val);
    if (idx !== 'supply' && (!sk.retreatCandidates || !sk.retreatCandidates.includes(idx))) return;
    applyDefenderRetreat(idx);
  }
  function countHumans() { return state.players.filter(function (p) { return p.isHuman; }).length; }

  /* ============================================================
     The rival houses — a measured, occasionally bold AI
     ============================================================ */
  function scoreCharterNow(p, cid) {
    const pl = P(p);
    let ruins = 0, plains = 0, timber = 0, highKeep = 0, guildhall = 0, cathedral = 0;
    let watchtower = 0, outer = 0, heartland = 0;
    state.hexes.forEach(function (h) {
      if (controllerOf(h) !== p) return;
      if (h.terrain === 'ruins') ruins++;
      if (h.terrain === 'plains') plains++;
      if (h.terrain === 'forest') timber++;
      if (h.terrain === 'highlands' && h.building === 'keep') highKeep++;
      if (h.building === 'guildhall') guildhall++;
      if (h.building === 'cathedral') cathedral++;
      if (h.building === 'watchtower') watchtower++;
      if (h.dist === state.maxDist) outer++;
      if (h.dist <= 2) heartland++;
    });
    switch (cid) {
      case 'ruinsWarden': return Math.min(6, ruins);
      case 'breadbasket': return plains >= 8 ? 6 : plains >= 5 ? 3 : 0;
      case 'timberBaron': return Math.min(6, Math.floor(timber / 2));
      case 'highlandBastion': return Math.min(6, 2 * highKeep);
      case 'merchantGuild': return Math.min(6, 2 * guildhall);
      case 'devoutRealm': return Math.min(6, 2 * cathedral);
      case 'citadelLoyalist': return Math.min(6, pl.citadelRounds);
      case 'marchBanners': return Math.min(6, outer);
      case 'courtIntrigue': return pl.influence >= 6 ? 5 : pl.influence >= 3 ? 2 : 0;
      case 'royalTreasury': return Math.min(6, Math.floor(pl.resources.gold / 3));
      case 'fortifiedRealm': return Math.min(6, 2 * watchtower);
      case 'heartland': return Math.min(6, 2 * heartland);
      default: return 0;
    }
  }

  function aiPickCharterKeep(p, cards, count) {
    const ranked = cards.map(function (c) {
      return { card: c, score: scoreCharterNow(p, c.cid) + rand() * 0.05 };
    }).sort(function (a, b) { return b.score - a.score; });
    return ranked.slice(0, count).map(function (x) { return x.card; });
  }

  function aiCharterTargetScore(p, idx) {
    const h = state.hexes[idx];
    let score = 0;
    if (h.terrain === 'ruins' && !h.ruinsClaimed) score += 70;
    if (h.terrain === 'ruins') score += 15;
    if (h.terrain === 'coast') score += 12;
    if (h.terrain === 'highlands') score += 14;
    if (h.terrain === 'forest') score += 10;
    if (h.terrain === 'plains') score += 11;
    score -= h.dist * 2;
    if (h.nb.includes(state.centerIndex)) score += 9;
    if (h.nb.some(function (j) { const c = controllerOf(state.hexes[j]); return c !== null && c !== p; })) score -= 3;
    return score + rand() * 2;
  }

  function aiBestCharterTarget(p) {
    let best = null;
    charterTargets(p).forEach(function (idx) {
      const sc = aiCharterTargetScore(p, idx);
      if (!best || sc > best.score) best = { idx: idx, score: sc };
    });
    return best;
  }

  function aiBuildTargetScore(p, type, idx) {
    const h = state.hexes[idx];
    let score = -h.dist * 1.5;
    if (idx === state.centerIndex) score += 40;
    if (h.home != null) score += 4;
    if (type === 'keep') {
      if (h.terrain === 'highlands') score += 16;
      if (h.terrain === 'coast') score += 4;
      if (h.terrain === 'forest') score += 3;
      if (h.terrain === 'ruins') score += 3;
      if (h.nb.includes(state.centerIndex)) score += 6;
    } else if (type === 'settlement') {
      if (h.terrain === 'ruins' && !h.ruinsClaimed) score += 58;
      if (h.terrain === 'highlands') score += 5;
      if (h.terrain === 'coast') score += 7;
      if (h.terrain === 'forest') score += 4;
      if (h.nb.includes(state.centerIndex)) score += 10;
    } else if (type === 'granary') {
      const plainsNeighbors = h.nb.filter(function (j) { return state.hexes[j].terrain === 'plains'; }).length;
      score += plainsNeighbors * 4;
      if (h.terrain === 'plains') score += 2;
    } else if (type === 'watchtower') {
      if (h.terrain === 'highlands') score += 10;
      if (h.nb.some(function (j) { const c = controllerOf(state.hexes[j]); return c !== null && c !== p; })) score += 7;
      if (h.nb.includes(state.centerIndex)) score += 12;
    } else if (type === 'guildhall') {
      if (h.terrain === 'coast') score += 10;
      if (h.terrain === 'plains') score += 3;
    } else if (type === 'cathedral') {
      if (h.terrain === 'highlands') score += 10;
      if (h.terrain === 'coast') score += 6;
      if (h.terrain === 'ruins') score += 5;
      if (h.terrain === 'plains') score += 4;
      if (h.terrain === 'forest') score += 4;
      if (h.nb.includes(state.centerIndex)) score += 8;
    }
    return score + rand() * 1.5;
  }

  function aiBuildPriority(p, type, target, isSecond) {
    const map = { keep: 78, cathedral: 85, guildhall: 45, granary: 47, watchtower: 35, settlement: 44 };
    let score = map[type] || 30;
    const h = state.hexes[target];
    const charterIds = P(p).charters.map(function (c) { return c.cid; });
    if (type === 'cathedral') {
      if (eventIs('pilgrimage')) score += 22;
      if (state.cathedralPool <= 1) score += 8;
      if (charterIds.includes('devoutRealm')) score += 12;
    }
    if (type === 'keep') {
      if (charterIds.includes('highlandBastion') && h.terrain === 'highlands') score += 16;
      if (!hasControlledBuilding(p, 'cathedral') && hasControlledBuilding(p, 'guildhall')) score += 5;
      if (h.terrain === 'highlands') score += 5;
    }
    if (type === 'guildhall') {
      if (charterIds.includes('merchantGuild')) score += 14;
      if (eventIs('fair')) score += 6;
    }
    if (type === 'watchtower') {
      if (charterIds.includes('fortifiedRealm') || charterIds.includes('highlandBastion')) score += 12;
      if (eventIs('raiders')) score += 8;
    }
    if (type === 'granary') {
      const plainsAround = h.nb.filter(function (j) { return controllerOf(state.hexes[j]) === p && state.hexes[j].terrain === 'plains'; }).length;
      score += Math.min(3, plainsAround) * 5;
    }
    if (type === 'settlement') {
      if (h.terrain === 'ruins' && !h.ruinsClaimed) score += 55;
      if (eventIs('pilgrimage') && state.cathedralPool <= 0) score -= 20;
    }
    if (isSecond) score -= 5;
    return score;
  }

  function aiAnyBuildAffordable(p) {
    for (let i = 0; i < CC.BUILDING_TYPES.length; i++) {
      const type = CC.BUILDING_TYPES[i];
      if (type === 'cathedral' && state.cathedralPool <= 0) continue;
      if (!validBuildTargets(p, type).length) continue;
      let pv = raiseCost(p, type, false, null);
      if (canPay(p, pv.cost)) return true;
      if (P(p).influence >= 1) {
        for (const res of ['stone', 'wood']) {
          pv = raiseCost(p, type, false, { empowered: true, bonusChoice: res, discountUsed: false });
          if (pv.discount > 0 && canPay(p, pv.cost)) return true;
        }
      }
    }
    return false;
  }

  function aiChooseOrder(p) {
    const pl = P(p);
    const avail = availableOrders(p);
    const scores = {};
    const targets = charterTargets(p);
    const bestT = aiBestCharterTarget(p);
    const exhausted = exhaustedOrders(p).length;
    const ctrl = controlledList(p).length;
    const gh = countControlledBuilding(p, 'guildhall');

    scores.charter = targets.length ? 57 + Math.min(8, targets.length) * 2 + (bestT && state.hexes[bestT.idx].terrain === 'ruins' && !state.hexes[bestT.idx].ruinsClaimed ? 21 : 0) : 1;
    scores.raise = aiAnyBuildAffordable(p) ? 53 + (eventIs('pilgrimage') ? 20 : 0) + (pl.house === 'ironhold' ? 3 : 0) : 2;
    scores.harvest = ctrl ? 45 + Math.min(ctrl, 6) * 3 + gh * 3 + (eventIs('bountiful') ? 11 : 0) + (eventIs('fair') ? 9 : 0) - (eventIs('frost') ? 4 : 0) : 1;
    scores.muster = 38 + (bannerSupply(p) > 0 ? 11 : 0) + (bannerTotal(p) >= 3 ? 4 : 0) + (eventIs('tournament') ? 15 : 0) + (pl.house === 'korr' ? 6 : 0);
    scores.trade = 25 + (pl.resources.gold < 5 ? 13 : 0) + (pl.pact == null ? 11 : 0) + (eventIs('fair') ? 12 : 0) + (eventIs('iron') && pl.resources.stone < 3 ? 5 : 0);
    scores.court = 17 + exhausted * 29 + (pl.charters.length === 0 ? 7 : 0) + (pl.house === 'solis' && !pl.solisVpUsed && state.round >= 5 ? 6 : 0) + (ctrl === 0 ? 5 : 0);
    if (eventIs('raiders')) scores.muster += 4;
    let best = null;
    avail.forEach(function (k) {
      let s = scores[k] || 0;
      if (k === 'muster' && state.round >= 5 && pl.house === 'korr') s += 5;
      s += rand() * 3;
      if (!best || s > best.score) best = { key: k, score: s };
    });
    return best ? best.key : 'court';
  }

  function aiPerformOrder(p, type) {
    const pl = P(p);
    if (type === 'charter') {
      const best = aiBestCharterTarget(p);
      if (best) {
        const h = state.hexes[best.idx];
        const willEmpower = pl.influence >= 2 || (pl.influence >= 1 && (h.terrain === 'ruins' || h.terrain === 'coast'));
        let bonusChoice = 'grain';
        if (h.terrain === 'ruins') {
          const order = ['grain', 'wood', 'stone'];
          bonusChoice = order.slice().sort(function (a, b) { return pl.resources[a] - pl.resources[b]; })[0];
        }
        performCharter(p, best.idx, { empowered: willEmpower, bonusChoice: bonusChoice });
      } else {
        logEvent(pName(p) + ' finds no lawful place for a Charter.', '');
      }
    } else if (type === 'raise') {
      aiRaise(p);
    } else if (type === 'harvest') {
      const ctrl = controlledList(p);
      if (!ctrl.length) {
        logEvent(pName(p) + ' has no controlled hex to harvest.', '');
      } else {
        let ruinYield = ['grain', 'wood', 'stone'].slice().sort(function (a, b) { return pl.resources[a] - pl.resources[b]; })[0];
        const ranked = ctrl.map(function (idx) {
          const y = harvestSingle(p, idx, ruinYield);
          const val = (y.grain || 0) + (y.wood || 0) + (y.stone || 0) + (y.gold || 0) * 1.05;
          return { idx: idx, val: val + rand() * 0.05 };
        }).sort(function (a, b) { return b.val - a.val; });
        const selected = ranked.slice(0, 3).map(function (x) { return x.idx; });
        const empower = pl.influence >= 2 || (pl.influence >= 1 && state.round >= 5);
        const bonusChoice = pl.resources.grain <= pl.resources.wood ? 'grain' : 'wood';
        performHarvest(p, selected, { empowered: empower, ruinYield: ruinYield, bonusChoice: bonusChoice });
      }
    } else if (type === 'trade') {
      aiTrade(p);
    } else if (type === 'court') {
      aiCourt(p);
    } else if (type === 'muster') {
      beginAIMuster(p);
      return;
    }
    finishAIOrder(p, type);
  }

  function aiRaise(p) {
    const pl = P(p);
    const bonusState = { empowered: false, bonusChoice: null, discountUsed: false };
    let built = 0;
    while (built < 2) {
      const isSecond = built > 0;
      const candidates = [];
      CC.BUILDING_TYPES.forEach(function (type) {
        if (type === 'cathedral' && state.cathedralPool <= 0) return;
        const targets = validBuildTargets(p, type);
        if (!targets.length) return;
        let best = null;
        targets.forEach(function (idx) {
          const s = aiBuildTargetScore(p, type, idx);
          if (!best || s > best.score) best = { idx: idx, score: s };
        });
        candidates.push({ type: type, target: best.idx, priority: aiBuildPriority(p, type, best.idx, isSecond) });
      });
      candidates.sort(function (a, b) { return b.priority - a.priority; });
      let chosen = null;
      let chosenPreview = null;
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        const pv = raiseCost(p, c.type, isSecond, bonusState);
        if (canPay(p, pv.cost)) { chosen = c; chosenPreview = pv; break; }
      }
      if (!chosen && pl.influence >= 1 && !bonusState.empowered) {
        for (let i = 0; i < candidates.length && !chosen; i++) {
          const c = candidates[i];
          for (const choice of ['stone', 'wood']) {
            const test = { empowered: true, bonusChoice: choice, discountUsed: bonusState.discountUsed };
            const pv = raiseCost(p, c.type, isSecond, test);
            if (pv.discount > 0 && canPay(p, pv.cost)) {
              bonusState.empowered = true;
              bonusState.bonusChoice = choice;
              chosen = c;
              chosenPreview = pv;
              break;
            }
          }
        }
      }
      if (!chosen) break;
      if (!bonusState.empowered && pl.influence >= 1) {
        for (const choice of ['stone', 'wood']) {
          const test = { empowered: true, bonusChoice: choice, discountUsed: bonusState.discountUsed };
          const pv = raiseCost(p, chosen.type, isSecond, test);
          if (pv.discount > 0) {
            bonusState.empowered = true;
            bonusState.bonusChoice = choice;
            chosenPreview = pv;
            break;
          }
        }
      }
      chosenPreview = raiseCost(p, chosen.type, isSecond, bonusState);
      if (!canPay(p, chosenPreview.cost)) break;
      const gotDiscount = chosenPreview.discount > 0;
      const builtOk = applyBuild(p, chosen.type, chosen.target, chosenPreview.cost);
      if (!builtOk) break;
      if (gotDiscount) bonusState.discountUsed = true;
      built++;
    }
    if (bonusState.empowered) addInfluence(p, -1);
    if (built === 0) logEvent(pName(p) + ' finds no building they can afford.', '');
  }

  function aiTrade(p) {
    const pl = P(p);
    const current = pl.pact;
    if (current != null) {
      settleTradePact(p, current);
    } else {
      const wantPact = pl.house === 'vance' || pl.resources.gold < 6 || rand() < 0.55;
      if (wantPact) {
        const n = state.players.length;
        const neighbour = (p + 1) % n;
        settleTradePact(p, neighbour);
      }
    }
    if (pl.influence >= 2 && pl.resources.gold < 5) {
      addInfluence(p, -1);
      addRes(p, 'gold', 1);
      logEvent(pName(p) + ' spends 1 Influence empowering Trade (+1 Gold).', 'gold');
    }
    aiRunMarket(p, 2);
  }

  function aiRunMarket(p, limit) {
    let used = 0;
    while (used < limit) {
      const pl = P(p);
      const rates = marketRates(p);
      const res = pl.resources;
      const deficits = [
        { r: 'stone', want: 3, score: (3 - Math.min(3, res.stone)) * 11 + (res.stone < 2 ? 6 : 0) },
        { r: 'wood', want: 3, score: (3 - Math.min(3, res.wood)) * 10 + (res.wood < 2 ? 4 : 0) },
        { r: 'grain', want: 2, score: (2 - Math.min(2, res.grain)) * 8 }
      ].filter(function (d) { return d.score > 0; }).sort(function (a, b) { return b.score - a.score; });
      let did = false;
      for (let i = 0; i < deficits.length; i++) {
        const d = deficits[i];
        const cost = rates.buyCosts[d.r];
        const reserveAllowed = limit === 2 && !P(p).isHuman ? 0 : 1;
        if (res.gold >= cost + reserveAllowed || (res.gold >= cost && d.score >= 15)) {
          if (buyResource(p, d.r)) { used++; did = true; break; }
        }
      }
      if (did) continue;
      const sellOptions = ['grain', 'wood', 'stone'].map(function (r) {
        return { r: r, surplus: res[r] - rates.sellNeed - (r === 'grain' ? 2 : 3) };
      }).filter(function (x) { return x.surplus >= 1 || (res.gold <= 1 && res[x.r] >= rates.sellNeed + (rates.fair ? 0 : 1)); })
        .sort(function (a, b) { return b.surplus - a.surplus; });
      if (sellOptions.length && (res.gold < 8 || sellOptions[0].surplus >= 3)) {
        if (sellResource(p, sellOptions[0].r)) { used++; continue; }
      }
      break;
    }
  }

  function aiCourt(p) {
    const pl = P(p);
    let solisMode = 'none';
    let keepCards = [];
    let discardCards = [];
    if (pl.house === 'solis' && !pl.solisVpUsed) {
      solisMode = state.round >= state.maxRound ? 'vp' : 'draw';
    }
    if (solisMode !== 'vp') {
      const keepCount = solisMode === 'draw' ? 2 : 1;
      const drawn = drawCharterCards(keepCount + 1);
      const kept = aiPickCharterKeep(p, drawn, Math.min(keepCount, drawn.length));
      const keptSet = new Set(kept.map(function (c) { return c.uid; }));
      keepCards = kept;
      discardCards = drawn.filter(function (c) { return !keptSet.has(c.uid); });
    }
    performCourt(p, {
      empowered: false, solisMode: solisMode,
      keepCards: keepCards, discardCards: discardCards,
      pactChoice: pl.pact
    });
  }

  /* ---------- AI Muster ---------- */
  function aiPickRallyHex(p) {
    let ctrl = controlledList(p);
    if (!ctrl.length) {
      const any = [];
      state.hexes.forEach(function (h, idx) { if (canRecruitAt(p, idx)) any.push(idx); });
      if (!any.length) return null;
      let best = any[0], bestScore = -Infinity;
      any.forEach(function (idx) {
        const s = aiHexTargetValue(idx, p) + (idx === state.centerIndex ? 50 : 0) + rand();
        if (s > bestScore) { bestScore = s; best = idx; }
      });
      return best;
    }
    let best = ctrl[0], bestScore = -Infinity;
    ctrl.forEach(function (idx) {
      const h = state.hexes[idx];
      let s = -h.dist * 3 + h.banners[p] * 2;
      if (idx === state.centerIndex) s += 38;
      h.nb.forEach(function (j) {
        const c = controllerOf(state.hexes[j]);
        if (c === null) s += 2;
        else if (c !== p) s += 7;
        if (j === state.centerIndex) s += 9;
      });
      if (h.home != null) s += 3;
      if (h.terrain === 'highlands') s += 3;
      s += rand() * 1.5;
      if (s > bestScore) { bestScore = s; best = idx; }
    });
    return best;
  }

  function aiHexTargetValue(idx, p) {
    const h = state.hexes[idx];
    let v = 0;
    if (idx === state.centerIndex) v += 96;
    const terrainScore = { plains: 15, forest: 18, highlands: 23, coast: 21, ruins: 19, citadel: 0 }[h.terrain] || 0;
    v += terrainScore;
    v += Math.max(0, state.maxDist - h.dist) * 2;
    if (h.building) {
      v += CC.BUILDINGS[h.building].vp * 4;
      if (h.building === 'cathedral') v += 10;
      if (h.building === 'keep') v += 6;
    }
    if (h.terrain === 'ruins' && !h.ruinsClaimed) v += 5;
    return v;
  }

  function aiHoldingValue(idx, p) {
    const h = state.hexes[idx];
    let v = aiHexTargetValue(idx, p) * 0.7 + h.banners[p] * 4;
    h.nb.forEach(function (j) {
      const c = controllerOf(state.hexes[j]);
      if (c !== null && c !== p) v -= 4;
    });
    return v;
  }

  function aiPlanAttack(p, origin, target, maxGroup) {
    const hT = state.hexes[target];
    const d = controllerOf(hT);
    if (d === null || d === p) return null;
    const defBanners = hT.banners[d] || 0;
    if (defBanners <= 0) return null;
    const buildingDef = hT.building ? CC.BUILDINGS[hT.building].defense : 0;
    const terrainDef = terrainDefenseFor(d, target);
    const dBonus = state.roundData.musterBonus[d] ? 1 : 0;
    const aBonus = state.roundData.musterBonus[p] ? 1 : 0;
    const dBase = defBanners + buildingDef + terrainDef + dBonus;
    const dMaxGold = Math.min(2, P(d).resources.gold);
    const aMaxGold = Math.min(2, P(p).resources.gold);
    const korrPossible = P(p).house === 'korr' && hT.terrain !== 'citadel';
    const hO = state.hexes[origin];
    const losesOrigin = (hO.banners[p] - 1) <= 0;
    let best = null;
    for (let g = 1; g <= maxGroup; g++) {
      const tieWin = korrPossible && g >= 3;
      for (let ag = 0; ag <= aMaxGold; ag++) {
        const aTotal = g + aBonus + ag;
        const neededDef = tieWin ? aTotal - dBase + 1 : aTotal - dBase;
        if (neededDef > dMaxGold) {
          let score = aiHexTargetValue(target, p) + 11 - ag * 4.5 - (g - 1) * 2.2;
          if (losesOrigin) {
            score -= origin === state.centerIndex ? 55 : 16;
            score -= aiHoldingValue(origin, p) * 0.25;
          }
          if (!best || score > best.score) best = { kind: 'attack', origin: origin, target: target, count: g, attackerGold: ag, score: score };
          break;
        }
      }
    }
    return best;
  }

  function aiChooseMusterMove(p, locked) {
    const origins = controlledList(p).filter(function (idx) { return movableAt(p, idx, locked) > 0; });
    let best = null;
    origins.forEach(function (origin) {
      const movable = movableAt(p, origin, locked);
      const reach = movementDistances(p, origin);
      reach.forEach(function (d, target) {
        if (d === 0) return;
        if (controllerOf(state.hexes[target]) === p) return;
        if (enemyBannersAt(target, p) > 0) {
          const atk = aiPlanAttack(p, origin, target, movable);
          if (atk && (!best || atk.score > best.score)) best = atk;
        } else {
          const hO = state.hexes[origin];
          const remain = hO.banners[p] - 1;
          let score = aiHexTargetValue(target, p);
          if (remain <= 0) {
            score -= origin === state.centerIndex ? 55 : 20;
            score -= aiHoldingValue(origin, p) * 0.35;
          }
          score += rand() * 1.2;
          if (score > 23 && (!best || score > best.score)) {
            best = { kind: 'move', origin: origin, target: target, count: 1, score: score };
          }
        }
      });
    });
    return best;
  }

  function beginAIMuster(p) {
    const pl = P(p);
    const useBonus = pl.influence >= 2 || (pl.influence >= 1 && pl.house === 'korr');
    if (useBonus) {
      addInfluence(p, -1);
      state.roundData.musterBonus[p] = true;
      logEvent(pName(p) + ' spends 1 Influence empowering Muster (+1 in their next Skirmish this round).', 'gold');
    }
    const quota = Math.min(pl.house === 'korr' ? 3 : 2, bannerSupply(p));
    const rally = aiPickRallyHex(p);
    let placed = 0;
    if (rally != null) {
      while (placed < quota) {
        state.hexes[rally].banners[p] = (state.hexes[rally].banners[p] || 0) + 1;
        placed++;
      }
    }
    if (placed > 0) logEvent(pName(p) + ' musters ' + placed + ' Banner' + (placed === 1 ? '' : 's') + ' at ' + coordLabel(rally) + '.', '');
    state.aiMuster = { p: p, locked: {}, moves: 0 };
    save();
    render();
    scheduleAIMuster(360);
  }

  function runAIMusterNext() {
    if (!state || !state.aiMuster || state.phase !== 'resolve' || state.skirmish) return;
    const p = state.aiMuster.p;
    if (state.activeIndex >= state.players.length || orderPlayerAt(state.activeIndex) !== p || state.roundData.orderDone[state.activeIndex]) {
      state.aiMuster = null;
      return;
    }
    if (state.aiMuster.moves >= 14) {
      finishAIOrder(p, 'muster');
      return;
    }
    const mv = aiChooseMusterMove(p, state.aiMuster.locked);
    if (!mv) {
      finishAIOrder(p, 'muster');
      return;
    }
    state.aiMuster.moves++;
    if (mv.kind === 'attack') {
      startSkirmish({
        attacker: p, defender: controllerOf(state.hexes[mv.target]), origin: mv.origin,
        target: mv.target, count: mv.count, context: 'aiMuster', attackerGold: mv.attackerGold
      });
    } else {
      applyBannerMove(p, mv.origin, mv.target, mv.count, state.aiMuster.locked);
      save();
      render();
      scheduleAIMuster(330);
    }
  }

  /* ============================================================
     Flow — phase 2, phase 3, round advance, final scoring
     ============================================================ */
  function continueResolution() {
    if (!state || state.phase !== 'resolve') return;
    if (state.skirmish) return;
    if (state.aiMuster) {
      if (!aiMusterTimer) scheduleAIMuster(120);
      return;
    }
    if (state.pending) return;
    const n = state.players.length;
    while (state.activeIndex < n && state.roundData.orderDone[state.activeIndex]) state.activeIndex++;
    if (state.activeIndex >= n) {
      finishResolvePhase();
      return;
    }
    const p = orderPlayerAt(state.activeIndex);
    const type = state.roundData.chosenOrders[state.activeIndex];
    if (!type) {
      state.roundData.chosenOrders[state.activeIndex] = 'court';
      save();
      scheduleFlow(continueResolution, 80);
      return;
    }
    if (P(p).isHuman) {
      beginHumanOrder(p, state.activeIndex, type);
    } else {
      aiPerformOrder(p, type);
    }
  }

  function applyGrandTournament() {
    if (!eventIs('tournament')) return;
    const totals = state.players.map(function (pl, i) { return { p: i, total: bannerTotal(i) }; });
    const top = Math.max.apply(null, totals.map(function (x) { return x.total; }));
    const leaders = totals.filter(function (x) { return x.total === top; }).map(function (x) { return x.p; });
    if (leaders.length === 1) {
      const p = leaders[0];
      addInfluence(p, 2);
      addRes(p, 'gold', 2);
      logEvent('Grand Tournament: ' + pName(p) + ' fields the most Banners (' + top + ') and gains +2 Influence and +2 Gold.', 'gold');
    } else {
      leaders.forEach(function (p) { addInfluence(p, 1); addRes(p, 'gold', 1); });
      logEvent('Grand Tournament: ' + leaders.map(pName).join(', ') + ' tie with ' + top + ' Banners; each gains +1 Influence and +1 Gold.', 'gold');
    }
  }

  function applyUpkeepGlobals() {
    const center = state.centerIndex;
    const holder = controllerOf(state.hexes[center]);
    if (holder !== null) {
      addRes(holder, 'gold', 1);
      const vp = citadelVP();
      addVP(holder, 'citadel', vp);
      P(holder).citadelRounds++;
      logEvent(pName(holder) + ' holds the High Citadel: +1 Gold and +' + vp + ' Prestige.', 'gold');
    } else {
      logEvent('The High Citadel stands unclaimed this season.');
    }
    if (eventIs('iron')) {
      state.players.forEach(function (pl, i) {
        if (state.hexes.some(function (h) { return controllerOf(h) === i && h.terrain === 'highlands'; })) {
          addInfluence(i, 1);
          logEvent(pName(i) + ' controls Highlands during the Iron Shortage: +1 Influence.', 'good');
        }
      });
    }
  }

  function finishResolvePhase() {
    if (!state || state.phase !== 'resolve') return;
    state.pending = null;
    state.aiMuster = null;
    state.skirmish = null;
    applyGrandTournament();
    state.phase = 'upkeep';
    state.upkeepIndex = 0;
    state.upkeepDraft = null;
    applyUpkeepGlobals();
    save();
    render();
    scheduleFlow(proceedUpkeep, 580);
  }

  function createUpkeepDraft(p) {
    const pl = P(p);
    const res = pl.resources;
    const hasKeepOrTower = hasControlledBuilding(p, 'keep') || hasControlledBuilding(p, 'watchtower');
    const assetTotal = res.grain + res.wood + res.stone + res.gold;
    const basicTotal = res.grain + res.wood + res.stone;
    const rates = marketRates(p);
    return {
      player: p,
      raiderPending: eventIs('raiders') && !hasKeepOrTower && assetTotal > 0,
      raiderImmune: eventIs('raiders') && hasKeepOrTower,
      taxPending: eventIs('tax') && basicTotal > 8,
      taxExempt: eventIs('tax') && basicTotal <= 8,
      taxDiscard: [],
      exchangeUsed: 0,
      maxExchanges: rates.maxUpkeepExchanges
    };
  }

  function applyRaiderLoss(p, res) {
    if ((P(p).resources[res] || 0) <= 0) return false;
    P(p).resources[res] -= 1;
    logEvent('Border Raiders: ' + pName(p) + ' loses 1 ' + RESOURCE_META[res].name + '.', 'war');
    return true;
  }

  function applyTaxGold(p) {
    if (P(p).resources.gold < 1) return false;
    P(p).resources.gold -= 1;
    logEvent('Tax Collector: ' + pName(p) + ' pays 1 Gold.', 'gold');
    return true;
  }
  function applyTaxDiscard(p, picks) {
    const need = picks.slice(0, 2);
    for (let i = 0; i < need.length; i++) {
      if ((P(p).resources[need[i]] || 0) <= 0) return false;
    }
    need.forEach(function (r) { P(p).resources[r] -= 1; });
    logEvent('Tax Collector: ' + pName(p) + ' discards 2 resources (' + need.map(function (r) { return RESOURCE_META[r].short; }).join(' + ') + ').', 'gold');
    return true;
  }

  function recallExhausted(p, order) {
    if (order === 'court' || P(p).orders[order] !== 'exhausted' || P(p).resources.gold < 2) return false;
    P(p).resources.gold -= 2;
    P(p).orders[order] = 'ready';
    logEvent(pName(p) + ' pays 2 Gold to recall ' + CC.ORDERS_BY_ID[order].name + '.', 'court');
    return true;
  }

  function aiUpkeep(p) {
    const pl = P(p);
    const draft = createUpkeepDraft(p);
    if (draft.raiderPending) {
      const options = ['grain', 'wood', 'stone'].sort(function (a, b) { return pl.resources[b] - pl.resources[a]; });
      const pick = options.find(function (r) { return pl.resources[r] > 0; }) || 'gold';
      applyRaiderLoss(p, pick);
    }
    if (draft.taxPending) {
      if (pl.resources.gold >= 2) {
        applyTaxGold(p);
      } else {
        const picks = [];
        for (let k = 0; k < 2; k++) {
          const opts = ['grain', 'wood', 'stone'].filter(function (r) { return pl.resources[r] > 0; })
            .sort(function (a, b) { return pl.resources[b] - pl.resources[a]; });
          if (opts.length) { pl.resources[opts[0]] -= 1; picks.push(opts[0]); }
        }
        if (picks.length) logEvent('Tax Collector: ' + pName(p) + ' discards ' + picks.length + ' resources.', 'gold');
      }
    }
    aiRunMarket(p, draft.maxExchanges);
    /* A wealthy rival occasionally buys back a useful exhausted Order. */
    let recalls = 0;
    while (recalls < 2 && P(p).resources.gold >= 5) {
      const ex = exhaustedOrders(p);
      const priority = ['raise', 'charter', 'muster', 'harvest', 'trade'];
      const pick = priority.find(function (o) { return ex.includes(o); });
      if (!pick) break;
      if (!recallExhausted(p, pick)) break;
      recalls++;
    }
  }

  function proceedUpkeep() {
    if (!state || state.phase !== 'upkeep' || state.skirmish) return;
    if (state.upkeepDraft) { render(); return; }
    const n = state.players.length;
    if (state.upkeepIndex == null) state.upkeepIndex = 0;
    if (state.upkeepIndex >= n) {
      finishRound();
      return;
    }
    const p = state.upkeepIndex;
    if (P(p).isHuman) {
      state.upkeepDraft = createUpkeepDraft(p);
      save();
      render();
    } else {
      aiUpkeep(p);
      state.upkeepIndex++;
      save();
      render();
      scheduleFlow(proceedUpkeep, 380);
    }
  }

  function endHumanUpkeep() {
    const draft = state.upkeepDraft;
    if (!draft) return;
    if (draft.raiderPending || draft.taxPending) return;
    state.upkeepDraft = null;
    state.upkeepIndex++;
    save();
    render();
    scheduleFlow(proceedUpkeep, 360);
  }

  function finishRound() {
    if (!state || state.phase !== 'upkeep') return;
    if (state.roundData.lastCathedralBuilt) {
      logEvent('The last Cathedral has been raised — the age closes early after Season ' + ROMAN[state.round - 1] + '.', 'gold');
      endGame();
      return;
    }
    if (state.round >= state.maxRound) {
      endGame();
      return;
    }
    state.round++;
    beginRound();
    save();
    render();
  }

  function computeFinalScores() {
    const n = state.players.length;
    const rows = [];
    const majorityByTerrain = {};
    TERRAIN_KEYS.forEach(function (t) { majorityByTerrain[t] = new Array(n).fill(0); });

    for (let p = 0; p < n; p++) {
      let buildingVP = 0;
      const buildings = {};
      CC.BUILDING_TYPES.forEach(function (t) { buildings[t] = 0; });
      controlledList(p).forEach(function (idx) {
        const h = state.hexes[idx];
        if (h.building) {
          buildings[h.building]++;
          buildingVP += CC.BUILDINGS[h.building].vp;
        }
        if (h.terrain !== 'citadel' && majorityByTerrain[h.terrain]) {
          majorityByTerrain[h.terrain][p]++;
          if (h.building === 'cathedral') majorityByTerrain[h.terrain][p]++;
        }
      });
      const charterScores = P(p).charters.map(function (c) {
        return { cid: c.cid, title: CC.CHARTERS_BY_ID[c.cid].title, score: scoreCharterNow(p, c.cid) };
      });
      const charterVP = charterScores.reduce(function (a, x) { return a + x.score; }, 0);
      const stockSets = Math.floor((P(p).resources.grain + P(p).resources.wood + P(p).resources.stone) / 4);
      rows.push({
        p: p, buildings: buildings, buildingVP: buildingVP,
        charters: charterScores, charterVP: charterVP,
        stockSets: stockSets, stockVP: stockSets,
        citadelVP: P(p).vp.citadel, pilgrimageVP: P(p).vp.pilgrimage, solisVP: P(p).vp.solis,
        immediateVP: earnedVP(p),
        majorityCount: {}, majorityVP: 0,
        influence: P(p).influence, gold: P(p).resources.gold,
        cathedrals: buildings.cathedral, controlled: controlledCount(p)
      });
    }

    TERRAIN_KEYS.forEach(function (t) {
      const counts = majorityByTerrain[t];
      const top = Math.max.apply(null, counts);
      let second = 0;
      counts.forEach(function (c) { if (c < top && c > second) second = c; });
      rows.forEach(function (row) {
        const c = counts[row.p];
        let place = 0, vp = 0;
        if (c > 0 && c === top) { place = 1; vp = 4; }
        else if (c > 0 && c === second && top > second) { place = 2; vp = 2; }
        row.majorityCount[t] = { count: c, place: place, vp: vp };
        row.majorityVP += vp;
      });
    });

    rows.forEach(function (r) {
      r.total = r.buildingVP + r.majorityVP + r.immediateVP + r.charterVP + r.stockVP;
    });
    function cmp(a, b) {
      if (b.total !== a.total) return b.total - a.total;
      if (b.influence !== a.influence) return b.influence - a.influence;
      if (b.cathedrals !== a.cathedrals) return b.cathedrals - a.cathedrals;
      if (b.gold !== a.gold) return b.gold - a.gold;
      return a.p - b.p;
    }
    rows.sort(cmp);
    const top = rows[0];
    const winners = rows.filter(function (r) {
      return r.total === top.total && r.influence === top.influence && r.cathedrals === top.cathedrals && r.gold === top.gold;
    }).map(function (r) { return r.p; });
    function tieKey(r) { return [r.total, r.influence, r.cathedrals, r.gold].join('|'); }
    rows.forEach(function (r, idx) {
      const firstSame = rows.findIndex(function (x) { return tieKey(x) === tieKey(r); });
      r.place = firstSame + 1;
    });
    return {
      rows: rows, winners: winners,
      citadelVP: citadelVP(), roundsPlayed: state.round
    };
  }

  function endGame() {
    const scores = computeFinalScores();
    state.phase = 'gameover';
    state.finalScores = scores;
    state.winnerIds = scores.winners.slice();
    state.pending = null;
    state.skirmish = null;
    state.aiMuster = null;
    state.upkeepDraft = null;
    state.pick = null;
    ui.hideResult = false;
    const w = scores.winners;
    logEvent('Final Chronicle: ' + w.map(pName).join(' and ') + (w.length > 1 ? ' share the crown.' : ' takes the crown.'), 'gold');
    save();
    render();
  }

  function resumeFlow() {
    if (!state) { render(); return; }
    render();
    if (state.phase === 'gameover' || state.phase === 'decree') return;
    if (state.phase === 'resolve') {
      if (state.skirmish) return;
      if (state.aiMuster) { scheduleAIMuster(220); return; }
      if (state.pending) return;
      scheduleFlow(continueResolution, 180);
      return;
    }
    if (state.phase === 'upkeep') {
      if (state.skirmish) return;
      if (state.upkeepDraft) return;
      scheduleFlow(proceedUpkeep, 220);
    }
  }

  /* ============================================================
     Rendering — shell, home, header, board and side rails
     ============================================================ */
  function crestHtml(house, extra) {
    return '<span class="crest ' + (extra || '') + '" style="--c:' + house.color + ';--cl:' + house.light + '">' + CC.icon(house.sigil, 17) + '</span>';
  }

  function costChips(cost) {
    let out = '<span class="cost-row">';
    let any = false;
    ['wood', 'grain', 'stone', 'gold'].forEach(function (r) {
      if (!cost || !cost[r]) return;
      any = true;
      out += '<span class="cost-chip ' + r + '">' + CC.icon(RESOURCE_META[r].icon, 10) + ' ' + cost[r] + '</span>';
    });
    if (!any) out += '<span class="cost-chip">free</span>';
    return out + '</span>';
  }

  function phaseLabel() {
    if (!state) return '';
    if (state.phase === 'decree') return 'Phase 1 · Decree';
    if (state.phase === 'resolve') return 'Phase 2 · Orders';
    if (state.phase === 'upkeep') return 'Phase 3 · Upkeep';
    if (state.phase === 'gameover') return 'Final Chronicle';
    return 'The Realm';
  }
  function phaseNoun() {
    if (state.phase === 'decree') return 'Royal Decree';
    if (state.phase === 'resolve') return 'Resolve Orders';
    if (state.phase === 'upkeep') return 'Upkeep';
    if (state.phase === 'gameover') return 'Final Scoring';
    return '';
  }
  function currentHerald() {
    if (state.roundData) return state.roundData.startHerald;
    return state.herald;
  }

  function displayPlayer() {
    if (!state) return null;
    if (state.phase === 'gameover') return state.winnerIds && state.winnerIds.length ? state.winnerIds[0] : 0;
    if (state.skirmish) {
      const st = state.skirmish.stage;
      if (st === 'defenderPass' || st === 'defenderCommit' || st === 'retreat') return state.skirmish.defender;
      return state.skirmish.attacker;
    }
    if (state.phase === 'resolve') {
      if (state.pending) return state.pending.player;
      if (state.activeIndex < state.players.length) return orderPlayerAt(state.activeIndex);
      return null;
    }
    if (state.phase === 'upkeep') {
      if (state.upkeepDraft) return state.upkeepDraft.player;
      if (state.upkeepIndex != null && state.upkeepIndex < state.players.length) return state.upkeepIndex;
      return null;
    }
    if (state.phase === 'decree' && state.pick) return state.pick.queue[state.pick.idx] != null ? state.pick.queue[state.pick.idx] : null;
    return null;
  }

  function renderHome() {
    const s = ui.setup;
    const count = Number(s.players) || 4;
    const isSolo = s.mode !== 'pass';
    const houseChoices = CC.HOUSES.map(function (h) {
      return '<button type="button" class="house-choice' + (s.house === h.id ? ' on' : '') + '" data-action="setup-house" data-value="' + h.id + '" title="' + esc(h.desc) + '">' +
        crestHtml(h) +
        '<span class="house-choice-text"><span class="house-choice-name">' + esc(h.name) + '</span><span class="house-choice-sub">' + esc(h.short) + '</span></span>' +
        '</button>';
    }).join('');
    const soloExtras = isSolo ? (
      '<div class="form-label"><span>Your name</span><small>Seat I · First Herald</small></div>' +
      '<input class="text-input" id="setup-name" data-setup="name" maxlength="24" autocomplete="off" placeholder="Sovereign of the realm" value="' + esc(s.name) + '" aria-label="Your name">' +
      '<div class="form-label"><span>Choose your noble house</span><small>' + (count - 1) + ' rival houses drawn from the rest</small></div>' +
      '<div class="house-grid">' + houseChoices + '</div>'
    ) : (
      '<div class="setup-desc"><strong>Pass &amp; Play.</strong> All ' + count + ' seats are human. Houses are dealt at random. When a Royal Order must be chosen, you will be asked to pass the device so each sovereign can choose in secret.</div>'
    );
    return '<div class="home">' +
      '<div class="home-inner">' +
        '<section class="home-hero">' +
          '<div class="hero-seal">' + CC.icon('crown', 34) + '</div>' +
          '<div class="hero-eyebrow">A game of realms, rivals &amp; renown</div>' +
          '<h1 class="home-title">Charter <span>&amp;</span> Crown<small>KINGDOM BUILDER</small></h1>' +
          '<p class="home-lede">Six seasons. One realm. Raise a kingdom from scattered tiles, outmanoeuvre rival noble houses, and leave a legacy worthy of the crown.</p>' +
          '<div class="feature-list">' +
            '<div class="feature"><span class="feature-icon">' + CC.icon('map', 15) + '</span><span><b>Shape a living realm.</b> Expand by charter, build tall by raise, and forge a border worth defending.</span></div>' +
            '<div class="feature"><span class="feature-icon">' + CC.icon('scroll', 15) + '</span><span><b>Choose in secret.</b> Every house plays one Royal Order each season — simultaneous decrees, with no waiting for your turn.</span></div>' +
            '<div class="feature"><span class="feature-icon">' + CC.icon('crown', 15) + '</span><span><b>Win more than battles.</b> Trade pacts, ancient ruins, cathedrals, secret charters and the High Citadel all decide the crown.</span></div>' +
          '</div>' +
          renderHeroMosaic() +
          '<div class="hero-foot">4–6 sovereigns · 6 seasons · 60–90 minutes on the table</div>' +
        '</section>' +
        '<section class="setup-card" aria-label="New game setup">' +
          '<div class="setup-inner">' +
            '<div class="setup-head">' +
              '<div class="setup-head-icon">' + CC.icon('scroll', 20) + '</div>' +
              '<div><h2 class="setup-title">New Reign</h2><p class="setup-sub">Choose your court and claim your place in the chronicle.</p></div>' +
            '</div>' +
            '<div class="form-label"><span>How many sovereigns?</span><small>Map grows with the table</small></div>' +
            '<div class="segmented" role="group" aria-label="Number of players">' +
              [4, 5, 6].map(function (num) {
                return '<button type="button" class="seg-btn' + (count === num ? ' on' : '') + '" data-action="setup-players" data-value="' + num + '"><b>' + num + '</b><span>players</span></button>';
              }).join('') +
            '</div>' +
            '<div class="form-label"><span>How will you play?</span><small>Hot-seat passes the device</small></div>' +
            '<div class="mode-grid" role="group" aria-label="Play mode">' +
              '<button type="button" class="mode-card' + (s.mode === 'solo' ? ' on' : '') + '" data-action="setup-mode" data-value="solo"><span class="mode-icon">' + CC.icon('crown', 15) + '</span><span><span class="mode-name">Solo vs AI</span><span class="mode-desc">You against ' + (count - 1) + ' rival houses</span></span></button>' +
              '<button type="button" class="mode-card' + (s.mode === 'pass' ? ' on' : '') + '" data-action="setup-mode" data-value="pass"><span class="mode-icon">' + CC.icon('users', 15) + '</span><span><span class="mode-name">Pass &amp; Play</span><span class="mode-desc">' + count + ' humans · secret orders</span></span></button>' +
            '</div>' +
            soloExtras +
            '<button type="button" class="btn gold wide start-btn" data-action="start-game">' + CC.icon('crown', 18) + ' Seal the Charter &amp; Begin</button>' +
            '<div class="setup-note">' + CC.icon('check', 11) + ' Progress saves automatically in this browser · no account needed</div>' +
          '</div>' +
        '</section>' +
      '</div>' +
    '</div>';
  }

  function renderHeroMosaic() {
    const size = 27, cx = 242, cy = 98;
    const tiles = [];
    let ti = 0;
    const patterns = ['plains', 'forest', 'coast', 'highlands', 'forest', 'plains', 'ruins', 'coast', 'plains', 'highlands', 'forest', 'plains', 'ruins', 'coast', 'highlands', 'forest', 'plains', 'forest', 'coast'];
    for (let q = -2; q <= 2; q++) {
      for (let r = -2; r <= 2; r++) {
        if (Math.abs(q + r) > 2) continue;
        const t = (q === 0 && r === 0) ? 'citadel' : patterns[(ti * 7 + 3) % patterns.length];
        if (!(q === 0 && r === 0)) ti++;
        const x = cx + size * Math.sqrt(3) * (q + r / 2);
        const y = cy + size * 1.5 * r;
        const pts = [];
        for (let k = 0; k < 6; k++) {
          const a = (Math.PI / 180) * (60 * k - 30);
          pts.push((x + (size - 1.2) * Math.cos(a)).toFixed(1) + ',' + (y + (size - 1.2) * Math.sin(a)).toFixed(1));
        }
        const tInfo = CC.TERRAINS[t];
        tiles.push('<g opacity="' + (t === 'citadel' ? '1' : '.9') + '">' +
          '<polygon points="' + pts.join(' ') + '" fill="' + tInfo.color + '" stroke="' + tInfo.stroke + '" stroke-width="1.3"/>' +
          '<polygon points="' + pts.join(' ') + '" fill="none" stroke="' + (t === 'citadel' ? '#ffe3a1' : 'rgba(255,245,220,.16)') + '" stroke-width="' + (t === 'citadel' ? '2.2' : '1') + '" transform="translate(' + x.toFixed(1) + ',' + y.toFixed(1) + ') scale(.88) translate(' + (-x).toFixed(1) + ',' + (-y).toFixed(1) + ')"/>' +
          '<g transform="translate(' + x.toFixed(1) + ',' + (y + 1).toFixed(1) + ')" color="rgba(255,248,232,.76)">' + CC.svgIcon(tInfo.icon, 0, -3, 19, '') + '</g>' +
          '</g>');
        if (t === 'plains' && q === -1 && r === 0) {
          tiles.push('<g transform="translate(' + (x + 8).toFixed(1) + ',' + (y + 11).toFixed(1) + ')"><circle r="7.5" fill="#142536" stroke="#f3d694" stroke-width="1"/><g color="#ffe2a4">' + CC.svgIcon('settlement', 0, 0, 10, '') + '</g></g>');
        }
        if (t === 'citadel') {
          tiles.push('<g transform="translate(' + (x + 11).toFixed(1) + ',' + (y + 12).toFixed(1) + ')"><path d="M-8 -6 H8 V5 L0 10 L-8 5 Z" fill="#d3a64f" stroke="#fff1c1" stroke-width="1.2"/><text x="0" y="3" text-anchor="middle" font-size="10" font-weight="800" fill="#1d1a12">1</text></g>');
        }
      }
    }
    return '<div class="hero-mosaic" aria-hidden="true"><svg viewBox="0 0 484 196">' + tiles.join('') + '</svg></div>';
  }

  function renderGame() {
    return '<div class="app">' +
      renderTopbar() +
      '<main class="game-shell">' +
        '<aside class="left-rail" aria-label="Realm overview">' + renderPlayersPanel() + renderEventPanel() + renderInspectorPanel() + '</aside>' +
        '<section class="board-panel" aria-label="The hex realm">' +
          '<div class="board-head">' +
            '<span class="phase-pill">' + CC.icon('clock', 12) + ' ' + esc(phaseLabel()) + '</span>' +
            '<div class="board-prompt">' + esc(boardPrompt()) + '</div>' +
            '<div class="board-tools"><button type="button" class="btn ghost" data-action="open-codex" data-tab="rules">' + CC.icon('book', 13) + ' Codex</button></div>' +
          '</div>' +
          renderRevealStrip() +
          '<div class="board-wrap">' + renderBoardSvg() + '</div>' +
          '<div class="board-foot">' +
            '<div class="legend">' +
              ['citadel', 'plains', 'forest', 'highlands', 'coast', 'ruins'].map(function (t) {
                return '<span class="legend-item"><i class="legend-dot" style="background:' + CC.TERRAINS[t].color + '"></i>' + esc(CC.TERRAINS[t].short) + '</span>';
              }).join('') +
            '</div>' +
            '<div class="legend-hint"><span class="hint-swatch"><i></i>valid target</span><span class="hint-swatch danger"><i></i>enemy hex</span><span class="hint-swatch origin"><i></i>your stack</span></div>' +
          '</div>' +
        '</section>' +
        '<aside class="right-rail" aria-label="Turn and orders">' + renderTurnPanel() + renderHandPanel() + renderChroniclePanel() + '</aside>' +
      '</main>' +
    '</div>' +
    renderModal();
  }

  function renderRevealStrip() {
    if (!state || !state.roundData) return '';
    if (state.phase !== 'resolve' && state.phase !== 'upkeep') return '';
    const chosen = state.roundData.chosenOrders;
    if (!chosen || chosen.some(function (c) { return !c; })) return '';
    const chips = [];
    for (let pos = 0; pos < state.players.length; pos++) {
      const p = orderPlayerAt(pos);
      const o = CC.ORDERS_BY_ID[chosen[pos]];
      if (!o) continue;
      const isCurrent = state.phase === 'resolve' && state.activeIndex === pos && !state.roundData.orderDone[pos];
      const isDone = state.roundData.orderDone[pos];
      const h = houseOf(p);
      chips.push('<span class="reveal-chip' + (isCurrent ? ' current' : '') + (isDone ? ' done' : '') + '" title="' + esc(pName(p) + ' — ' + o.name) + '">' +
        '<span class="crest xs" style="--c:' + h.color + ';--cl:' + h.light + '">' + CC.icon(h.sigil, 10) + '</span>' +
        '<span class="rc-name">' + esc(pName(p)) + '</span>' +
        '<span class="rc-order">' + CC.icon(o.icon, 11) + ' ' + esc(o.name) + '</span>' +
      '</span>');
    }
    return '<div class="reveal-strip" aria-label="Royal Orders revealed"><span class="reveal-label">Revealed</span><div class="reveal-chips">' + chips.join('') + '</div></div>';
  }

  function renderTopbar() {
    const herald = currentHerald();
    const hh = houseOf(herald);
    let pips = '';
    for (let i = 0; i < 6; i++) {
      let cls = 'season-pip';
      if (i + 1 < state.round) cls += ' past';
      if (i + 1 === state.round && state.phase !== 'gameover') cls += ' active';
      if (state.phase === 'gameover') cls += ' past';
      pips += '<span class="' + cls + '" title="Season ' + ROMAN[i] + '">' + ROMAN[i] + '</span>';
    }
    return '<header class="topbar">' +
      '<div class="brand"><span class="brand-seal">' + CC.icon('crown', 21) + '</span><span class="brand-text"><span class="brand-title">Charter &amp; Crown</span><span class="brand-sub">A living tabletop realm</span></span></div>' +
      '<div class="season-track" aria-label="Season ' + state.round + ' of 6">' + pips +
        '<span class="season-label">Season <strong>' + ROMAN[state.round - 1] + '</strong> · ' + esc(phaseNoun()) + '</span></div>' +
      '<div class="top-actions">' +
        '<span class="herald-chip" title="First Herald — leads Phase 2 this season">' + crestHtml(hh, 'xs') + '<span>Herald · ' + esc(pName(herald)) + '</span></span>' +
        (state.phase === 'gameover' ? '<button type="button" class="btn ghost" data-action="show-results">' + CC.icon('crown', 13) + ' <span>Final Scores</span></button>' : '') +
        '<button type="button" class="btn ghost" data-action="open-codex">' + CC.icon('book', 13) + ' <span>Codex</span></button>' +
        '<button type="button" class="btn ghost" data-action="open-new">' + CC.icon('refresh', 13) + ' <span>New Reign</span></button>' +
      '</div>' +
    '</header>';
  }

  function renderPlayersPanel() {
    const active = displayPlayer();
    const herald = currentHerald();
    const rows = state.players.map(function (pl, i) {
      const h = houseOf(i);
      let metrics = '' +
        '<span class="metric inf" title="Influence">' + CC.icon('influence', 11) + pl.influence + '</span>' +
        '<span class="metric gold" title="Gold">' + CC.icon('coin', 11) + pl.resources.gold + '</span>' +
        '<span class="metric" title="Banners on the board">' + CC.icon('shield', 11) + bannerTotal(i) + '</span>' +
        '<span class="metric" title="Controlled hexes">' + CC.icon('map', 11) + controlledCount(i) + '</span>' +
        '<span class="metric" title="Secret Charters held">' + CC.icon('scroll', 11) + pl.charters.length + '</span>';
      if (pl.pact != null) metrics += '<span class="metric pact" title="Trade Pact">' + CC.icon('link', 11) + 'Pact</span>';
      return '<div class="player-row' + (active === i ? ' active' : '') + '" title="' + esc(h.name + ' — ' + h.desc) + '">' +
        crestHtml(h) +
        '<div class="player-info">' +
          '<div class="player-name">' + esc(pl.name) + (herald === i ? ' <span class="crown-mini" title="First Herald">' + CC.icon('crown', 11) + '</span>' : '') + (pl.isHuman ? ' <span class="tag-you">YOU</span>' : ' <span class="tag-ai">AI</span>') + '</div>' +
          '<div class="player-house">' + esc(h.name + ' · ' + h.seat) + '</div>' +
        '</div>' +
        '<div class="player-side"><span class="prestige-badge">' + earnedVP(i) + '<small>Prestige</small></span></div>' +
        '<div class="player-metrics">' + metrics + '</div>' +
      '</div>';
    }).join('');
    return '<section class="panel players-panel">' +
      '<div class="panel-head"><div><div class="eyebrow">The Noble Houses</div><div class="panel-title">Balance of Power</div></div><span class="panel-sub">' + state.players.length + ' seats</span></div>' +
      '<div class="players-list">' + rows + '</div>' +
    '</section>';
  }

  function renderEventPanel() {
    const ev = CC.EVENTS_BY_ID[eventId()] || CC.EVENTS[0];
    const iconName = CC.TERRAIN_ICONS[ev.id] || 'scroll';
    let pairs = [];
    const seen = new Set();
    state.players.forEach(function (pl, i) {
      if (pl.pact != null && !seen.has(i) && !seen.has(pl.pact)) {
        seen.add(i); seen.add(pl.pact);
        pairs.push([i, pl.pact]);
      }
    });
    const pacts = pairs.length ? pairs.map(function (pair) {
      return '<div class="pact-line">' + CC.icon('link', 11) + ' ' + esc(pName(pair[0])) + ' ↔ ' + esc(pName(pair[1])) + '</div>';
    }).join('') : '<div class="pact-line none">No Trade Pacts currently sworn.</div>';
    return '<section class="panel event-panel">' +
      '<div class="panel-head"><div><div class="eyebrow">Royal Decree</div><div class="panel-title">' + esc(ev.title) + '</div></div><span class="tag-pill">' + esc(ev.tag) + '</span></div>' +
      '<div class="event-card">' +
        '<div class="event-icon">' + CC.icon(iconName, 19) + '</div>' +
        '<div class="event-copy"><p class="event-desc">' + esc(ev.desc) + '</p><div class="event-foot">' + esc(ev.foot) + '</div></div>' +
      '</div>' +
      '<div class="pact-list">' + pacts + '</div>' +
    '</section>';
  }

  function renderInspectorPanel() {
    const idx = ui.inspectIndex == null ? state.centerIndex : ui.inspectIndex;
    const h = state.hexes[idx];
    if (!h) return '';
    const t = CC.TERRAINS[h.terrain];
    const owner = controllerOf(h);
    let bannersText = 'None';
    if (totalBannersAt(idx) > 0) {
      bannersText = state.players.map(function (pl, p) { return h.banners[p] > 0 ? h.banners[p] + ' ' + esc(pl.name) : null; }).filter(Boolean).join(', ');
    }
    let buildingText = 'No structure';
    if (h.building) {
      const b = CC.BUILDINGS[h.building];
      buildingText = b.name + (h.buildingOwner != null && h.buildingOwner !== owner ? ' · built by ' + esc(pName(h.buildingOwner)) : '');
    }
    const ownerText = owner != null ? pName(owner) + ' controls this hex' : (h.building && h.buildingOwner != null ? pName(h.buildingOwner) + ' holds territory' : 'Unclaimed');
    return '<section class="panel inspector-panel">' +
      '<div class="panel-head"><div><div class="eyebrow">Realm Survey</div><div class="panel-title">' + esc(t.name) + '</div></div><span class="panel-sub">' + coordLabel(idx) + '</span></div>' +
      '<div class="inspector-top">' +
        '<div class="inspector-swatch" style="background:linear-gradient(145deg,' + t.color2 + ',' + t.color + ')">' + CC.icon(t.icon, 21) + '</div>' +
        '<div><div class="inspector-name">' + esc(t.name) + (h.home != null ? ' <span class="tag-pill">Home of ' + esc(pName(h.home)) + '</span>' : '') + '</div>' +
        '<div class="inspector-coords">' + ownerText + '</div></div>' +
      '</div>' +
      '<div class="inspector-grid">' +
        '<div class="inspector-row"><b>Yield</b><span>' + esc(t.yieldText) + '</span></div>' +
        '<div class="inspector-row"><b>Defence</b><span>' + esc(t.defenseText) + '</span></div>' +
        '<div class="inspector-row"><b>Building</b><span class="building-line">' + (h.building ? CC.icon(CC.BUILDINGS[h.building].icon, 13) : '') + esc(buildingText) + '</span></div>' +
        '<div class="inspector-row"><b>Banners</b><span>' + bannersText + '</span></div>' +
      '</div>' +
      '<div class="inspector-rule">' + esc(t.rule) + '</div>' +
    '</section>';
  }

  function hexPoly(cx, cy, r) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = (Math.PI / 180) * (60 * i - 30);
      pts.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1));
    }
    return pts.join(' ');
  }
  function starAt(cx, cy, outer, inner) {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + i * Math.PI / 5;
      const r = i % 2 === 0 ? outer : inner;
      pts.push((cx + r * Math.cos(a)).toFixed(1) + ',' + (cy + r * Math.sin(a)).toFixed(1));
    }
    return pts.join(' ');
  }

  function getHighlights() {
    const H = { targets: new Set(), dangers: new Set(), origins: new Set(), picked: new Set(), origin: null, active: false };
    if (!state || state.phase !== 'resolve' || !state.pending || state.skirmish) return H;
    const pend = state.pending, p = pend.player;
    if (pend.type === 'charter') {
      charterTargets(p).forEach(function (i) { H.targets.add(i); });
      H.active = H.targets.size > 0;
    } else if (pend.type === 'raise') {
      if (pend.buildType) {
        validBuildTargets(p, pend.buildType).forEach(function (i) { H.targets.add(i); });
        H.active = H.targets.size > 0;
      }
    } else if (pend.type === 'harvest') {
      controlledList(p).forEach(function (i) { H.targets.add(i); });
      pend.selected.forEach(function (i) { H.picked.add(i); });
      H.active = H.targets.size > 0;
    } else if (pend.type === 'muster') {
      if (pend.stage === 'recruit') {
        const quota = P(p).house === 'korr' ? 3 : 2;
        if (pend.recruited < quota && bannerSupply(p) > 0) {
          state.hexes.forEach(function (h, idx) { if (canRecruitAt(p, idx, pend.wasLockedOut)) H.targets.add(idx); });
        }
        H.active = H.targets.size > 0;
      } else if (pend.stage === 'move') {
        controlledList(p).forEach(function (i) {
          if (movableAt(p, i, pend.locked) > 0) H.origins.add(i);
        });
        if (pend.origin != null) {
          H.origin = pend.origin;
          const reach = movementDistances(p, pend.origin);
          reach.forEach(function (d, idx) {
            if (d === 0 || idx === pend.origin) return;
            H.targets.add(idx);
            if (enemyBannersAt(idx, p) > 0) H.dangers.add(idx);
          });
          H.active = H.targets.size > 0;
        } else {
          H.active = H.origins.size > 0;
        }
      }
    }
    return H;
  }

  function renderBoardSvg() {
    const H = getHighlights();
    const size = state.maxDist <= 3 ? 84 : 64;
    const n = state.players.length;
    let defs = '<defs>';
    ['citadel', 'plains', 'forest', 'highlands', 'coast', 'ruins'].forEach(function (t) {
      const tt = CC.TERRAINS[t];
      defs += '<linearGradient id="tg-' + t + '" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0%" stop-color="' + tt.color2 + '"/><stop offset="58%" stop-color="' + tt.color + '"/><stop offset="100%" stop-color="' + tt.color + '"/>' +
        '</linearGradient>';
    });
    defs += '</defs>';
    const tiles = [];
    state.hexes.forEach(function (h, idx) {
      const t = CC.TERRAINS[h.terrain];
      const x = size * Math.sqrt(3) * (h.q + h.r / 2);
      const y = size * 1.5 * h.r;
      const owner = controllerOf(h);
      const cls = ['hex', 'terrain-' + h.terrain];
      if (ui.inspectIndex === idx) cls.push('selected');
      if (H.origin === idx) cls.push('selected');
      if (H.targets.has(idx)) cls.push('target');
      if (H.dangers.has(idx)) cls.push('target-danger');
      if (H.origins.has(idx)) cls.push('origin-option');
      if (H.picked.has(idx)) cls.push('picked');
      if (H.active) {
        const keepVisible = H.targets.has(idx) || H.dangers.has(idx) || H.origins.has(idx) || H.picked.has(idx) || H.origin === idx;
        if (!keepVisible) cls.push('dimmed');
      }
      const total = totalBannersAt(idx);
      const aria = t.name + ' at ' + coordLabel(idx) + (owner != null ? ', controlled by ' + pName(owner) : ', ' + (controllerOf(h) === null ? 'unclaimed' : 'contested')) +
        (h.building ? ', ' + CC.BUILDINGS[h.building].name : '') + ', ' + total + ' banners';
      const title = t.name + ' ' + coordLabel(idx) + (h.home != null ? ' · Home of ' + pName(h.home) : '') +
        (h.building ? ' · ' + CC.BUILDINGS[h.building].name : '') + (owner != null ? ' · ' + pName(owner) : '') +
        '\n' + t.yieldText;
      let inner = '<title>' + esc(title) + '</title>' +
        '<polygon class="hex-base" points="' + hexPoly(x, y, size - 1.8) + '" fill="url(#tg-' + h.terrain + ')" stroke="' + t.stroke + '"/>' +
        '<polygon class="hex-ring" points="' + hexPoly(x, y, size - 5.2) + '"/>';
      if (owner != null) {
        inner += '<polygon class="control-outline" points="' + hexPoly(x, y, size - 9.5) + '" stroke="' + P(owner).color + '" stroke-width="' + (size * 0.055).toFixed(1) + '"/>';
      }
      if (h.home != null) {
        const hy = y - size * 0.60;
        inner += '<circle class="home-mark-bg" cx="' + x.toFixed(1) + '" cy="' + hy.toFixed(1) + '" r="' + (size * 0.105).toFixed(1) + '"/>' +
          '<polygon class="home-star" points="' + starAt(x, hy, size * 0.075, size * 0.033) + '"/>';
      }
      inner += '<g transform="translate(' + x.toFixed(1) + ',' + (y - size * 0.14).toFixed(1) + ')" color="rgba(255,249,236,.86)">' +
        CC.svgIcon(t.icon, 0, 0, size * 0.44, 'tile-glyph') + '</g>';
      inner += '<text class="tile-name" x="' + x.toFixed(1) + '" y="' + (y + size * 0.31).toFixed(1) + '" font-size="' + (state.maxDist >= 4 ? 12.5 : 14.5) + '">' + esc(t.short.toUpperCase()) + '</text>';
      if (h.building) {
        const b = CC.BUILDINGS[h.building];
        const bx = x - size * 0.27, by = y + size * 0.56, br = size * 0.175;
        inner += '<circle class="building-badge-bg" cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="' + br.toFixed(1) + '"/>' +
          '<g color="#ffe6ad">' + CC.svgIcon(b.icon, bx, by, size * 0.26, 'building-glyph') + '</g>';
      }
      if (owner != null) {
        const bx = x + size * 0.26, by = y + size * 0.55;
        const bw = size * 0.35, bh = size * 0.31;
        inner += '<g transform="translate(' + bx.toFixed(1) + ',' + by.toFixed(1) + ')">' +
          '<path class="banner-pill" d="M ' + (-bw / 2).toFixed(1) + ' ' + (-bh * 0.45).toFixed(1) + ' H ' + (bw / 2).toFixed(1) + ' V ' + (bh * 0.14).toFixed(1) + ' L 0 ' + (bh * 0.58).toFixed(1) + ' L ' + (-bw / 2).toFixed(1) + ' ' + (bh * 0.14).toFixed(1) + ' Z" fill="' + P(owner).color + '"/>' +
          '<text class="banner-count" x="0" y="' + (bh * 0.08).toFixed(1) + '" font-size="' + (state.maxDist >= 4 ? 12.5 : 14.5) + '">' + total + '</text>' +
        '</g>';
      }
      tiles.push('<g class="' + cls.join(' ') + '" data-action="hex-click" data-idx="' + idx + '" role="button" tabindex="0" aria-label="' + esc(aria) + '">' + inner + '</g>');
    });
    return '<svg id="realm-svg" viewBox="-520 -480 1040 960" role="group" aria-label="Hex realm of Charter and Crown">' + defs + tiles.join('') + '</svg>';
  }

  /* ============================================================
     Rendering — prompt, turn panel, hand and chronicle
     ============================================================ */
  function boardPrompt() {
    if (!state) return '';
    if (state.phase === 'gameover') return 'The final scroll is sealed.';
    if (state.phase === 'decree') {
      if (state.pick) {
        const p = state.pick.queue[state.pick.idx];
        if (p != null) return 'Secret decree — ' + pName(p) + ' is choosing a Royal Order.';
      }
      return 'Every house chooses one Royal Order in secret.';
    }
    if (state.phase === 'resolve') {
      if (state.skirmish) {
        const sk = state.skirmish;
        return 'Skirmish at ' + coordLabel(sk.target) + ' — ' + pName(sk.attacker) + ' attacks ' + pName(sk.defender) + '.';
      }
      if (state.pending) return pendingPrompt(state.pending);
      if (state.aiMuster) return 'Muster — ' + pName(state.aiMuster.p) + ' is marching Banners across the realm.';
      if (state.activeIndex < state.players.length) {
        const p = orderPlayerAt(state.activeIndex);
        const type = state.roundData.chosenOrders[state.activeIndex];
        if (type) return pName(p) + ' resolves ' + CC.ORDERS_BY_ID[type].name + '.';
      }
      return 'The Royal Orders are being resolved.';
    }
    if (state.phase === 'upkeep') {
      if (state.upkeepDraft) return pName(state.upkeepDraft.player) + ' tends to Upkeep, the Market and the Citadel.';
      if (state.upkeepIndex != null && state.upkeepIndex < state.players.length) return pName(state.upkeepIndex) + ' tends to Upkeep.';
      return 'Upkeep is closing; the season turns.';
    }
    return '';
  }

  function pendingPrompt(pend) {
    if (pend.type === 'charter') return 'Charter — choose a glowing empty hex for your Settlement.';
    if (pend.type === 'raise') {
      if (pend.buildType) return 'Raise — choose a glowing hex for your ' + CC.BUILDINGS[pend.buildType].name + '.';
      return 'Raise — choose a structure to build in the council panel.';
    }
    if (pend.type === 'harvest') return 'Harvest — select up to 3 controlled hexes (' + pend.selected.length + '/3).';
    if (pend.type === 'muster') {
      if (pend.stage === 'recruit') return 'Muster — recruit up to ' + ((P(pend.player).house === 'korr' ? 3 : 2) - pend.recruited) + ' more Banners on glowing hexes.';
      if (pend.stage === 'move' && pend.origin == null) return 'Muster — choose one of your Banner stacks (blue ring) to march.';
      if (pend.stage === 'move') return 'Muster — choose a destination within 2 steps from ' + coordLabel(pend.origin) + '.';
      return 'Muster — resolve the clash of banners.';
    }
    if (pend.type === 'trade') return 'Trade — the market and pact table are open.';
    if (pend.type === 'court') return 'Court — the sovereign’s judgement is at hand.';
    return '';
  }

  function orderFocusHtml(order) {
    const o = CC.ORDERS_BY_ID[order];
    if (!o) return '';
    return '<div class="order-focus">' +
      '<div class="of-icon">' + CC.icon(o.icon, 18) + '</div>' +
      '<div class="of-main"><div class="of-name">' + esc(o.name) + '</div><div class="of-meta">' + esc(o.tag) + ' · Royal Order</div>' +
      '<div class="of-bonus"><strong>Bonus:</strong> ' + esc(o.bonus) + '</div></div>' +
    '</div>';
  }

  function empowerChip(pend, label, disabled) {
    const can = P(pend.player).influence >= 1;
    const dis = disabled || (!pend.empowered && !can);
    return '<button type="button" class="toggle-chip' + (pend.empowered ? ' on' : '') + '" data-action="pending-empower"' + (dis ? ' disabled' : '') + ' title="' +
      (can ? 'Spend 1 Influence when this order resolves to add its Bonus.' : 'You need at least 1 Influence to empower this order.') + '">' +
      '<span class="inf">' + CC.icon('influence', 12) + ' 1</span> ' + (pend.empowered ? 'Empowered' : 'Empower') + ' · ' + esc(label) + '</button>';
  }
  function choiceChip(action, value, current, label, iconName, disabled) {
    return '<button type="button" class="choice-chip' + (current === value ? ' on' : '') + '" data-action="' + action + '" data-value="' + value + '"' + (disabled ? ' disabled' : '') + '>' +
      (iconName ? CC.icon(iconName, 12) : '') + ' ' + esc(label) + '</button>';
  }
  function yieldChips(obj) {
    let out = '';
    ['grain', 'wood', 'stone', 'gold'].forEach(function (r) {
      if (obj[r]) out += '<span class="yield-chip ' + r + '">' + CC.icon(RESOURCE_META[r].icon, 11) + ' +' + obj[r] + ' ' + esc(RESOURCE_META[r].short) + '</span>';
    });
    return out || '<span class="muted">Nothing selected yet</span>';
  }

  function renderTurnPanel() {
    const p = displayPlayer();
    if (p == null) {
      return '<section class="panel turn-panel"><div class="eyebrow">The Realm</div><div class="turn-status" style="margin-top:6px;"><p>The season turns. The next decree is being prepared…</p></div></section>';
    }
    const pl = P(p);
    const h = houseOf(p);
    const tag = state.phase === 'gameover' ? 'Chronicle' : (state.phase === 'decree' ? 'Decree' : state.phase === 'resolve' ? (state.skirmish ? 'Skirmish' : 'Orders') : 'Upkeep');
    let body = '';
    if (state.phase === 'gameover') {
      const wins = state.winnerIds || [];
      body = '<div class="action-box"><div class="action-title">' + (wins.length > 1 ? 'A shared crown' : 'The crown is claimed') + '</div>' +
        '<div class="action-desc"><strong>' + esc(wins.map(pName).join(' &amp; ').replace(/&amp;amp;/g, '&amp;')) + '</strong> ' + (wins.length > 1 ? 'share' : 'holds') + ' the realm after ' + ROMAN[(state.finalScores ? state.finalScores.roundsPlayed : state.round) - 1] + ' seasons.</div>' +
        '<div class="action-controls"><button type="button" class="btn gold wide" data-action="show-results">' + CC.icon('crown', 15) + ' Open the Final Chronicle</button></div></div>';
    } else if (state.phase === 'decree') {
      body = '<div class="action-box"><div class="action-title">Royal Orders are sealed</div>' +
        '<div class="action-desc">Every house chooses one Order from hand in secret. Court is never exhausted, so a decree is always possible. All Orders will be revealed together.</div>' +
        '<div class="hint-line">' + CC.icon('eye', 13) + '<span>' + (state.pick && state.pick.stage === 'pass' ? 'Pass the device when asked; each sovereign chooses privately.' : 'The other houses are choosing their decrees…') + '</span></div></div>';
    } else if (state.phase === 'resolve') {
      if (state.skirmish) {
        const sk = state.skirmish;
        body = '<div class="action-box"><div class="action-title">Steel at ' + coordLabel(sk.target) + '</div>' +
          '<div class="action-desc">' + esc(pName(sk.attacker)) + ' has marched ' + sk.count + ' Banner' + (sk.count === 1 ? '' : 's') + ' against ' + esc(pName(sk.defender)) + '. The clash is resolved in the council window.</div></div>';
      } else if (state.pending) {
        body = renderPendingPanel(p, state.pending);
      } else if (state.aiMuster) {
        body = '<div class="action-box"><div class="action-title">Muster &amp; march</div>' +
          '<div class="action-desc">' + esc(pName(state.aiMuster.p)) + ' is recruiting and moving Banners. Watch the blue-ringed stacks and the Chronicle.</div></div>';
      } else {
        const type = state.roundData.chosenOrders[state.activeIndex];
        body = '<div class="action-box"><div class="action-title">Consulting the council</div>' +
          '<div class="action-desc">' + esc(pl.name) + ' is resolving ' + (type ? esc(CC.ORDERS_BY_ID[type].name) : 'a Royal Order') + '…</div></div>';
      }
    } else if (state.phase === 'upkeep') {
      if (state.upkeepDraft) {
        body = '<div class="action-box"><div class="action-title">Your Upkeep awaits</div><div class="action-desc">Settle any decree obligations, exchange at the Market, and recall exhausted Orders in the council window.</div></div>';
      } else {
        body = '<div class="action-box"><div class="action-title">The realm takes stock</div><div class="action-desc">' + esc(pl.name) + ' is completing Upkeep. The Citadel pays its holder, and the Royal Market opens.</div></div>';
      }
    }
    return '<section class="panel turn-panel">' +
      '<div class="turn-head">' +
        crestHtml(h, 'lg') +
        '<div class="turn-head-text"><div class="turn-name">' + esc(pl.name) + '</div><div class="turn-house">' + esc(h.name + ' · ' + h.identity) + '</div></div>' +
        '<span class="turn-phase-tag">' + esc(tag) + '</span>' +
      '</div>' +
      '<div class="resource-bar">' +
        ['grain', 'wood', 'stone', 'gold'].map(function (r) {
          const cls = r === 'gold' ? 'goldcoin' : r;
          return '<div class="resource ' + cls + '"><span class="ri">' + CC.icon(RESOURCE_META[r].icon, 14) + '</span><span class="rv"><b>' + pl.resources[r] + '</b><small>' + RESOURCE_META[r].short + '</small></span></div>';
        }).join('') +
      '</div>' +
      '<div class="res-extra"><span class="inf">' + CC.icon('influence', 13) + ' <b>' + pl.influence + '</b> <small>Influence</small></span>' +
        '<span title="' + esc(h.desc) + '"><span class="tag-pill">' + esc(h.sigil === 'moon' ? h.identity : h.identity) + '</span></span></div>' +
      body +
    '</section>';
  }

  function renderPendingPanel(p, pend) {
    const pl = P(p);
    if (pend.type === 'charter') return renderCharterPanel(p, pend);
    if (pend.type === 'raise') return renderRaisePanel(p, pend);
    if (pend.type === 'harvest') return renderHarvestPanel(p, pend);
    if (pend.type === 'muster') return renderMusterPanel(p, pend);
    if (pend.type === 'trade') {
      return orderFocusHtml('trade') + '<div class="action-box"><div class="action-title">Trade is open</div><div class="action-desc">Haggle at the Royal Market and settle your Pact Seal in the council window.</div></div>';
    }
    if (pend.type === 'court') {
      return orderFocusHtml('court') + '<div class="action-box"><div class="action-title">Court is in session</div><div class="action-desc">Recall your Orders, receive the First Herald, and choose your Charter in the council window.</div></div>';
    }
    return '';
  }

  function renderCharterPanel(p, pend) {
    const targets = charterTargets(p);
    let html = orderFocusHtml('charter');
    html += '<div class="action-box">' +
      '<div class="action-title">Grant a Charter</div>' +
      '<div class="action-desc">Place a free <strong>Settlement</strong> on an empty glowing hex. It must border your territory or be a <strong>Coast / River</strong> hex.</div>' +
      '<div class="toggle-row">' + empowerChip(pend, 'gain 1 resource of the hex', false) + '</div>';
    if (pend.empowered) {
      html += '<div class="action-sub"><div class="sub-title">Bonus resource <small>Ruins may choose; other terrains are fixed</small></div><div class="choice-chips">' +
        choiceChip('pending-bonus', 'grain', pend.bonusChoice, 'Grain', 'wheat') +
        choiceChip('pending-bonus', 'wood', pend.bonusChoice, 'Wood', 'wood') +
        choiceChip('pending-bonus', 'stone', pend.bonusChoice, 'Stone', 'stone') +
        '</div></div>';
    }
    if (P(p).house === 'briar') html += '<div class="hint-line">' + CC.icon('leaf', 13) + '<span>House Briar: this Charter also brings 1 Wood — or 2 Wood on Timberland.</span></div>';
    if (!targets.length) {
      html += '<div class="hint-line">' + CC.icon('scroll', 13) + '<span>No lawful site remains for a new Settlement. You may forgo this Charter.</span></div>' +
        '<div class="action-controls"><button type="button" class="btn wide" data-action="pending-forfeit">Forgo Charter</button></div>';
    } else {
      html += '<div class="hint-line">' + CC.icon('eye', 13) + '<span>' + targets.length + ' lawful site' + (targets.length === 1 ? '' : 's') + ' glow gold on the realm. Ancient Ruins also grant their first-claim reward.</span></div>';
    }
    return html + '</div>';
  }

  function renderRaisePanel(p, pend) {
    const pl = P(p);
    const isSecond = pend.built > 0;
    const bonusState = { empowered: pend.empowered, bonusChoice: pend.bonusChoice, discountUsed: pend.bonusDiscountUsed };
    const options = [];
    CC.BUILDING_TYPES.forEach(function (type) {
      if (type === 'cathedral' && state.cathedralPool <= 0) return;
      const targets = validBuildTargets(p, type);
      if (!targets.length) return;
      const pv = raiseCost(p, type, isSecond, bonusState);
      const affordable = canPay(p, pv.cost);
      options.push({ type: type, targets: targets.length, cost: pv.cost, discount: pv.discount, affordable: affordable });
    });
    const anyAffordable = options.some(function (o) { return o.affordable; });
    let html = orderFocusHtml('raise');
    html += '<div class="action-box">' +
      '<div class="action-title">' + (isSecond ? 'Raise a second structure' : 'Raise a structure') + '</div>' +
      '<div class="action-desc">' + (pend.buildType ? 'Now choose one of the <strong>glowing hexes</strong> for your ' + esc(CC.BUILDINGS[pend.buildType].name) + '.' : 'Choose a structure below, then choose one of the glowing hexes.') + '</div>' +
      '<div class="toggle-row">' + empowerChip(pend, 'save 1 Wood or Stone', pend.bonusDiscountUsed) + '</div>';
    if (pend.empowered) {
      html += '<div class="action-sub"><div class="sub-title">Discount applies to <small>' + (pend.bonusDiscountUsed ? 'already used this Raise' : 'one matching build this turn') + '</small></div><div class="choice-chips">' +
        choiceChip('pending-bonus', 'wood', pend.bonusChoice, 'Save 1 Wood', 'wood', pend.bonusDiscountUsed) +
        choiceChip('pending-bonus', 'stone', pend.bonusChoice, 'Save 1 Stone', 'stone', pend.bonusDiscountUsed) +
        '</div></div>';
    }
    if (isSecond) html += '<div class="hint-line">' + CC.icon('coin', 13) + '<span>A second structure this turn costs <strong>+1 extra Gold</strong>, added to its cost below.</span></div>';
    if (!options.length) {
      html += '<div class="hint-line">' + CC.icon('hammer', 13) + '<span>No lawful structure can be raised: you need a controlled hex, a controlled Settlement, or a Keep beside the Cathedral site.</span></div>';
    } else {
      const notes = {
        keep: 'Upgrade a controlled Settlement', granary: 'Adjacent Plains yield +1 Grain', watchtower: '+2 Defence · stops Raiders',
        guildhall: '+2 Gold per Harvest · Market boon', cathedral: 'Beside a controlled Keep · +2 Influence · 5 Prestige',
        settlement: 'New foothold on a controlled hex'
      };
      html += '<div class="action-sub"><div class="sub-title">Choose a structure <small>' + (isSecond ? 'second build' : 'first build') + ' · pool ' + state.cathedralPool + ' left</small></div><div class="option-grid">';
      options.forEach(function (o) {
        const b = CC.BUILDINGS[o.type];
        html += '<button type="button" class="option-card' + (pend.buildType === o.type ? ' sel' : '') + '" data-action="raise-pick" data-value="' + o.type + '"' + (o.affordable ? '' : ' disabled') + ' title="' + esc(b.rule) + '">' +
          '<span class="oc-top"><span class="oc-icon">' + CC.icon(b.icon, 15) + '</span><span class="oc-name">' + esc(b.name) + '</span></span>' +
          costChips(o.cost) +
          '<span class="oc-note">' + (o.affordable ? (isSecond ? '+1 Gold second build · ' : '') + notes[o.type] : 'Cannot afford yet') + (o.discount ? ' · discount applied' : '') + '</span>' +
        '</button>';
      });
      html += '</div></div>';
    }
    const canFinish = pend.built > 0 || !anyAffordable;
    html += '<div class="action-controls">' +
      (pend.buildType ? '<button type="button" class="btn small" data-action="raise-cancel-type">Change structure</button>' : '') +
      '<button type="button" class="btn' + (canFinish ? ' gold' : '') + '" data-action="raise-finish"' + (canFinish ? '' : ' disabled') + '>' + (pend.built > 0 ? 'Finish Raise' : (anyAffordable ? 'Raise a structure first' : 'Forgo Raise')) + '</button>' +
    '</div></div>';
    return html;
  }

  function renderHarvestPanel(p, pend) {
    const ctrl = controlledList(p);
    const preview = harvestTotals(p, pend.selected, pend.ruinYield);
    const hasRuins = ctrl.some(function (i) { return state.hexes[i].terrain === 'ruins'; });
    let html = orderFocusHtml('harvest');
    html += '<div class="action-box">' +
      '<div class="action-title">Bring in the harvest</div>' +
      '<div class="action-desc">Choose up to <strong>3 controlled hexes</strong> on the map. Each Keep doubles that hex’s yield; each Guildhall adds Gold for free.</div>' +
      '<div class="yield-summary"><div class="yield-chips">' + yieldChips(preview.totals) + '</div>' +
        (pend.selected.length ? '<div class="yield-lines">' + pend.selected.map(function (idx) {
          const y = harvestSingle(p, idx, pend.ruinYield);
          const h = state.hexes[idx];
          return '<div class="yield-line"><span><b>' + esc(CC.TERRAINS[h.terrain].short) + ' ' + coordLabel(idx) + '</b> <em>' + (h.building ? CC.BUILDINGS[h.building].name : '') + '</em></span><span>' + esc(resourceSummary(y)) + '</span></div>';
        }).join('') + '</div>' : '') +
        (preview.gh.count ? '<div class="yield-line" style="margin-top:6px;"><span><b>Guildhall bounty</b> <em>' + preview.gh.count + ' controlled</em></span><span>+' + preview.gh.total + ' Gold</span></div>' : '') +
      '</div>' +
      '<div class="selection-row"><span class="panel-sub">Selected ' + pend.selected.length + ' of 3</span>' +
        (pend.selected.length ? '<button type="button" class="btn small ghost" data-action="harvest-clear">Clear</button>' : '') + '</div>';
    if (hasRuins) {
      html += '<div class="action-sub"><div class="sub-title">Ruins yield <small>each selected Ruins hex</small></div><div class="choice-chips">' +
        choiceChip('pending-ruin-choice', 'grain', pend.ruinYield, 'Grain', 'wheat') +
        choiceChip('pending-ruin-choice', 'wood', pend.ruinYield, 'Wood', 'wood') +
        choiceChip('pending-ruin-choice', 'stone', pend.ruinYield, 'Stone', 'stone') +
        '</div></div>';
    }
    html += '<div class="toggle-row">' + empowerChip(pend, 'gain 1 Grain or Wood', false) + '</div>';
    if (pend.empowered) {
      html += '<div class="choice-chips">' + choiceChip('pending-bonus', 'grain', pend.bonusChoice, '+1 Grain', 'wheat') + choiceChip('pending-bonus', 'wood', pend.bonusChoice, '+1 Wood', 'wood') + '</div>';
    }
    if (!ctrl.length) html += '<div class="hint-line">' + CC.icon('wheat', 13) + '<span>You control no hexes to harvest. You may forgo this order.</span></div>';
    html += '<div class="action-controls"><button type="button" class="btn gold wide" data-action="harvest-confirm">' + CC.icon('wheat', 14) + (pend.selected.length ? ' Collect Harvest' : 'Forgo Harvest') + '</button></div></div>';
    return html;
  }

  function renderMusterPanel(p, pend) {
    const pl = P(p);
    const quota = pl.house === 'korr' ? 3 : 2;
    const supply = bannerSupply(p);
    let html = orderFocusHtml('muster');
    html += '<div class="action-box">' +
      '<div class="step-line"><span class="sl ' + (pend.stage === 'recruit' ? 'on' : 'done') + '"><i>1</i> Recruit</span><span class="sep"></span><span class="sl ' + (pend.stage === 'recruit' ? '' : 'on') + '"><i>2</i> March</span></div>';
    if (pend.stage === 'recruit' || pend.stage === 'skirmish') {
      const remainingQuota = Math.max(0, quota - pend.recruited);
      const remainingSupply = Math.min(supply, remainingQuota);
      html += '<div class="action-title">Muster the banners</div>' +
        '<div class="action-desc">Place up to <strong>' + quota + ' Banners</strong> from your supply onto hexes you control. You have placed <strong>' + pend.recruited + '</strong>; supply holds <strong>' + supply + '</strong>.</div>' +
        '<div class="toggle-row">' + empowerChip(pend, '+1 strength in one Skirmish this round', pend.bonusCommitted) + '</div>' +
        '<div class="hint-line">' + CC.icon('shield', 13) + '<span>' + (remainingQuota > 0 && remainingSupply > 0
          ? 'Select a glowing hex to place a Banner (' + Math.min(remainingQuota, remainingSupply) + ' remaining). You may place fewer and begin marching.'
          : (remainingQuota === 0 ? 'Recruitment is complete. Begin the marches when ready.' : 'Your supply is empty. Begin the marches when ready.')) + '</span></div>' +
        '<div class="action-controls"><button type="button" class="btn gold wide" data-action="muster-begin-move">' + CC.icon('sword', 14) + ' Begin Marches →</button></div>';
    } else if (pend.stage === 'move') {
      const maxMove = pend.origin == null ? 0 : movableAt(p, pend.origin, pend.locked);
      const movableTotal = controlledList(p).reduce(function (sum, i) { return sum + movableAt(p, i, pend.locked); }, 0);
      html += '<div class="action-title">March your banners</div>' +
        '<div class="action-desc">Each Banner may move up to <strong>2 hexes</strong>. Entering a hex with enemy Banners stops the march and starts a <strong>Skirmish</strong>.</div>';
      if (pend.bonusCommitted) {
        html += '<div class="hint-line">' + CC.icon('shield', 13) + '<span>' + (state.roundData.musterBonus[p]
          ? 'Muster’s Skirmish bonus is armed for one fight this round.'
          : (pend.empowered ? 'Muster’s Skirmish bonus has been spent this round.' : 'Muster resolved without spending Influence.')) + '</span></div>';
      }
      if (pend.origin == null) {
        html += '<div class="hint-line">' + CC.icon('eye', 13) + '<span>' + (movableTotal > 0 ? 'Choose one of your <strong>blue-ringed stacks</strong> on the map. ' + movableTotal + ' Banner' + (movableTotal === 1 ? ' is' : 's are') + ' still able to march.' : 'Every Banner has already marched this turn. End Muster when ready.') + '</span></div>';
      } else {
        const h = state.hexes[pend.origin];
        html += '<div class="action-sub"><div class="sub-title">March from ' + esc(CC.TERRAINS[h.terrain].short) + ' ' + coordLabel(pend.origin) + ' <small>' + maxMove + ' movable</small></div>' +
          '<div class="selection-row"><span class="panel-sub">Banners in this march</span><span class="march-stepper"><button type="button" data-action="muster-count-minus"' + (pend.count <= 1 ? ' disabled' : '') + ' aria-label="One fewer Banner">−</button><span>' + pend.count + '</span><button type="button" data-action="muster-count-plus"' + (pend.count >= maxMove ? ' disabled' : '') + ' aria-label="One more Banner">+</button></span></div>' +
          '<div class="hint-line">' + CC.icon('arrow', 13) + '<span>Select a glowing destination within 2 steps. A red-ringed hex holds enemy Banners and will be attacked by all ' + pend.count + ' Banner' + (pend.count === 1 ? '' : 's') + ' in this march.</span></div>' +
          '<div class="action-controls"><button type="button" class="btn small" data-action="muster-deselect">Choose another stack</button></div></div>';
      }
      html += '<div class="action-controls"><button type="button" class="btn wide" data-action="muster-finish">End Muster</button></div>';
    } else {
      html += '<div class="action-title">Steel and gold decide</div><div class="action-desc">The Skirmish is being resolved in the council window.</div>';
    }
    return html + '</div>';
  }

  function handPlayer() {
    const p = displayPlayer();
    if (p != null) return p;
    if (state.phase === 'gameover') return state.winnerIds && state.winnerIds.length ? state.winnerIds[0] : 0;
    return state.herald;
  }
  function renderHandPanel() {
    const p = handPlayer();
    const pl = P(p);
    let played = null;
    if (state.roundData) {
      for (let pos = 0; pos < state.players.length; pos++) {
        if (orderPlayerAt(pos) === p) { played = state.roundData.chosenOrders[pos]; break; }
      }
    }
    const rows = ORDER_KEYS.map(function (k) {
      const o = CC.ORDERS_BY_ID[k];
      const avail = isOrderAvailable(p, k);
      const isPlayed = played === k && state.phase !== 'decree' && state.phase !== 'gameover' ? true : (played === k && state.phase === 'gameover');
      let status = k === 'court' ? 'Always ready' : (avail ? 'Ready' : 'Exhausted');
      if (isPlayed) status = 'Played';
      return '<button type="button" class="order-row' + (avail ? '' : ' exhausted') + (isPlayed ? ' played' : '') + '" data-action="open-codex" data-tab="orders" title="' + esc(o.name + ': ' + o.desc + ' Bonus: ' + o.bonus) + '">' +
        '<span class="oi">' + CC.icon(o.icon, 14) + '</span>' +
        '<span class="order-row-main"><span class="order-row-name">' + esc(o.name) + '</span><span class="order-row-tag">' + esc(o.bonus) + '</span></span>' +
        '<span class="order-status ' + (isPlayed ? 'played' : (k === 'court' ? 'court' : (avail ? 'ready' : ''))) + '">' + esc(status) + '</span>' +
      '</button>';
    }).join('');
    return '<section class="panel hand-panel">' +
      '<div class="panel-head"><div><div class="eyebrow">Royal Orders</div><div class="panel-title">' + esc(pl.name) + '’s Hand</div></div><span class="panel-sub">click to read</span></div>' +
      '<div class="hand-list">' + rows + '</div>' +
    '</section>';
  }

  function renderChroniclePanel() {
    const logs = state.log.slice(-12).reverse();
    return '<section class="panel chronicle-panel">' +
      '<div class="panel-head"><div><div class="eyebrow">The Chronicle</div><div class="panel-title">Of Deeds &amp; Decrees</div></div><span class="panel-sub">' + state.log.length + ' entries</span></div>' +
      (logs.length ? '<ul class="chronicle-list">' + logs.map(function (l) {
        return '<li class="log-row ' + esc(l.tone || '') + '"><span class="log-round">' + ROMAN[clamp((l.round || 1) - 1, 0, 5)] + '</span><span class="log-text">' + esc(l.text) + '</span></li>';
      }).join('') + '</ul>' : '<div class="log-empty">The chronicle is yet to be written.</div>') +
    '</section>';
  }

  /* ============================================================
     Modals — decrees, markets, court, upkeep, skirmish, results, codex
     ============================================================ */
  function modalShell(opts) {
    const cls = 'modal-card ' + (opts.cls || '');
    return '<div class="modal-layer" role="presentation">' +
      '<div class="' + cls.trim() + '" role="dialog" aria-modal="true" aria-label="' + esc(opts.label || opts.title || 'Dialog') + '">' +
        (opts.html || '') +
      '</div>' +
    '</div>';
  }
  function modalHead(iconName, eyebrow, title, sub, closable, closeAction) {
    return '<div class="modal-head">' +
      (iconName ? '<div class="modal-head-icon">' + CC.icon(iconName, 21) + '</div>' : '') +
      '<div class="modal-head-main"><div class="modal-eyebrow">' + esc(eyebrow) + '</div><div class="modal-title">' + esc(title) + '</div>' +
        (sub ? '<div class="modal-sub">' + esc(sub) + '</div>' : '') + '</div>' +
      (closable ? '<button type="button" class="modal-close" data-action="' + (closeAction || 'close-modal') + '" aria-label="Close">' + CC.icon('close', 16) + '</button>' : '') +
    '</div>';
  }

  function renderModal() {
    if (!state) return '';
    if (ui.codexOpen) return renderCodexModal();
    if (ui.confirmNew) return renderConfirmNewModal();
    if (state.phase === 'gameover' && !ui.hideResult) return renderResultsModal();
    if (state.skirmish) return renderSkirmishModal();
    if (state.phase === 'decree' && state.pick) return renderPickModal();
    if (state.phase === 'resolve' && state.pending) {
      if (state.pending.type === 'trade') return renderTradeModal(state.pending);
      if (state.pending.type === 'court') return renderCourtModal(state.pending);
    }
    if (state.phase === 'upkeep' && state.upkeepDraft) return renderUpkeepModal(state.upkeepDraft);
    return '';
  }

  /* ---------- Pick / pass ---------- */
  function renderPickModal() {
    const pick = state.pick;
    const p = pick.queue[pick.idx];
    const pl = P(p), h = houseOf(p);
    if (pick.stage === 'pass') {
      const html = '<div class="pass-screen">' +
        '<div class="pass-crest" style="--c:' + h.color + ';--cl:' + h.light + '">' + CC.icon(h.sigil, 33) + '</div>' +
        '<div class="modal-eyebrow">Secret Decree · ' + esc(h.name) + '</div>' +
        '<h3>Pass the device to ' + esc(pl.name) + '</h3>' +
        '<p>' + esc(pl.name) + ', take the helm. The other sovereigns should look away while you choose one Royal Order from your hand. It will be revealed with every other decree once all houses have chosen.</p>' +
        '<button type="button" class="btn gold" data-action="pick-ready">' + CC.icon('eye', 16) + ' I am ' + esc(pl.name) + ' — Show my hand</button>' +
        '<div class="pick-footer-note" style="margin-top:13px;">Seat ' + (p + 1) + ' of ' + state.players.length + ' · ' + (pick.idx + 1) + ' of ' + pick.queue.length + ' decrees sealed</div>' +
      '</div>';
      return modalShell({ cls: 'narrow', label: 'Pass the device', html: html });
    }
    const meta = '<div class="pick-meta">' +
      '<span class="m">' + CC.icon('crown', 12) + ' <b>' + esc(h.name) + '</b> · ' + esc(h.seat) + '</span>' +
      '<span class="m">' + CC.icon('influence', 12) + ' Influence <b>' + pl.influence + '</b></span>' +
      '<span class="m">' + CC.icon('coin', 12) + ' Gold <b>' + pl.resources.gold + '</b></span>' +
      '<span class="m">' + CC.icon('scroll', 12) + ' Charters <b>' + pl.charters.length + '</b></span>' +
      '<span class="m">' + CC.icon('shield', 12) + ' Banners <b>' + bannerTotal(p) + '</b></span>' +
      '<span class="m">' + CC.icon('map', 12) + ' Hexes <b>' + controlledCount(p) + '</b></span>' +
    '</div>';
    const cards = ORDER_KEYS.map(function (k) {
      const o = CC.ORDERS_BY_ID[k];
      const avail = isOrderAvailable(p, k);
      return '<button type="button" class="pick-card' + (pick.selected === k ? ' sel' : '') + (avail ? '' : ' exhausted') + '" data-action="pick-select" data-value="' + k + '"' + (avail ? '' : ' disabled') + '>' +
        '<div class="pick-card-top"><span class="pick-card-type">' + CC.icon('scroll', 12) + ' Royal Order</span><span class="pick-card-icon">' + CC.icon(o.icon, 18) + '</span></div>' +
        '<h4>' + esc(o.name) + '</h4>' +
        '<div class="pick-card-desc">' + esc(o.desc) + '</div>' +
        '<div class="pick-card-bonus"><span>Empower · cost 1 Influence</span>' + esc(o.bonus) + '</div>' +
        '<span class="pick-card-status">' + (avail ? (k === 'court' ? 'Court · never exhausted' : o.tag + ' · ready') : 'Exhausted — play Court or recall it') + '</span>' +
      '</button>';
    }).join('');
    const html = modalHead('scroll', 'Phase 1 · Secret Decree', 'Choose your Royal Order', pl.name + ' of ' + h.name + ' · Season ' + ROMAN[state.round - 1] + ' · ' + CC.EVENTS_BY_ID[eventId()].title, false) +
      meta +
      '<div class="pick-grid">' + cards + '</div>' +
      '<div class="pick-footer"><div class="pick-footer-note">The chosen Order stays hidden until every house has sealed its decree. Its <strong>Bonus</strong> can be empowered by spending 1 Influence when it resolves.</div>' +
      '<button type="button" class="btn gold" data-action="pick-confirm"' + (pick.selected ? '' : ' disabled') + '>' + CC.icon('crown', 16) + ' ' + (pick.selected ? 'Seal ' + CC.ORDERS_BY_ID[pick.selected].name : 'Select an Order') + '</button></div>';
    return modalShell({ cls: 'pick-modal', label: 'Choose your Royal Order', html: html });
  }

  /* ---------- Trade ---------- */
  function parsePactValue(str) {
    return str === 'none' || str == null ? null : Number(str);
  }
  function pactOptionHtml(action, p, value, selected, disabled) {
    const n = state.players.length;
    let optName, optSub, crestHtmlStr;
    if (value === null) {
      optName = 'Remain unbound';
      optSub = 'No Pact Seal exchanged on this play.';
      crestHtmlStr = '<span class="crest" style="--c:#69757e;--cl:#aab6bd">' + CC.icon('link', 14) + '</span>';
    } else {
      const other = value;
      const oh = houseOf(other);
      const current = P(p).pact;
      optName = (current === other ? 'Keep your Pact with ' : 'Swear a Pact with ') + pName(other);
      optSub = (current === other ? 'Your current partner · ' : '') + 'Table ' + (other === (p - 1 + n) % n ? 'left' : 'right') + ' neighbour · ' + oh.name;
      crestHtmlStr = crestHtml(oh);
    }
    const isOn = (selected === value) || (selected == null && value == null);
    return '<button type="button" class="pact-option' + (isOn ? ' on' : '') + '" data-action="' + action + '" data-value="' + (value == null ? 'none' : value) + '"' + (disabled ? ' disabled' : '') + ' title="' + esc(optSub) + '">' +
      crestHtmlStr + '<span class="pact-option-main"><span class="pact-option-name">' + esc(optName) + '</span><span class="pact-option-sub">' + esc(optSub) + '</span></span>' +
      '<span class="pact-option-check">' + (isOn ? CC.icon('check', 15) : '') + '</span></button>';
  }
  function renderPactOptions(action, p, selected, allowNone) {
    const n = state.players.length;
    const current = selected;
    const left = (p - 1 + n) % n, right = (p + 1) % n;
    const options = [];
    if (current != null) options.push(current);
    else if (allowNone) options.push(null);
    if (!options.includes(left)) options.push(left);
    if (!options.includes(right)) options.push(right);
    return '<div class="pact-options">' + options.map(function (v) { return pactOptionHtml(action, p, v, selected, false); }).join('') + '</div>';
  }

  function renderMarketSection(p, scope, used, max) {
    const pl = P(p);
    const rates = marketRates(p);
    const remaining = Math.max(0, max - used);
    const pips = [];
    for (let i = 0; i < max; i++) pips.push('<i class="' + (i < used ? 'used' : '') + '"></i>');
    const rows = ['grain', 'wood', 'stone'].map(function (r) {
      const colorVar = r === 'grain' ? 'var(--grain)' : r === 'wood' ? 'var(--wood)' : 'var(--stone)';
      const meta = RESOURCE_META[r];
      const buyCost = rates.buyCosts[r];
      const canSell = remaining > 0 && pl.resources[r] >= rates.sellNeed;
      const canBuy = remaining > 0 && pl.resources.gold >= buyCost;
      return '<div class="market-row">' +
        '<div class="market-res"><span class="ri" style="--res-color:' + colorVar + '">' + CC.icon(meta.icon, 16) + '</span><span><span class="market-res-name">' + esc(meta.name) + '</span><span class="market-res-stock">You hold ' + pl.resources[r] + '</span></span></div>' +
        '<div class="market-actions">' +
          '<button type="button" class="btn small" data-action="' + scope + '-sell" data-res="' + r + '"' + (canSell ? '' : ' disabled') + ' title="Receive 1 Gold for ' + rates.sellNeed + ' ' + meta.name + '">Sell ' + rates.sellNeed + ' → ' + CC.icon('coin', 11) + '1</button>' +
          '<button type="button" class="btn small" data-action="' + scope + '-buy" data-res="' + r + '"' + (canBuy ? '' : ' disabled') + ' title="Buy 1 ' + meta.name + ' for ' + buyCost + ' Gold">Buy · ' + buyCost + ' Gold</button>' +
        '</div></div>';
    }).join('');
    let notes = '';
    if (rates.fair) notes += ' <span class="tag-pill green">Royal Fair · 1-for-1</span>';
    if (rates.guildhall) notes += ' <span class="tag-pill">Guildhall · buy for 1 Gold</span>';
    if (rates.iron) notes += ' <span class="tag-pill red">Iron Shortage · Stone +1 Gold</span>';
    return '<div class="modal-section">' +
      '<div class="modal-section-title"><span>Royal Market</span><span class="exchange-pips">' + pips.join('') + ' <small>' + remaining + ' of ' + max + ' exchange' + (max === 1 ? '' : 's') + ' left</small></span></div>' +
      '<div class="market-rate-line"><span class="rate-pill">Sell <b>' + rates.sellNeed + '</b> matching → ' + CC.icon('coin', 11) + ' <b>1</b></span><span class="rate-pill">Buy 1 → <b>' + Math.min(rates.buyCosts.grain, rates.buyCosts.wood, rates.buyCosts.stone) + (rates.iron ? '+' : '') + '</b> Gold</span>' + notes + '</div>' +
      rows +
      '<div class="hint-line">' + CC.icon('scales', 13) + '<span>Each buy or sell uses one exchange. Gold itself can never be bought or sold.</span></div>' +
    '</div>';
  }

  function renderTradeModal(pend) {
    const p = pend.player, pl = P(p), h = houseOf(p);
    const rates = marketRates(p);
    const html = modalHead('scales', 'Phase 2 · Royal Order', 'Trade', pl.name + ' of ' + h.name + ' · Royal Market and Pact Seal', false) +
      '<div class="modal-order-banner"><div class="of-icon">' + CC.icon('scales', 17) + '</div><div><div class="of-name">Trade</div><div class="of-bonus"><strong>Empower:</strong> ' + esc(CC.ORDERS_BY_ID.trade.bonus) + ' · <strong>Pact:</strong> whenever either partner plays Trade, both gain +1 Gold.</div></div></div>' +
      '<div class="trade-grid">' +
        renderMarketSection(p, 'trade', pend.exchangeUsed, 2) +
        '<div class="modal-section">' +
          '<div class="modal-section-title"><span>Pact Seal</span><span class="pool-chip">' + CC.icon('link', 12) + ' one pact at a time</span></div>' +
          '<div class="action-desc" style="margin-bottom:8px;">' + (pl.pact != null
            ? 'Your current Pact with <strong>' + esc(pName(pl.pact)) + '</strong> pays both partners <strong>+1 Gold</strong> when you play Trade. Swearing to the other neighbour ends it and triggers the new Pact instead.'
            : 'You hold no Pact. Swear one with a table neighbour now: both partners gain <strong>+1 Gold</strong> immediately, and again whenever either plays Trade.') + '</div>' +
          renderPactOptions('trade-pact', p, pend.pactChoice, true) +
          '<div class="hint-line" style="margin-top:9px;">' + CC.icon('crown', 13) + '<span>' + (h.id === 'vance' ? 'House Vance: every Pact payout gives you +1 extra Gold.' : 'A new exchange ends any old Pact held by either partner.') + '</span></div>' +
        '</div>' +
      '</div>' +
      '<div class="toggle-row">' + empowerChip(pend, 'gain +1 Gold', false) + '</div>' +
      '<div class="modal-actions"><span class="left pick-footer-note">Unused exchanges are lost when Trade ends.</span><button type="button" class="btn gold" data-action="trade-confirm">' + CC.icon('scales', 15) + ' Seal Trade</button></div>';
    return modalShell({ cls: 'wide', label: 'Trade', html: html });
  }

  /* ---------- Court ---------- */
  function renderCourtModal(pend) {
    const p = pend.player, pl = P(p), h = houseOf(p);
    const isSolisChoice = pl.house === 'solis' && !pl.solisVpUsed;
    const keepCount = pend.solisMode === 'vp' ? 0 : Math.min(pend.keepCount, pend.drawn.length);
    const bullets = '<div class="court-bullets">' +
      '<div class="cb">' + CC.icon('refresh', 14) + '<span><strong>Recall every exhausted Order.</strong> Court itself is never exhausted.</span></div>' +
      '<div class="cb">' + CC.icon('influence', 14) + '<span><strong>Gain 2 Influence.</strong>' + (pend.empowered ? ' Empowered: spend 1 Influence for +1 Influence (net +2).' : '') + '</span></div>' +
      '<div class="cb">' + CC.icon('crown', 14) + '<span><strong>Claim the First Herald</strong> for next season. The last Court to resolve takes the crown.</span></div>' +
      '<div class="cb">' + CC.icon('scroll', 14) + '<span>' + (pend.solisMode === 'vp' ? '<strong>House Solis:</strong> take <strong>+2 Prestige</strong> instead of drawing Charters.' : '<strong>Draw ' + (isSolisChoice ? '3' : '2') + ' Secret Charters and keep ' + (isSolisChoice ? '2' : '1') + '.</strong> The others are discarded.') + '</span></div>' +
    '</div>';
    let drawHtml = '';
    if (isSolisChoice) {
      drawHtml += '<div class="solis-choice">' +
        '<button type="button" class="toggle-chip' + (pend.solisMode === 'draw' ? ' on' : '') + '" data-action="court-solis-mode" data-value="draw">' + CC.icon('scroll', 13) + ' Draw 3 · keep 2</button>' +
        '<button type="button" class="toggle-chip' + (pend.solisMode === 'vp' ? ' on' : '') + '" data-action="court-solis-mode" data-value="vp">' + CC.icon('crown', 13) + ' Take +2 Prestige (once per game)</button>' +
      '</div>';
    }
    if (pend.solisMode === 'vp') {
      drawHtml += '<div class="yield-summary"><div class="yield-chips"><span class="yield-chip gold">' + CC.icon('crown', 12) + ' +2 Prestige</span></div><div class="hint-line" style="margin-top:8px;">' + CC.icon('scroll', 13) + '<span>House Solis will mark this boon as spent. No Charters are drawn by this Court.</span></div></div>';
    } else {
      const chosen = pend.keepUids || [];
      drawHtml += '<div class="court-draw-head"><span>Choose <strong>' + keepCount + '</strong> to keep' + (keepCount === 1 ? '' : '') + '</span><span>' + chosen.length + ' / ' + keepCount + ' selected</span></div>';
      drawHtml += '<div class="charter-choice-grid' + (pend.drawn.length >= 3 ? ' three' : '') + '">' + (pend.drawn.length ? pend.drawn.map(function (c) {
        const ch = CC.CHARTERS_BY_ID[c.cid];
        const on = chosen.includes(c.uid);
        return '<button type="button" class="charter-choice' + (on ? ' on' : '') + '" data-action="court-card" data-uid="' + c.uid + '">' +
          '<span class="cc-check">' + CC.icon('check', 12) + '</span>' +
          '<span><span class="charter-choice-type">' + esc(ch.tag) + ' · Secret Charter</span><span class="charter-choice-title">' + esc(ch.title) + '</span><span class="charter-choice-desc">' + esc(ch.desc) + '</span></span>' +
        '</button>';
      }).join('') : '<div class="log-empty">The Charter deck is empty.</div>') + '</div>';
    }
    const html = modalHead('crown', 'Phase 2 · Royal Order', 'Hold Court', pl.name + ' of ' + h.name + ' · ' + exhaustedOrders(p).length + ' exhausted Order' + (exhaustedOrders(p).length === 1 ? '' : 's') + ' to recall', false) +
      '<div class="modal-order-banner"><div class="of-icon">' + CC.icon('crown', 17) + '</div><div><div class="of-name">Court</div><div class="of-bonus"><strong>Empower:</strong> ' + esc(CC.ORDERS_BY_ID.court.bonus) + ' · <strong>Herald:</strong> you lead Phase 2 next season.</div></div></div>' +
      '<div class="court-grid">' +
        '<div class="modal-section">' +
          '<div class="modal-section-title"><span>The Sovereign’s Judgement</span></div>' + bullets +
          '<div class="court-pact-mini"><div class="sub-title">Exchange Pact Seals <small>optional · no payout now</small></div>' + renderPactOptions('court-pact', p, pend.pactChoice, true) + '</div>' +
        '</div>' +
        '<div class="modal-section">' +
          '<div class="modal-section-title"><span>Secret Charters</span><span class="pool-chip">' + CC.icon('scroll', 12) + ' ' + pl.charters.length + ' already held</span></div>' + drawHtml +
        '</div>' +
      '</div>' +
      '<div class="toggle-row">' + empowerChip(pend, 'gain +1 Influence (spend 1)', false) + '</div>' +
      '<div class="modal-actions"><span class="left pick-footer-note">' + (pend.solisMode === 'vp' ? 'House Solis’s +2 Prestige will replace this Court’s draw.' : 'The unchosen Charter' + (keepCount > 1 ? 's are' : ' is') + ' discarded.') + '</span><button type="button" class="btn gold" data-action="court-confirm"' + (pend.solisMode === 'vp' || (pend.keepUids || []).length === keepCount ? '' : ' disabled') + '>' + CC.icon('crown', 15) + ' Hold Court</button></div>';
    return modalShell({ cls: 'wide', label: 'Hold Court', html: html });
  }

  /* ---------- Upkeep ---------- */
  function renderUpkeepModal(draft) {
    const p = draft.player, pl = P(p), h = houseOf(p);
    const ev = CC.EVENTS_BY_ID[eventId()];
    const rates = marketRates(p);
    const pendingObligations = draft.raiderPending || draft.taxPending;
    let obligations = '';
    if (eventIs('raiders')) {
      if (draft.raiderPending) {
        obligations += '<div class="obligation"><div class="obligation-title">' + CC.icon('sword', 13) + ' Border Raiders</div>' +
          '<div class="obligation-desc">You control no Watchtower and no Keep. Lose <strong>1 resource of your choice</strong> (or 1 Gold).</div>' +
          '<div class="choice-chips">' +
            ['grain', 'wood', 'stone', 'gold'].map(function (r) {
              return '<button type="button" class="choice-chip" data-action="upkeep-raider" data-value="' + r + '"' + (pl.resources[r] > 0 ? '' : ' disabled') + '>' + CC.icon(RESOURCE_META[r].icon, 12) + ' ' + RESOURCE_META[r].name + ' (' + pl.resources[r] + ')</button>';
            }).join('') +
          '</div></div>';
      } else {
        obligations += '<div class="upkeep-done-note">' + CC.icon('shield', 13) + '<span>' + (draft.raiderImmune ? 'Border Raiders: your Keep or Watchtower shields your realm.' : 'Border Raiders: your tribute has been recorded.') + '</span></div>';
      }
    }
    if (eventIs('tax')) {
      const basicTotal = pl.resources.grain + pl.resources.wood + pl.resources.stone;
      if (draft.taxPending) {
        obligations += '<div class="obligation gold"><div class="obligation-title">' + CC.icon('coin', 13) + ' Tax Collector</div>' +
          '<div class="obligation-desc">You hold <strong>' + basicTotal + '</strong> Grain, Wood and Stone — more than 8. Pay <strong>1 Gold</strong>, or discard <strong>2 resources</strong> of your choice.</div>' +
          '<div class="choice-chips">' +
            '<button type="button" class="choice-chip" data-action="upkeep-tax-pay"' + (pl.resources.gold >= 1 ? '' : ' disabled') + '>' + CC.icon('coin', 12) + ' Pay 1 Gold</button>' +
            ['grain', 'wood', 'stone'].map(function (r) {
              const picked = draft.taxDiscard.filter(function (x) { return x === r; }).length;
              return '<button type="button" class="choice-chip' + (picked ? ' on' : '') + '" data-action="upkeep-tax-discard-pick" data-value="' + r + '"' + ((pl.resources[r] - picked) > 0 ? '' : ' disabled') + '>' + CC.icon(RESOURCE_META[r].icon, 12) + ' ' + RESOURCE_META[r].name + ' (' + (pl.resources[r] - picked) + ')</button>';
            }).join('') +
          '</div>' +
          '<div class="selection-row"><span class="panel-sub">' + (draft.taxDiscard.length ? 'Discard selected: ' + draft.taxDiscard.map(function (r) { return RESOURCE_META[r].short; }).join(' + ') : 'Choose two to discard, or pay 1 Gold.') + '</span>' + (draft.taxDiscard.length ? '<button type="button" class="btn small ghost" data-action="upkeep-tax-clear">Clear</button>' : '') + '</div>' +
        '</div>';
      } else {
        obligations += '<div class="upkeep-done-note">' + CC.icon('coin', 13) + '<span>' + (draft.taxExempt ? 'Tax Collector: your ' + basicTotal + ' basic resources are below the 8-resource threshold.' : 'Tax Collector: your dues are settled.') + '</span></div>';
      }
    }
    let main = '';
    if (pendingObligations) {
      main = '<div class="hint-line" style="margin-top:12px;">' + CC.icon('clock', 13) + '<span>Settle the Royal Decree’s obligations above before trading or recalling Orders.</span></div>';
    } else {
      const recallRows = exhaustedOrders(p).length ? exhaustedOrders(p).map(function (k) {
        const o = CC.ORDERS_BY_ID[k];
        return '<div class="recall-row"><span class="oi">' + CC.icon(o.icon, 13) + '</span><div class="recall-row-name"><strong>' + esc(o.name) + '</strong><span class="order-row-tag">' + esc(o.bonus) + '</span></div>' +
          '<button type="button" class="btn small" data-action="upkeep-recall" data-value="' + k + '"' + (pl.resources.gold >= 2 ? '' : ' disabled') + '>Recall · ' + CC.icon('coin', 11) + '2</button></div>';
      }).join('') : '<div class="recall-empty">Every Order is already ready. Court is never exhausted.</div>';
      main = '<div class="upkeep-grid" style="margin-top:12px;">' +
        renderMarketSection(p, 'upkeep', draft.exchangeUsed, draft.maxExchanges) +
        '<div class="modal-section">' +
          '<div class="modal-section-title"><span>Recall Exhausted Orders</span><span class="pool-chip">' + CC.icon('coin', 12) + ' 2 Gold each · repeatable</span></div>' +
          '<div class="action-desc" style="margin-bottom:7px;">Buy a spent Royal Order back into your hand for next season. This does not use a market exchange.</div>' +
          recallRows +
          '<div class="hint-line" style="margin-top:8px;">' + CC.icon('coin', 13) + '<span>Your Upkeep allowance: <strong>' + draft.maxExchanges + ' market exchange' + (draft.maxExchanges === 1 ? '' : 's') + '</strong>' + (rates.guildhall ? ' (Guildhall allows 2, and buys cost 1 Gold).' : '. A Guildhall / Port allows 2 and cheaper purchases.') + '</span></div>' +
        '</div>' +
      '</div>';
    }
    const html = modalHead('coin', 'Phase 3 · Upkeep', 'Upkeep & Market', pl.name + ' of ' + h.name + ' · Season ' + ROMAN[state.round - 1] + ' · ' + ev.title, false) +
      (obligations || '') + main +
      '<div class="modal-actions">' +
        '<span class="left pick-footer-note">' + CC.icon('coin', 12) + ' ' + pl.resources.gold + ' Gold held · ' + CC.icon('influence', 12) + ' ' + pl.influence + ' Influence</span>' +
        '<button type="button" class="btn gold" data-action="upkeep-end"' + (pendingObligations ? ' disabled' : '') + '>End Upkeep ' + CC.icon('arrow', 14) + '</button>' +
      '</div>';
    return modalShell({ cls: 'wide', label: 'Upkeep and Market', html: html });
  }

  /* ---------- Skirmish modal ---------- */
  function battleTeamHtml(role, p, sk, det, showGold) {
    const h = houseOf(p);
    const attacker = role === 'attacker';
    let rows = '';
    if (attacker) {
      rows += '<div class="battle-stat"><span>Banners moved</span><b>+' + sk.count + '</b></div>';
      if (det.aBonus) rows += '<div class="battle-stat"><span>Muster bonus</span><b>+1</b></div>';
    } else {
      rows += '<div class="battle-stat"><span>Banners on hex</span><b>+' + det.defBanners + '</b></div>';
      if (det.buildingDef) rows += '<div class="battle-stat"><span>Building defence</span><b>+' + det.buildingDef + '</b></div>';
      if (det.terrainDef) rows += '<div class="battle-stat"><span>Terrain defence</span><b>+' + det.terrainDef + '</b></div>';
      if (det.dBonus) rows += '<div class="battle-stat"><span>Muster bonus</span><b>+1</b></div>';
    }
    if (showGold) rows += '<div class="battle-stat"><span>Gold committed</span><b>+' + (attacker ? det.aGold : det.dGold) + '</b></div>';
    else rows += '<div class="battle-stat"><span>Gold commitment</span><b>sealed</b></div>';
    const total = attacker ? det.aTotal : det.dTotal;
    return '<div class="battle-team ' + role + '">' +
      '<div class="battle-team-head">' + crestHtml(h) + '<div><div class="battle-team-name">' + esc(pName(p)) + '</div><div class="battle-team-role">' + (attacker ? 'Attacker' : 'Defender') + ' · ' + esc(h.name) + '</div></div></div>' +
      rows +
      '<div class="battle-stat total"><span>' + (showGold ? 'Battle strength' : 'Strength before Gold') + '</span><b>' + total + '</b></div>' +
    '</div>';
  }
  function skirmishTeamsHtml(sk, det, showGold) {
    return '<div class="battle-teams">' + battleTeamHtml('attacker', sk.attacker, sk, det, showGold) +
      '<div class="battle-vs">VS</div>' +
      battleTeamHtml('defender', sk.defender, sk, det, showGold) + '</div>';
  }
  function commitButtonsHtml(action, max, goldHeld) {
    let html = '<div class="commit-grid">';
    for (let g = 0; g <= 2; g++) {
      html += '<button type="button" class="commit-btn" data-action="' + action + '" data-value="' + g + '"' + (g <= max ? '' : ' disabled') + '>' +
        '<b>' + g + '</b><span>Gold</span><small>' + (g === 0 ? 'hold your coin' : (g <= goldHeld ? 'from your treasury' : 'not enough Gold')) + '</small></button>';
    }
    return html + '</div>';
  }
  function skirmishRetreatLine(idx) {
    const h = state.hexes[idx];
    return CC.TERRAINS[h.terrain].short + ' ' + coordLabel(idx);
  }

  function renderSkirmishModal() {
    const sk = state.skirmish;
    if (!sk) return '';
    const hT = state.hexes[sk.target];
    const t = CC.TERRAINS[hT.terrain];
    const attHouse = houseOf(sk.attacker), defHouse = houseOf(sk.defender);
    const coord = coordLabel(sk.target);
    if (sk.stage === 'defenderPass') {
      const html = '<div class="pass-screen">' +
        '<div class="pass-crest" style="--c:' + defHouse.color + ';--cl:' + defHouse.light + '">' + CC.icon('swords', 31) + '</div>' +
        '<div class="modal-eyebrow">Skirmish at ' + esc(t.short) + ' ' + esc(coord) + '</div>' +
        '<h3>Pass the device to ' + esc(pName(sk.defender)) + '</h3>' +
        '<p>' + esc(pName(sk.defender)) + ', your border is under attack. Take the helm and choose your secret Gold commitment. Your attacker’s sealed coins stay hidden until both sides have chosen.</p>' +
        '<button type="button" class="btn gold" data-action="skirmish-defender-ready">' + CC.icon('shield', 16) + ' I am ' + esc(pName(sk.defender)) + ' — Defend</button>' +
      '</div>';
      return modalShell({ cls: 'narrow skirmish-card', label: 'Pass to the defender', html: html });
    }
    if (sk.stage === 'attackerCommit' || sk.stage === 'defenderCommit') {
      const isAtt = sk.stage === 'attackerCommit';
      const actor = isAtt ? sk.attacker : sk.defender;
      const max = Math.min(2, P(actor).resources.gold);
      const det = skirmishDetails(sk, { attackerGold: 0, defenderGold: 0 });
      const title = isAtt ? 'Commit Gold to the Attack' : 'Commit Gold to the Defence';
      const sub = isAtt
        ? 'Your ' + sk.count + ' Banner' + (sk.count === 1 ? '' : 's') + ' march into ' + t.name + ' ' + coord + ', held by ' + pName(sk.defender) + '. Choose 0–2 Gold to commit — it is spent whichever side wins.'
        : pName(sk.attacker) + ' has marched ' + sk.count + ' Banner' + (sk.count === 1 ? '' : 's') + ' into your ' + t.name + ' hex at ' + coord + '. Their Gold is sealed. Choose 0–2 Gold to commit — it is spent whether you hold or fall.';
      const html = modalHead('swords', 'Skirmish · Secret Commitment', title, sub, false) +
        skirmishTeamsHtml(sk, det, false) +
        '<div class="commit-box"><div class="commit-title">' + (isAtt ? 'How many coins will you stake?' : 'How many coins will you stake in defence?') + '</div>' +
          '<div class="commit-desc">' + (isAtt
            ? 'Attacker strength = Banners moved' + (det.aBonus ? ' + Muster bonus' : '') + ' + Gold committed. You need to beat the defender unless Korr’s three-banner rule gives you a won tie.'
            : 'Defender strength = Banners on the hex + building and terrain defence' + (det.dBonus ? ' + Muster bonus' : '') + ' + Gold committed. You win ties unless House Korr attacked a non-Citadel hex with 3+ Banners.') + '</div>' +
          commitButtonsHtml(isAtt ? 'skirmish-attacker' : 'skirmish-defender', max, P(actor).resources.gold) +
          '<div class="commit-note">' + CC.icon('coin', 12) + ' You hold ' + P(actor).resources.gold + ' Gold · ' + CC.icon('influence', 12) + ' Committed Gold is always spent to the supply. Both choices are revealed together.</div>' +
        '</div>';
      return modalShell({ cls: 'skirmish-card', label: title, html: html });
    }
    if (sk.stage === 'retreat') {
      const cands = sk.retreatCandidates || [];
      const html = modalHead('flag', 'Skirmish · Retreat', 'Choose where to retreat', pName(sk.defender) + '’s defence has broken at ' + t.name + ' ' + coord + '. Move all ' + sk.retreatRemaining + ' remaining Banner' + (sk.retreatRemaining === 1 ? '' : 's') + ' to one adjacent hex you still control.', false) +
        '<div class="retreat-grid">' +
          cands.map(function (idx) {
            const h = state.hexes[idx];
            const terr = CC.TERRAINS[h.terrain];
            const b = h.building ? CC.BUILDINGS[h.building].name : 'No building';
            return '<button type="button" class="retreat-btn" data-action="skirmish-retreat" data-value="' + idx + '">' +
              '<span class="rb-icon" style="color:' + terr.color2 + '">' + CC.icon(terr.icon, 18) + '</span>' +
              '<span><b>' + esc(terr.name) + ' ' + coordLabel(idx) + '</b><small>' + esc(pName(sk.defender)) + ' Banners: ' + h.banners[sk.defender] + ' · ' + esc(b) + '</small></span>' +
            '</button>';
          }).join('') +
        '</div>' +
        '<div class="hint-line" style="margin-top:10px;">' + CC.icon('shield', 13) + '<span>All remaining Banners retreat together to the chosen hex. If no retreat existed, they would be lost to the supply.</span></div>';
      return modalShell({ cls: 'skirmish-card', label: 'Choose retreat', html: html });
    }
    if (sk.stage === 'result' && sk.result) {
      const r = sk.result;
      const det = r.det;
      const winner = r.attackerWins ? sk.attacker : sk.defender;
      const loser = r.attackerWins ? sk.defender : sk.attacker;
      let narrative = '';
      if (r.attackerWins) {
        narrative = pName(sk.attacker) + ' breaks the defence and takes ' + t.name + ' ' + coord + '. ' + pName(sk.defender) + ' loses 1 Banner';
        if (r.retreatCount > 0) {
          if (r.retreatTo === 'supply') narrative += '; with no adjacent controlled hex left, the other ' + r.retreatCount + ' scatter to the supply.';
          else narrative += ' and retreats ' + r.retreatCount + ' more to ' + skirmishRetreatLine(r.retreatTo) + '.';
        } else narrative += ' — the last defender falls.';
        if (r.bannersMoved > 1) narrative += ' ' + (r.bannersMoved - 1) + ' other attacking Banner' + (r.bannersMoved - 1 === 1 ? '' : 's') + ' return' + (r.bannersMoved - 1 === 1 ? 's' : '') + ' to ' + coordLabel(sk.origin) + '.';
        narrative += ' ' + pName(sk.attacker) + ' now controls the hex with one Banner.';
      } else {
        narrative = pName(sk.defender) + ' holds ' + t.name + ' ' + coord + '. ' + pName(sk.attacker) + ' loses 1 Banner; ' +
          (r.bannersMoved > 1 ? 'the other ' + (r.bannersMoved - 1) + ' return to ' + coordLabel(sk.origin) + '.' : 'the assault is spent.');
      }
      if (det.aTotal === det.dTotal) narrative += r.attackerWins ? ' House Korr’s three-banner host wins the tied skirmish.' : ' The defender takes the tie.';
      const html = '<div class="battle-result">' +
        '<div class="battle-result-banner">' + CC.icon(r.attackerWins ? 'swords' : 'shield', 14) + ' ' + (r.attackerWins ? 'Attacker prevails' : 'Defender holds') + '</div>' +
        '<h3>' + esc(pName(winner)) + (r.attackerWins ? ' takes the hex' : ' keeps the hex') + '</h3>' +
        '<p>' + esc(narrative) + '</p>' +
        '<div class="result-scores">' +
          '<div class="result-score' + (r.attackerWins ? ' win' : '') + '"><small>' + esc(pName(sk.attacker)) + ' · Attack</small><b>' + r.aTotal + '</b></div>' +
          '<div class="result-score' + (!r.attackerWins ? ' win' : '') + '"><small>' + esc(pName(sk.defender)) + ' · Defence</small><b>' + r.dTotal + '</b></div>' +
        '</div>' +
      '</div>' +
      skirmishTeamsHtml(sk, det, true) +
      '<div class="hint-line">' + CC.icon('crown', 13) + '<span>Committed Gold: ' + esc(pName(sk.attacker)) + ' spent ' + r.attackerGold + ' · ' + esc(pName(sk.defender)) + ' spent ' + r.defenderGold + '. Buildings are never destroyed; whoever controls the hex now uses them.</span></div>' +
      '<div class="modal-actions"><button type="button" class="btn gold" data-action="skirmish-continue">' + CC.icon('arrow', 15) + ' Continue the Muster</button></div>';
      return modalShell({ cls: 'skirmish-card', label: 'Skirmish result', html: html });
    }
    return '';
  }

  /* ---------- Final results ---------- */
  function renderResultsModal() {
    const fs = state.finalScores;
    if (!fs) return '';
    const rows = fs.rows;
    const winNames = fs.winners.map(function (p) { return '<span>' + esc(pName(p)) + '</span>'; });
    const title = fs.winners.length > 1
      ? winNames.slice(0, -1).join(', ') + ' &amp; ' + winNames[winNames.length - 1] + ' share the crown'
      : winNames[0] + ' takes the crown';
    const tableRows = rows.map(function (r) {
      const pl = P(r.p), h = houseOf(r.p);
      const isWinner = fs.winners.includes(r.p);
      const buildTitle = CC.BUILDING_TYPES.filter(function (t) { return r.buildings[t]; }).map(function (t) { return CC.BUILDINGS[t].name + ' ×' + r.buildings[t]; }).join(', ') || 'No controlled buildings';
      const majorityTitle = TERRAIN_KEYS.map(function (t) { return CC.TERRAINS[t].short + ': ' + r.majorityCount[t].count + (r.majorityCount[t].vp ? ' (' + (r.majorityCount[t].place === 1 ? '1st' : '2nd') + ', +' + r.majorityCount[t].vp + ')' : ''); }).join(' · ');
      const immediateTitle = 'Citadel +' + r.citadelVP + ' · Pilgrimage +' + r.pilgrimageVP + ' · Solis +' + r.solisVP;
      const charterTitle = r.charters.map(function (c) { return c.title + ' +' + c.score; }).join(' · ') || 'No Secret Charters';
      return '<tr class="' + (isWinner ? 'winner' : '') + '">' +
        '<td class="rank">' + (isWinner ? CC.icon('crown', 16) : r.place) + '</td>' +
        '<td class="sovereign"><div class="res-sovereign">' + crestHtml(h) + '<div><div class="res-sovereign-name">' + esc(pl.name) + '</div><div class="res-sovereign-house">' + esc(h.name + ' · ' + h.seat) + '</div></div></div></td>' +
        '<td class="' + (r.buildingVP ? '' : 'zero') + '" title="' + esc(buildTitle) + '">' + r.buildingVP + '</td>' +
        '<td class="' + (r.majorityVP ? '' : 'zero') + '" title="' + esc(majorityTitle) + '">' + r.majorityVP + '</td>' +
        '<td class="' + (r.immediateVP ? '' : 'zero') + '" title="' + esc(immediateTitle) + '">' + r.immediateVP + '</td>' +
        '<td class="' + (r.charterVP ? '' : 'zero') + '" title="' + esc(charterTitle) + '">' + r.charterVP + '</td>' +
        '<td class="' + (r.stockVP ? '' : 'zero') + '" title="' + r.stockSets + ' full set' + (r.stockSets === 1 ? '' : 's') + ' of 4 basic resources">' + r.stockVP + '</td>' +
        '<td class="total">' + r.total + '</td>' +
      '</tr>';
    }).join('');
    const details = rows.map(function (r) {
      const pl = P(r.p), h = houseOf(r.p);
      const charterLines = r.charters.length ? r.charters.map(function (c) {
        return '<div class="rpd-charter-line"><b>' + esc(c.title) + '</b><strong>+' + c.score + '</strong></div>';
      }).join('') : '<div class="rpd-charter-line"><b>No Secret Charters revealed</b><strong>+0</strong></div>';
      const majorityWins = TERRAIN_KEYS.filter(function (t) { return r.majorityCount[t].vp > 0; }).map(function (t) {
        return CC.TERRAINS[t].short + ' ' + (r.majorityCount[t].place === 1 ? '1st' : '2nd') + ' (+' + r.majorityCount[t].vp + ')';
      }).join(' · ') || 'No majorities';
      return '<div class="result-player-detail">' +
        '<div class="rpd-head">' + crestHtml(h, 'sm') + '<span class="rpd-name">' + esc(pl.name) + '</span><span class="prestige-badge" style="font-size:16px;">' + r.total + '</span></div>' +
        '<div class="rpd-charters">' + charterLines + '</div>' +
        '<div class="rpd-tiebreak">' + esc(majorityWins) + '<br>Structures: ' + r.buildingVP + ' · Land: ' + r.majorityVP + ' · Created Prestige: ' + r.immediateVP + ' · Stock sets: ' + r.stockVP + '</div>' +
        '<div class="rpd-tiebreak">Tiebreakers — Influence ' + r.influence + ' · Cathedrals ' + r.cathedrals + ' · Gold ' + r.gold + '</div>' +
      '</div>';
    }).join('');
    const html = '<div class="results-header">' +
        '<div class="results-crown">' + CC.icon('crown', 29) + '</div>' +
        '<div class="modal-eyebrow">The Final Chronicle · after ' + fs.roundsPlayed + ' season' + (fs.roundsPlayed === 1 ? '' : 's') + '</div>' +
        '<h2 class="results-title">' + title + '</h2>' +
        '<p class="results-sub">' + (fs.roundsPlayed < 6 ? 'The last Cathedral rose early, closing the age after ' + ROMAN[fs.roundsPlayed - 1] + '.' : 'Six seasons have passed and the realm has chosen its sovereign.') + '</p>' +
      '</div>' +
      '<div class="results-table-wrap"><table class="results-table"><thead><tr><th>Rank</th><th>Sovereign</th><th title="Controlled buildings">Buildings</th><th title="Terrain majorities">Land</th><th title="Citadel, Pilgrimage and House Solis Prestige">Created</th><th title="Secret Royal Charters">Charters</th><th title="Leftover basic resources">Stock</th><th>Total</th></tr></thead><tbody>' + tableRows + '</tbody></table></div>' +
      '<div class="results-breakdown">' + details + '</div>' +
      '<div class="tiebreak-rule"><strong>Tiebreakers:</strong> (1) most Influence still held · (2) most Cathedrals controlled · (3) most Gold coins. If still tied, the tied sovereigns share the crown.</div>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" data-action="dismiss-results">' + CC.icon('map', 15) + ' Inspect the Realm</button><button type="button" class="btn gold" data-action="open-new">' + CC.icon('refresh', 15) + ' Begin a New Reign</button></div>';
    return modalShell({ cls: 'results-card', label: 'Final scores', html: html });
  }

  function renderConfirmNewModal() {
    const html = modalHead('refresh', 'A clean scroll', 'Begin a new reign?', 'Your current realm, secret Charters and chronicle will be erased from this browser. This cannot be undone.', false) +
      '<div class="hint-line">' + CC.icon('scroll', 13) + '<span>There is no undo for an abandoned chronicle. The Codex remains available on the title screen’s new game.</span></div>' +
      '<div class="modal-actions"><button type="button" class="btn ghost" data-action="cancel-new">Keep my current reign</button><button type="button" class="btn danger" data-action="confirm-new">' + CC.icon('refresh', 14) + ' Erase &amp; Start Anew</button></div>';
    return modalShell({ cls: 'narrow', label: 'Begin a new reign', html: html });
  }

  /* ---------- Codex ---------- */
  function renderCodexModal() {
    const tabs = [['rules', 'Rules'], ['orders', 'Royal Orders'], ['houses', 'Noble Houses'], ['charters', 'Royal Charters'], ['seasons', 'Season Events'], ['scoring', 'Scoring']];
    const tab = ui.codexTab || 'rules';
    let body = '';
    if (tab === 'rules') {
      const ruleCards = [
        ['map', 'The Shape of a Season', '<ol><li><strong>Royal Decree:</strong> Reveal the Season Event; every house secretly chooses one available Royal Order; reveal them all together.</li><li><strong>Resolve Orders:</strong> Starting with the First Herald and proceeding clockwise, execute each revealed Order. You may spend 1 Influence to add its Bonus.</li><li><strong>Upkeep &amp; Market:</strong> The High Citadel pays its controller 1 Gold and 2 Prestige (3 with six players). Settle the Season Event, exchange at the Royal Market, and recall exhausted Orders for 2 Gold each.</li><li><strong>Advance:</strong> Played Orders stay exhausted; Court is never exhausted. Move to the next season. After Season VI — or at the end of the season in which the last Cathedral is taken from the Monument Pool — score the realm.</li></ol>'],
        ['shield', 'Control, Territory &amp; Banners', '<p>You <strong>control</strong> a hex while you have at least 1 Banner there and no opponent has Banners there. Your <strong>territory</strong> is every hex you control, plus every hex where you have a building and no opponent controls it. The High Citadel is controlled the same way: march Banners in with Muster.</p><p>Banners lost in a Skirmish return to the supply. Each house has 8 Banners in all. There is one building per hex and none on the High Citadel; only a controlled hex may be built on. Buildings are captured intact and serve whoever controls their hex.</p>'],
        ['flag', 'Charter, Raise &amp; Cathedrals', '<p><strong>Charter</strong> places a Settlement for free on any empty hex adjacent to your territory or on any Coast / River hex. If that hex is Ancient Ruins, you are the first to place a Settlement there: draw 1 Secret Charter and gain 1 Influence (once per hex).</p><p><strong>Raise</strong> pays the Building table to construct on a controlled hex or upgrade a Settlement to a Keep. Pay +1 extra Gold to raise a second structure that turn. A Cathedral needs a controlled, building-free hex adjacent to a controlled Keep, costs 3 Stone + 2 Gold (2 Stone + 2 Gold during Pilgrimage) and grants +2 Influence. When the last miniature leaves the Monument Pool, the age ends after that season.</p>'],
        ['swords', 'Skirmishes &amp; Retreat', '<p>When Banners enter a hex containing enemy Banners, the moving group becomes the <strong>Attacker</strong>; the banners already there are the <strong>Defender</strong>. Both secretly commit 0–2 Gold (never more than they hold), revealed together and spent either way.</p><p><strong>Attack strength</strong> = Banners moved + Gold committed (+1 with empowered Muster’s marked Skirmish). <strong>Defence strength</strong> = Banners on the hex + Keep +2 + Watchtower +2 + Cathedral +1 + terrain (Highlands +1, Ironhold Highlands +2, High Citadel +2) + Gold committed (+1 with empowered Muster). Ties go to the defender, except House Korr attacking a non-Citadel hex with 3+ Banners.</p><p>Winner’s result: the loser loses 1 Banner. If the Attacker wins, the defender retreats all remaining Banners to one adjacent hex they control (or to supply if none), the attacker leaves exactly 1 Banner on the hex, and returns their other moved Banners to their origin. If the Defender wins, the attacker loses 1 Banner and returns the others to their origin.</p>'],
        ['link', 'Pacts, Trade &amp; the Royal Market', '<p>A house can hold one Trade Pact at a time, always with a left or right table neighbour. During <strong>Trade</strong> or <strong>Court</strong> you may exchange seals. A new exchange ends any old pact. Whenever either partner plays <strong>Trade</strong>, both gain +1 Gold; forming a new Pact through Trade triggers it at once. House Vance adds +1 extra Gold to each payout it shares.</p><p><strong>Royal Market:</strong> sell 2 matching Grain, Wood or Stone for 1 Gold, or buy 1 basic resource for 2 Gold. Gold itself is never traded. During Royal Fair the rate is 1-for-1. A controlled Guildhall / Port changes buying to 1 Gold and gives 2 Upkeep exchanges. Trade grants up to 2 exchanges regardless.</p>'],
        ['crown', 'Influence, Exhaustion &amp; Houses', '<p>Everyone starts with 0 Influence. Court grants +2 and each Cathedral built grants +2. To <strong>empower</strong> an Order, spend 1 Influence when you resolve it to also apply its printed Bonus. Influence still held is the first final tiebreaker, so spending it is a real trade-off.</p><p>After a non-Court Order resolves it is turned face-up (<strong>exhausted</strong>) and cannot be chosen again until you play <strong>Court</strong> (which recalls every exhausted Order and is itself never exhausted) or pay 2 Gold per Order during Upkeep. If the Monument Pool empties, finish the current season, then score.</p>'],
        ['wheat', 'The Digital Table', '<p>This adaptation follows the Charter &amp; Crown v0.2 design document. Houses begin with 1 Secret Charter; House Solis begins with 2. The first player listed leads Season I as First Herald. Hover or click any hex to inspect it, and click any Royal Order row or use the Codex tabs for full card text.</p><p>When a rule leaves a choice open, the game asks the acting sovereign: Ruins resources, guided retreat hexes, Market exchanges, recalled Orders, pact partners. The AI houses use the same rules and costs as you do.</p>']
      ];
      body = '<div class="rule-grid">' + ruleCards.map(function (rc) {
        return '<div class="rule-card"><h4>' + CC.icon(rc[0], 17) + ' ' + rc[1] + '</h4>' + rc[2] + '</div>';
      }).join('') + '</div>';
    } else if (tab === 'orders') {
      body = '<div class="codex-cards">' + CC.ORDERS.map(function (o) {
        return '<div class="ref-card"><div class="ref-card-top"><h4>' + esc(o.name) + '</h4><span class="ref-card-type">' + CC.icon(o.icon, 12) + ' ' + esc(o.tag) + '</span></div>' +
          '<p>' + esc(o.desc) + '</p><div class="ref-card-bonus"><strong>Empower (1 Influence):</strong> ' + esc(o.bonus) + '</div>' +
          '<div class="ref-card-foot">' + (o.id === 'court' ? 'Court never becomes exhausted.' : 'Becomes exhausted after resolving.') + '</div></div>';
      }).join('') + '</div>';
    } else if (tab === 'houses') {
      body = '<div class="codex-cards">' + CC.HOUSES.map(function (h) {
        return '<div class="ref-card"><div class="ref-card-top"><h4>' + esc(h.name) + '</h4><span class="ref-card-type">' + CC.icon(h.sigil, 12) + ' ' + esc(h.seat) + '</span></div>' +
          '<p>' + esc(h.desc) + '</p><div class="ref-card-foot">' + esc(h.identity) + '</div></div>';
      }).join('') + '</div>';
    } else if (tab === 'charters') {
      body = '<div class="codex-cards">' + CC.CHARTERS.map(function (c) {
        return '<div class="ref-card"><div class="ref-card-top"><h4>' + esc(c.title) + '</h4><span class="ref-card-type">' + esc(c.tag) + '</span></div><p>' + esc(c.desc) + '</p><div class="ref-card-foot">2 copies in the 24-card Secret Charter deck</div></div>';
      }).join('') + '</div>';
    } else if (tab === 'seasons') {
      body = '<div class="codex-cards">' + CC.EVENTS.map(function (e) {
        return '<div class="ref-card"><div class="ref-card-top"><h4>' + esc(e.title) + '</h4><span class="ref-card-type">' + CC.icon(CC.TERRAIN_ICONS[e.id], 12) + ' ' + esc(e.tag) + '</span></div><p>' + esc(e.desc) + '</p><div class="ref-card-foot">' + esc(e.foot) + '</div></div>';
      }).join('') + '</div>';
    } else if (tab === 'scoring') {
      const scoreRows = [
        ['Buildings controlled', 'Settlement 1 · Keep 3 · Granary 1 · Watchtower 1 · Guildhall / Port 2 · Cathedral 5. Only buildings on hexes you control score.'],
        ['Terrain Majorities', 'For each of Plains, Timberland, Highlands, Coast / River and Ancient Ruins, count controlled hexes; a Cathedral on a hex adds 1 to that terrain. Most: 4 Prestige. Second-most: 2 Prestige. Ties share the place and skip the next. You need at least 1 hex of that terrain.'],
        ['High Citadel', 'Scored immediately in Upkeep: 2 Prestige per season held (3 with six players), plus 1 Gold.'],
        ['Secret Royal Charters', 'Reveal every Charter you hold and score each card separately. Several cards of the same design all score.'],
        ['Leftover Resources', '1 Prestige for every full group of 4 Grain, Wood and Stone tokens you still hold (any mix). Gold does not count.'],
        ['Tiebreakers', 'Most Influence still held → most Cathedrals controlled → most Gold coins. If still tied, the tied sovereigns share the crown.']
      ];
      body = '<div class="modal-section" style="margin-bottom:10px;"><div class="modal-section-title"><span>Final Scoring</span></div><table class="codex-table"><thead><tr><th>Category</th><th>How it scores</th></tr></thead><tbody>' +
        scoreRows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') +
        '</tbody></table></div>' +
        '<div class="modal-section"><div class="modal-section-title"><span>Buildings at a Glance</span></div><table class="codex-table"><thead><tr><th>Structure</th><th>Cost</th><th>Prestige</th><th>Defence</th><th>Rule</th></tr></thead><tbody>' +
        CC.BUILDING_TYPES.map(function (t) {
          const b = CC.BUILDINGS[t];
          const cost = Object.keys(b.cost).map(function (r) { return b.cost[r] + ' ' + RESOURCE_META[r].short; }).join(' + ');
          return '<tr><td>' + esc(b.name) + '</td><td>' + esc(cost) + '</td><td>' + b.vp + '</td><td>+' + b.defense + '</td><td>' + esc(b.rule) + '</td></tr>';
        }).join('') +
        '</tbody></table></div>';
    }
    const html = modalHead('book', 'The Royal Codex', 'Everything a Sovereign Needs', 'The complete rules, card texts and scoring reference.', true, 'close-codex') +
      '<div class="codex-tabs">' + tabs.map(function (t) {
        return '<button type="button" class="codex-tab' + (tab === t[0] ? ' on' : '') + '" data-action="codex-tab" data-value="' + t[0] + '">' + esc(t[1]) + '</button>';
      }).join('') + '</div>' +
      '<div class="codex-body">' + body + '<div class="codex-note"><strong>Charter &amp; Crown · digital adaptation of the v0.2 design document.</strong> All progress is saved in this browser. The first Herald is the first seat; Houses begin with 1 Secret Charter (Solis with 2). Enforced choices and AI rivals follow the same rules shown here.</div></div>';
    return modalShell({ cls: 'codex-card', label: 'Royal Codex', html: html });
  }

  /* ============================================================
     Interaction handlers
     ============================================================ */
  function revealOrders() {
    state.pick = null;
    state.phase = 'resolve';
    state.activeIndex = 0;
    state.pending = null;
    logEvent('All Royal Orders are revealed. ' + pName(currentHerald()) + ' leads the resolution.', 'gold');
    save();
    render();
    scheduleFlow(continueResolution, 360);
  }

  function finishHumanRaise() {
    const pend = state.pending;
    if (!pend || pend.type !== 'raise') return;
    if (pend.empowered) addInfluence(pend.player, -1);
    completeHumanOrder();
  }

  function raiseOptionAffordable(pend, type) {
    const p = pend.player;
    if (type === 'cathedral' && state.cathedralPool <= 0) return false;
    if (!validBuildTargets(p, type).length) return false;
    const bonusState = { empowered: pend.empowered, bonusChoice: pend.bonusChoice, discountUsed: pend.bonusDiscountUsed };
    const pv = raiseCost(p, type, pend.built > 0, bonusState);
    return canPay(p, pv.cost);
  }

  function hexClick(idx) {
    if (!state) return;
    if (!state.pending || state.phase !== 'resolve' || state.skirmish) {
      ui.inspectIndex = idx;
      render();
      return;
    }
    const pend = state.pending, p = pend.player;
    if (pend.type === 'charter') {
      if (charterTargets(p).includes(idx)) {
        performCharter(p, idx, { empowered: pend.empowered, bonusChoice: pend.bonusChoice });
        completeHumanOrder();
        return;
      }
    } else if (pend.type === 'raise') {
      if (pend.buildType) {
        const valid = validBuildTargets(p, pend.buildType).includes(idx);
        if (valid) {
          const bonusState = { empowered: pend.empowered, bonusChoice: pend.bonusChoice, discountUsed: pend.bonusDiscountUsed };
          const pv = raiseCost(p, pend.buildType, pend.built > 0, bonusState);
          if (canPay(p, pv.cost)) {
            const buildType = pend.buildType;
            if (applyBuild(p, buildType, idx, pv.cost)) {
              if (pv.discount > 0) pend.bonusDiscountUsed = true;
              pend.built++;
              pend.buildType = null;
              if (pend.built >= 2) {
                finishHumanRaise();
              } else {
                save();
                render();
              }
            }
            return;
          }
        }
      }
    } else if (pend.type === 'harvest') {
      if (controllerOf(state.hexes[idx]) === p) {
        const at = pend.selected.indexOf(idx);
        if (at >= 0) pend.selected.splice(at, 1);
        else if (pend.selected.length >= 3) {
          showToast('Harvest reaches at most 3 controlled hexes.', 'warn');
          return;
        } else pend.selected.push(idx);
        save();
        render();
        return;
      }
    } else if (pend.type === 'muster') {
      if (pend.stage === 'recruit') {
        const quota = P(p).house === 'korr' ? 3 : 2;
        if (pend.recruited < quota && bannerSupply(p) > 0 && canRecruitAt(p, idx, pend.wasLockedOut)) {
          state.hexes[idx].banners[p] = (state.hexes[idx].banners[p] || 0) + 1;
          pend.recruited++;
          logEvent(pName(p) + ' musters a Banner at ' + coordLabel(idx) + '.', '');
          save();
          render();
          return;
        }
      } else if (pend.stage === 'move') {
        if (pend.origin == null) {
          if (movableAt(p, idx, pend.locked) > 0) {
            pend.origin = idx;
            pend.count = 1;
            save();
            render();
            return;
          }
        } else if (idx === pend.origin) {
          pend.origin = null;
          pend.count = 1;
          save();
          render();
          return;
        } else {
          const reach = movementDistances(p, pend.origin);
          if (reach.has(idx) && reach.get(idx) >= 1) {
            const maxMove = movableAt(p, pend.origin, pend.locked);
            const count = clamp(pend.count, 1, maxMove);
            if (count < 1) return;
            if (enemyBannersAt(idx, p) > 0) {
              startSkirmish({
                attacker: p, defender: controllerOf(state.hexes[idx]), origin: pend.origin,
                target: idx, count: count, context: 'humanMuster'
              });
            } else {
              applyBannerMove(p, pend.origin, idx, count, pend.locked);
              pend.origin = null;
              pend.count = 1;
              save();
              render();
            }
            return;
          }
        }
      }
    }
    ui.inspectIndex = idx;
    render();
  }

  function handleActionElement(el) {
    if (!el || el.disabled) return;
    const action = el.dataset.action;
    const v = el.dataset.value;
    if (!action) return;

    /* ----- Home and setup ----- */
    if (action === 'setup-players') { ui.setup.players = clamp(Number(v) || 4, 4, 6); render(); return; }
    if (action === 'setup-mode') { ui.setup.mode = v === 'pass' ? 'pass' : 'solo'; render(); return; }
    if (action === 'setup-house') { if (CC.HOUSES_BY_ID[v]) ui.setup.house = v; render(); return; }
    if (action === 'start-game') {
      const nameEl = document.getElementById('setup-name');
      if (nameEl) ui.setup.name = nameEl.value;
      createGame(ui.setup);
      return;
    }

    /* ----- Global overlays ----- */
    if (action === 'open-codex') {
      if (el.dataset.tab) ui.codexTab = el.dataset.tab;
      ui.codexOpen = true; render(); return;
    }
    if (action === 'close-codex') { ui.codexOpen = false; render(); return; }
    if (action === 'codex-tab') { ui.codexTab = v; render(); return; }
    if (action === 'open-new') { ui.confirmNew = true; render(); return; }
    if (action === 'cancel-new') { ui.confirmNew = false; render(); return; }
    if (action === 'confirm-new') {
      clearTimers(); state = null; ui.confirmNew = false; ui.codexOpen = false; ui.hideResult = false;
      ui.inspectIndex = null; ui.toast = null; save(); render(); return;
    }
    if (action === 'show-results') { ui.hideResult = false; render(); return; }
    if (action === 'dismiss-results') { ui.hideResult = true; render(); return; }
    if (action === 'close-modal') { render(); return; }

    if (!state) return;

    /* ----- Decree / choose Order ----- */
    if (action === 'pick-ready') {
      if (state.pick && state.pick.stage === 'pass') {
        state.pick.stage = 'pick'; state.pick.selected = null; save(); render();
      }
      return;
    }
    if (action === 'pick-select') {
      if (state.pick && state.pick.stage === 'pick') {
        const p = state.pick.queue[state.pick.idx];
        if (isOrderAvailable(p, v)) { state.pick.selected = v; save(); render(); }
      }
      return;
    }
    if (action === 'pick-confirm') {
      const pick = state.pick;
      if (!pick || pick.stage !== 'pick' || !pick.selected) return;
      const p = pick.queue[pick.idx];
      if (!isOrderAvailable(p, pick.selected)) return;
      let pos = 0;
      for (let i = 0; i < state.players.length; i++) if (orderPlayerAt(i) === p) { pos = i; break; }
      state.roundData.chosenOrders[pos] = pick.selected;
      pick.idx++;
      pick.selected = null;
      if (pick.idx >= pick.queue.length) {
        revealOrders();
      } else {
        pick.stage = pick.queue.length > 1 ? 'pass' : 'pick';
        save(); render();
      }
      return;
    }

    /* ----- Skirmish ----- */
    if (action === 'skirmish-attacker') { submitAttackerGold(v); return; }
    if (action === 'skirmish-defender-ready') {
      if (state.skirmish && state.skirmish.stage === 'defenderPass') {
        state.skirmish.stage = 'defenderCommit'; save(); render();
      }
      return;
    }
    if (action === 'skirmish-defender') { submitDefenderGold(v); return; }
    if (action === 'skirmish-retreat') { submitRetreat(v); return; }
    if (action === 'skirmish-continue') {
      if (state.skirmish && state.skirmish.stage === 'result') finishSkirmish();
      return;
    }

    /* ----- Pending human order controls ----- */
    const pend = state.pending;
    if (action === 'pending-empower') {
      if (!pend) return;
      if (pend.type === 'muster' && pend.bonusCommitted) return;
      if (pend.type === 'raise' && pend.bonusDiscountUsed) return;
      if (!pend.empowered && P(pend.player).influence < 1) { showToast('You need at least 1 Influence to empower an Order.', 'warn'); return; }
      pend.empowered = !pend.empowered;
      save(); render(); return;
    }
    if (action === 'pending-bonus') {
      if (!pend) return;
      if (pend.type === 'raise' && (v === 'wood' || v === 'stone')) { pend.bonusChoice = v; save(); render(); }
      else if (pend.type === 'harvest' && (v === 'grain' || v === 'wood')) { pend.bonusChoice = v; save(); render(); }
      else if (pend.type === 'charter' && (v === 'grain' || v === 'wood' || v === 'stone')) { pend.bonusChoice = v; save(); render(); }
      return;
    }
    if (action === 'pending-ruin-choice') {
      if (pend && pend.type === 'harvest' && ['grain', 'wood', 'stone'].includes(v)) { pend.ruinYield = v; save(); render(); }
      return;
    }
    if (action === 'pending-forfeit') {
      if (pend && pend.type === 'charter' && charterTargets(pend.player).length === 0) {
        logEvent(pName(pend.player) + ' finds no lawful site for a Charter and forgoes it.', '');
        completeHumanOrder();
      }
      return;
    }
    if (action === 'raise-pick') {
      if (pend && pend.type === 'raise' && CC.BUILDINGS[v]) {
        if (raiseOptionAffordable(pend, v)) {
          pend.buildType = v; save(); render();
        } else showToast('That structure is not available or affordable right now.', 'warn');
      }
      return;
    }
    if (action === 'raise-cancel-type') {
      if (pend && pend.type === 'raise') { pend.buildType = null; save(); render(); }
      return;
    }
    if (action === 'raise-finish') {
      if (!pend || pend.type !== 'raise') return;
      const bonusState = { empowered: pend.empowered, bonusChoice: pend.bonusChoice, discountUsed: pend.bonusDiscountUsed };
      const hasAny = CC.BUILDING_TYPES.some(function (t) {
        if (t === 'cathedral' && state.cathedralPool <= 0) return false;
        if (!validBuildTargets(pend.player, t).length) return false;
        const pv = raiseCost(pend.player, t, pend.built > 0, bonusState);
        return canPay(pend.player, pv.cost);
      });
      if (pend.built === 0 && hasAny) return;
      if (pend.built === 0) logEvent(pName(pend.player) + ' finds no structure they can raise and forgoes Raise.', '');
      finishHumanRaise();
      return;
    }
    if (action === 'harvest-clear') {
      if (pend && pend.type === 'harvest') { pend.selected = []; save(); render(); }
      return;
    }
    if (action === 'harvest-confirm') {
      if (pend && pend.type === 'harvest') {
        performHarvest(pend.player, pend.selected, { empowered: pend.empowered, ruinYield: pend.ruinYield, bonusChoice: pend.bonusChoice });
        completeHumanOrder();
      }
      return;
    }
    if (action === 'muster-begin-move') {
      if (!pend || pend.type !== 'muster' || pend.stage !== 'recruit' || pend.bonusCommitted) return;
      if (pend.empowered) {
        addInfluence(pend.player, -1);
        state.roundData.musterBonus[pend.player] = true;
        logEvent(pName(pend.player) + ' spends 1 Influence empowering Muster (+1 in one Skirmish this round).', 'gold');
      }
      pend.bonusCommitted = true;
      pend.stage = 'move';
      pend.origin = null;
      pend.count = 1;
      save(); render();
      return;
    }
    if (action === 'muster-count-minus' || action === 'muster-count-plus') {
      if (!pend || pend.type !== 'muster' || pend.stage !== 'move' || pend.origin == null) return;
      const max = movableAt(pend.player, pend.origin, pend.locked);
      pend.count = clamp(pend.count + (action === 'muster-count-plus' ? 1 : -1), 1, Math.max(1, max));
      save(); render(); return;
    }
    if (action === 'muster-deselect') {
      if (pend && pend.type === 'muster') { pend.origin = null; pend.count = 1; save(); render(); }
      return;
    }
    if (action === 'muster-finish') {
      if (pend && pend.type === 'muster' && pend.stage === 'move') completeHumanOrder();
      return;
    }

    /* ----- Trade ----- */
    if (action === 'trade-buy' || action === 'trade-sell') {
      if (!pend || pend.type !== 'trade' || pend.exchangeUsed >= 2) return;
      const p = pend.player, res = el.dataset.res;
      if (!['grain', 'wood', 'stone'].includes(res)) return;
      const ok = action === 'trade-buy' ? buyResource(p, res) : sellResource(p, res);
      if (ok) { pend.exchangeUsed++; save(); render(); }
      return;
    }
    if (action === 'trade-pact') {
      if (pend && pend.type === 'trade') { pend.pactChoice = parsePactValue(v); save(); render(); }
      return;
    }
    if (action === 'trade-confirm') {
      if (!pend || pend.type !== 'trade') return;
      const p = pend.player;
      settleTradePact(p, pend.pactChoice);
      if (pend.empowered) {
        addInfluence(p, -1);
        addRes(p, 'gold', 1);
        logEvent(pName(p) + ' spends 1 Influence empowering Trade (+1 Gold).', 'gold');
      }
      completeHumanOrder();
      return;
    }

    /* ----- Court ----- */
    if (action === 'court-solis-mode') {
      if (!pend || pend.type !== 'court') return;
      const p = pend.player;
      if (!(P(p).house === 'solis' && !P(p).solisVpUsed)) return;
      if (v === pend.solisMode) return;
      if (v === 'vp') {
        if (pend.drawn && pend.drawn.length) state.charterDeck.push.apply(state.charterDeck, pend.drawn.map(function (c) { return c.cid; }));
        pend.drawn = []; pend.keepUids = []; pend.solisMode = 'vp';
      } else if (v === 'draw') {
        pend.solisMode = 'draw';
        const wantedKeep = 2;
        pend.drawn = drawCharterCards(wantedKeep + 1);
        pend.keepCount = Math.min(wantedKeep, pend.drawn.length);
        pend.keepUids = [];
      }
      save(); render(); return;
    }
    if (action === 'court-card') {
      if (!pend || pend.type !== 'court' || pend.solisMode === 'vp') return;
      const uid = el.dataset.uid;
      if (!pend.drawn.some(function (c) { return c.uid === uid; })) return;
      const at = pend.keepUids.indexOf(uid);
      if (at >= 0) pend.keepUids.splice(at, 1);
      else if (pend.keepUids.length >= pend.keepCount) { showToast('You may keep only ' + pend.keepCount + ' Charter' + (pend.keepCount === 1 ? '' : 's') + '.', 'warn'); return; }
      else pend.keepUids.push(uid);
      save(); render(); return;
    }
    if (action === 'court-pact') {
      if (pend && pend.type === 'court') { pend.pactChoice = parsePactValue(v); save(); render(); }
      return;
    }
    if (action === 'court-confirm') {
      if (!pend || pend.type !== 'court') return;
      const p = pend.player;
      let keepCards = [], discardCards = [];
      if (pend.solisMode !== 'vp') {
        if ((pend.keepUids || []).length !== pend.keepCount) return;
        keepCards = pend.drawn.filter(function (c) { return pend.keepUids.includes(c.uid); });
        discardCards = pend.drawn.filter(function (c) { return !pend.keepUids.includes(c.uid); });
      }
      performCourt(p, {
        empowered: pend.empowered, solisMode: pend.solisMode,
        keepCards: keepCards, discardCards: discardCards, pactChoice: pend.pactChoice
      });
      completeHumanOrder();
      return;
    }

    /* ----- Upkeep ----- */
    const draft = state.upkeepDraft;
    if (action === 'upkeep-raider') {
      if (draft && draft.raiderPending && applyRaiderLoss(draft.player, v)) { draft.raiderPending = false; save(); render(); }
      return;
    }
    if (action === 'upkeep-tax-pay') {
      if (draft && draft.taxPending && applyTaxGold(draft.player)) { draft.taxPending = false; draft.taxDiscard = []; save(); render(); }
      return;
    }
    if (action === 'upkeep-tax-discard-pick') {
      if (!draft || !draft.taxPending) return;
      const p = draft.player, res = v;
      const already = draft.taxDiscard.filter(function (x) { return x === res; }).length;
      if (!['grain', 'wood', 'stone'].includes(res) || P(p).resources[res] - already <= 0) return;
      if (draft.taxDiscard.length >= 2) return;
      draft.taxDiscard.push(res);
      if (draft.taxDiscard.length === 2) {
        if (applyTaxDiscard(p, draft.taxDiscard.slice(0, 2))) {
          draft.taxPending = false; draft.taxDiscard = [];
        }
      }
      save(); render(); return;
    }
    if (action === 'upkeep-tax-clear') {
      if (draft && draft.taxPending) { draft.taxDiscard = []; save(); render(); }
      return;
    }
    if (action === 'upkeep-buy' || action === 'upkeep-sell') {
      if (!draft || draft.raiderPending || draft.taxPending || draft.exchangeUsed >= draft.maxExchanges) return;
      const p = draft.player, res = el.dataset.res;
      if (!['grain', 'wood', 'stone'].includes(res)) return;
      const ok = action === 'upkeep-buy' ? buyResource(p, res) : sellResource(p, res);
      if (ok) { draft.exchangeUsed++; save(); render(); }
      return;
    }
    if (action === 'upkeep-recall') {
      if (!draft || draft.raiderPending || draft.taxPending) return;
      if (recallExhausted(draft.player, v)) { save(); render(); }
      return;
    }
    if (action === 'upkeep-end') { endHumanUpkeep(); return; }
  }

  function render() {
    const app = document.getElementById('app');
    if (!app) return;
    app.innerHTML = state ? renderGame() : renderHome();
    document.body.classList.toggle('is-home', !state);
    const root = document.getElementById('toast-root');
    if (root) root.innerHTML = ui.toast ? '<div class="toast ' + esc(ui.toast.tone || '') + '">' + esc(ui.toast.text) + '</div>' : '';
  }

  function handleDocumentClick(e) {
    const t = e.target;
    if (t && t.classList && t.classList.contains('modal-layer')) {
      if (ui.codexOpen) { ui.codexOpen = false; render(); return; }
      if (ui.confirmNew) { ui.confirmNew = false; render(); return; }
    }
    const el = t && t.closest ? t.closest('[data-action]') : null;
    if (!el) return;
    if (el.disabled) return;
    if (el.dataset.action === 'hex-click') {
      hexClick(Number(el.dataset.idx));
      return;
    }
    handleActionElement(el);
  }

  function init() {
    state = loadSaved();
    const app = document.getElementById('app');
    if (!app) return;
    if (!document.getElementById('toast-root')) {
      const root = document.createElement('div');
      root.id = 'toast-root';
      document.body.appendChild(root);
    }
    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('input', function (e) {
      if (e.target && e.target.id === 'setup-name') ui.setup.name = e.target.value;
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (ui.codexOpen) { ui.codexOpen = false; render(); }
        else if (ui.confirmNew) { ui.confirmNew = false; render(); }
        return;
      }
      if ((e.key === 'Enter' || e.key === ' ') && e.target && e.target.matches && e.target.matches('[role="button"][data-action]')) {
        e.preventDefault();
        if (e.target.dataset.action === 'hex-click') hexClick(Number(e.target.dataset.idx));
        else handleActionElement(e.target);
      }
    });
    window.addEventListener('beforeunload', function () { if (state) save(); });
    render();
    resumeFlow();
  }

  /* Expose a small debugging surface for automated playtests. */
  window.CCGame = {
    get state() { return state; },
    get ui() { return ui; },
    createGame: createGame,
    computeFinalScores: computeFinalScores,
    _debug: {
      render: render, save: save,
      controllerOf: controllerOf, territoryOf: territoryOf, controlledList: controlledList,
      charterTargets: charterTargets, validBuildTargets: validBuildTargets, raiseCost: raiseCost,
      performCharter: performCharter, applyBuild: applyBuild, performHarvest: performHarvest,
      harvestSingle: harvestSingle, harvestTotals: harvestTotals, marketRates: marketRates,
      buyResource: buyResource, sellResource: sellResource, triggerPact: triggerPact, formPact: formPact,
      settleTradePact: settleTradePact, performCourt: performCourt, scoreCharterNow: scoreCharterNow,
      movementDistances: movementDistances, applyBannerMove: applyBannerMove,
      startSkirmish: startSkirmish, settleSkirmish: settleSkirmish,
      submitAttackerGold: submitAttackerGold, submitDefenderGold: submitDefenderGold,
      submitRetreat: submitRetreat, applyDefenderRetreat: applyDefenderRetreat,
      beginHumanOrder: beginHumanOrder, createPendingForOrder: createPendingForOrder,
      completeHumanOrder: completeHumanOrder, markOrderExhausted: markOrderExhausted,
      endGame: endGame, finishRound: finishRound, finishResolvePhase: finishResolvePhase,
      beginRound: beginRound, proceedUpkeep: proceedUpkeep, createUpkeepDraft: createUpkeepDraft,
      aiChooseOrder: aiChooseOrder, aiChooseMusterMove: aiChooseMusterMove, aiPlanAttack: aiPlanAttack,
      applyUpkeepGlobals: applyUpkeepGlobals, applyGrandTournament: applyGrandTournament,
      skirmishDetails: skirmishDetails, terrainDefenseFor: terrainDefenseFor,
      canRecruitAt: canRecruitAt, movableAt: movableAt, computeFinalScores: computeFinalScores
    },
    version: 1
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
