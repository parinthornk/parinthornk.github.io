/*
 * Crownward v09 — complete rules engine.
 * Plain browser script; also exports through module.exports for automated tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.Crownward = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = "0.9.0";
  const RESOURCES = ["grain", "timber", "stone", "coin"];
  const GOODS = ["grain", "timber", "stone"];
  const RESOURCE_META = {
    grain: { name: "Grain", icon: "🌾", short: "G", className: "grain" },
    timber: { name: "Timber", icon: "🪵", short: "T", className: "timber" },
    stone: { name: "Stone", icon: "🪨", short: "S", className: "stone" },
    coin: { name: "Coins", icon: "🪙", short: "C", className: "coin" }
  };

  const COLORS = [
    { id: "crimson", name: "Crimson", color: "#9d2f42", dark: "#5f1725", soft: "#f6e1e4", ink: "#fff9f2" },
    { id: "sapphire", name: "Sapphire", color: "#2e6690", dark: "#183b56", soft: "#e2edf5", ink: "#fffdf7" },
    { id: "emerald", name: "Emerald", color: "#317b59", dark: "#194b35", soft: "#e1f0e8", ink: "#fffdf7" },
    { id: "amber", name: "Amber", color: "#c08a28", dark: "#745116", soft: "#f7ecd6", ink: "#2c2110" },
    { id: "plum", name: "Plum", color: "#7d5187", dark: "#482c51", soft: "#efe3f2", ink: "#fffdf7" },
    { id: "ivory", name: "Ivory", color: "#d7caa9", dark: "#736445", soft: "#f4efdf", ink: "#2d2519" }
  ];

  const TERRAIN_META = {
    meadow: { name: "Meadow", fill: "#9dc26b", stroke: "#5c7a35", glyph: "🌾", output: "Grain" },
    forest: { name: "Forest", fill: "#4b7f52", stroke: "#2b4f30", glyph: "🌲", output: "Timber" },
    hills: { name: "Hills", fill: "#9d9b93", stroke: "#5d5b54", glyph: "⛰", output: "Stone" },
    river: { name: "River / Coast", fill: "#5c9cc0", stroke: "#2f6482", glyph: "≈", output: "Coin" },
    gold: { name: "Goldpeak", fill: "#dfae3c", stroke: "#8f6912", glyph: "◆", output: "Wild or Coin" },
    ruins: { name: "Ruins", fill: "#b9927a", stroke: "#6e4e3c", glyph: "✦", output: "None" },
    citadel: { name: "Crown Citadel", fill: "#8a2c3a", stroke: "#4c141c", glyph: "♛", output: "None" }
  };

  const TILE_BAGS = {
    4: { meadow: 10, forest: 8, hills: 7, river: 5, gold: 2, ruins: 4 },
    5: { meadow: 16, forest: 13, hills: 11, river: 5, gold: 1, ruins: 1 },
    6: { meadow: 17, forest: 14, hills: 12, river: 7, gold: 2, ruins: 6 }
  };

  const CITADEL_COORDS = {
    4: [[0, 0]],
    5: [[0, 0], [1, -1]],
    6: [[0, 0], [1, -1], [-1, 1]]
  };

  const DIRS = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  const BUILD_KINDS = ["road", "village", "town", "keep", "wonder"];
  const STRUCTURE_NAMES = { road: "Road", village: "Village", town: "Town", keep: "Keep", wonder: "Grand Wonder" };

  const DECREES = [
    { id: "bumper_harvest", age: 1, name: "Bumper Harvest", icon: "🌾", text: "When you Harvest, each selected settlement on a Meadow produces 1 extra Grain." },
    { id: "kings_highway", age: 1, name: "King’s Highway", icon: "🛣️", text: "A Road costs 1 Coin instead of 1 Timber." },
    { id: "foresters_fellowship", age: 1, name: "Foresters’ Fellowship", icon: "🌲", text: "When you Harvest, each selected settlement on a Forest produces 1 extra Timber." },
    { id: "stonecutters_guild", age: 1, name: "Stonecutter’s Guild", icon: "🧱", text: "Upgrading a Village to a Town costs 1 Grain and 1 Stone instead of 2 Grain and 1 Stone." },
    { id: "homestead_act", age: 1, name: "Homestead Act", icon: "🏡", text: "When you build a Village, gain 1 Grain after placing it." },
    { id: "road_survey", age: 1, name: "Road Survey", icon: "📜", text: "Whenever you place a Road during your turn, gain 1 VP. This includes a free Road from a Discovery Token." },
    { id: "merchants_fair", age: 2, name: "Merchant’s Fair", icon: "⚖️", text: "A Bank Trade costs 1 Coin for 1 basic good instead of 2 Coins." },
    { id: "river_tolls", age: 2, name: "River Tolls", icon: "🚣", text: "When you Harvest, each selected settlement on River / Coast produces 1 extra Coin." },
    { id: "gold_rush", age: 2, name: "Gold Rush", icon: "✨", text: "When you Harvest, each selected Goldpeak settlement produces 1 additional output of your choice." },
    { id: "burghers_bounty", age: 2, name: "Burgher’s Bounty", icon: "🏛️", text: "When you upgrade a Village to a Town, gain 2 Coins." },
    { id: "caravan_charter", age: 2, name: "Caravan Charter", icon: "🐪", text: "When you complete a player-to-player Trade as the active player, gain 1 Coin. A Bank Trade does not trigger this." },
    { id: "road_tolls", age: 2, name: "Road Tolls", icon: "🪙", text: "Whenever you place a Road during your turn, gain 1 Coin. This includes a free Road from a Discovery Token." },
    { id: "masons_guild", age: 3, name: "Mason’s Guild", icon: "🏰", text: "Upgrading a Town to a Keep or building a Grand Wonder grants +2 VP." },
    { id: "harvest_festival", age: 3, name: "Harvest Festival", icon: "🎪", text: "When you Harvest, each selected settlement on a producing terrain produces 1 extra unit of that terrain’s normal output. On Goldpeak, choose the extra unit as usual." },
    { id: "crown_levy", age: 3, name: "Crown Levy", icon: "👑", text: "Upgrading a Town to a Keep costs 2 Timber and 1 Stone instead of 2 Timber and 2 Stone." },
    { id: "royal_taxation", age: 3, name: "Royal Taxation", icon: "💰", text: "When you take the Tax action, gain 3 Coins instead of 2." },
    { id: "monument_builders", age: 3, name: "Monument Builders", icon: "🗿", text: "Building a Grand Wonder costs 2 Grain, 2 Timber, and 3 Stone instead of 3 of each." },
    { id: "patent_of_nobility", age: 3, name: "Patent of Nobility", icon: "🎖️", text: "When you claim a Royal Charter, gain 1 extra VP." }
  ];

  const CHARTERS = [
    { id: "riverlord", name: "The Riverlord", vp: 5, text: "Control at least 2 settlements on River / Coast hexes." },
    { id: "highland_warden", name: "Highland Warden", vp: 6, text: "Control a Town or Keep on a Hills or Goldpeak hex." },
    { id: "pathfinder", name: "Pathfinder", vp: 5, text: "Have at least 5 Roads in one connected component of your network." },
    { id: "crown_treasury", name: "Crown Treasury", vp: 4, timing: "end", text: "At the end of your turn, hold at least 8 Coins. Claim only during the end-of-turn window." },
    { id: "meadow_baron", name: "Meadow Baron", vp: 6, text: "Control at least 4 settlements on Meadow hexes." },
    { id: "timber_magnate", name: "Timber Magnate", vp: 6, text: "Control at least 4 settlements on Forest hexes." },
    { id: "stonewright", name: "Stonewright", vp: 5, text: "Control at least 3 settlements on Hills hexes." },
    { id: "ruin_reclaimer", name: "The Ruin Reclaimer", vp: 4, text: "Control at least 1 settlement on a Ruins hex." },
    { id: "township", name: "Township", vp: 5, text: "Control at least 2 Towns." },
    { id: "city_of_spires", name: "City of Spires", vp: 8, text: "Control at least 2 Keeps." },
    { id: "crown_of_keeps", name: "Crown of Keeps", vp: 8, text: "Control 3 Keeps." },
    { id: "village_charter", name: "Village Charter", vp: 5, text: "Control at least 5 Villages." },
    { id: "many_lands", name: "Many Lands", vp: 6, text: "Occupy hexes of at least 4 different terrain types." },
    { id: "roadbuilder", name: "Roadbuilder", vp: 5, text: "Have at least 7 Roads on the board." },
    { id: "citadel_road", name: "Citadel Road", vp: 4, text: "Have at least 1 of your Roads on an edge of a Crown Citadel hex." },
    { id: "broad_realm", name: "Broad Realm", vp: 6, text: "Occupy at least 8 hexes." },
    { id: "grand_realm", name: "Grand Realm", vp: 8, text: "Occupy at least 12 hexes." },
    { id: "united_realm", name: "United Realm", vp: 7, text: "Have one connected component of your network containing at least 3 Towns or Keeps you control." },
    { id: "citadel_neighbour", name: "Citadel Neighbour", vp: 4, text: "Control at least 1 settlement in a hex sharing a side with a Crown Citadel." },
    { id: "master_builder", name: "Master Builder", vp: 8, text: "Control a Grand Wonder." },
    { id: "balanced_ledger", name: "Balanced Ledger", vp: 6, text: "Hold at least 2 Grain, 2 Timber, and 2 Stone." },
    { id: "granary_ledger", name: "Granary Ledger", vp: 5, text: "Hold at least 6 Grain." },
    { id: "timber_stockpile", name: "Timber Stockpile", vp: 5, text: "Hold at least 6 Timber." },
    { id: "goldpeak_claim", name: "Goldpeak Claim", vp: 5, text: "Control at least 1 settlement on a Goldpeak hex." }
  ];

  const BONUS_TILES = [
    { id: "citadel_patron", name: "Citadel Patron", icon: "🏯", text: "+5 VP if your Grand Wonder occupies a Crown Citadel." },
    { id: "open_roads", name: "Open Roads", icon: "🛤️", text: "+1 VP for every 2 Roads you have on the board (round down)." },
    { id: "civic_pride", name: "Civic Pride", icon: "🏘️", text: "+2 VP for each Town you control." },
    { id: "granary_reserve", name: "Granary Reserve", icon: "🌾", text: "+1 VP for every 2 Grain you hold at game end (round down)." },
    { id: "royal_mint", name: "Royal Mint", icon: "🪙", text: "+1 VP for every 2 Coins you hold at game end (round down)." },
    { id: "highland_legacy", name: "Highland Legacy", icon: "⛰️", text: "+2 VP for each Keep you control on a Hills or Goldpeak hex." }
  ];

  const DISCOVERY_TOKENS = [
    { id: "stipend", name: "Royal Stipend", copies: 4, text: "Gain 2 Coins." },
    { id: "grain_cache", name: "Grain Cache", copies: 3, text: "Gain 2 Grain." },
    { id: "timber_cache", name: "Timber Cache", copies: 2, text: "Gain 2 Timber." },
    { id: "stone_cache", name: "Stone Cache", copies: 2, text: "Gain 2 Stone." },
    { id: "surveyors_charter", name: "Surveyor’s Charter", copies: 2, text: "Place 1 Road for free. If no legal Road placement exists, gain 2 Coins instead." },
    { id: "patrons_favor", name: "Patron’s Favor", copies: 2, text: "Gain 2 VP immediately and permanently." }
  ];

  const DECREE_BY_ID = Object.fromEntries(DECREES.map(c => [c.id, c]));
  const CHARTER_BY_ID = Object.fromEntries(CHARTERS.map(c => [c.id, c]));
  const BONUS_BY_ID = Object.fromEntries(BONUS_TILES.map(c => [c.id, c]));
  const DISCOVERY_BY_ID = Object.fromEntries(DISCOVERY_TOKENS.map(c => [c.id, c]));

  const BASE_COSTS = {
    road: { timber: 1 },
    village: { grain: 1, timber: 1 },
    town: { grain: 2, stone: 1 },
    keep: { timber: 2, stone: 2 },
    wonder: { grain: 3, timber: 3, stone: 3 }
  };

  // ---------------------------------------------------------------------------
  // Small utilities and random numbers
  // ---------------------------------------------------------------------------

  function assert(condition, message) {
    if (!condition) throw new Error(message);
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function nextRandom(state) {
    state.rng = (state.rng + 0x6D2B79F5) >>> 0;
    let t = state.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function shuffle(state, array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(nextRandom(state) * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  function otherPlayers(state, playerId) {
    const out = [];
    for (let i = 0; i < state.playerCount; i++) if (i !== playerId) out.push(i);
    return out;
  }

  function hexKey(q, r) {
    return `${q},${r}`;
  }

  function addLog(state, text, kind) {
    state.log.push({ round: state.round, player: state.activePlayer, text, kind: kind || "info" });
    if (state.log.length > 260) state.log.splice(0, state.log.length - 260);
  }

  function addResource(state, playerId, resource, amount) {
    state.players[playerId].resources[resource] += amount;
  }

  function addBundle(state, playerId, bundle) {
    for (const r of RESOURCES) addResource(state, playerId, r, bundle[r] || 0);
  }

  function awardVP(state, playerId, points, reason) {
    if (!points) return;
    state.players[playerId].vp += points;
    state.scoreLog.push({ round: state.round, player: playerId, points, reason });
  }

  // ---------------------------------------------------------------------------
  // Board construction
  // ---------------------------------------------------------------------------

  function generateHexCoords(players) {
    const maxR = players === 4 ? 3 : 4;
    let coords = [];
    for (let q = -maxR; q <= maxR; q++) {
      const r1 = Math.max(-maxR, -q - maxR);
      const r2 = Math.min(maxR, -q + maxR);
      for (let r = r1; r <= r2; r++) {
        coords.push({ q, r, dist: Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)) });
      }
    }
    if (players === 5) {
      // The same three-armed 49-hex outline used by the v09 design sheet.
      const outer = coords.filter(c => c.dist === 4);
      const keepOuter = outer.filter((_, idx) => idx % 2 === 0);
      coords = coords.filter(c => c.dist < 4).concat(keepOuter);
    }
    return coords;
  }

  function vertexKey(q, r, vertexIndex) {
    const angle = (Math.PI / 180) * (60 * vertexIndex - 30);
    const x = Math.sqrt(3) * (q + r / 2) + Math.cos(angle);
    const y = 1.5 * r + Math.sin(angle);
    return `${x.toFixed(5)},${y.toFixed(5)}`;
  }

  function buildBoard(state, players) {
    const coords = generateHexCoords(players);
    const maxDist = Math.max(...coords.map(c => c.dist));
    const citadelSet = new Set(CITADEL_COORDS[players].map(([q, r]) => hexKey(q, r)));

    const terrainBag = [];
    for (const [terrain, count] of Object.entries(TILE_BAGS[players])) {
      for (let i = 0; i < count; i++) terrainBag.push(terrain);
    }
    shuffle(state, terrainBag);

    const hexes = {};
    const hexOrder = [];
    let terrainIndex = 0;
    for (const c of coords) {
      const id = hexKey(c.q, c.r);
      const isCitadel = citadelSet.has(id);
      hexes[id] = {
        id, q: c.q, r: c.r, dist: c.dist, isOuter: c.dist === maxDist,
        terrain: isCitadel ? "citadel" : terrainBag[terrainIndex++]
      };
      hexOrder.push(id);
    }
    assert(terrainIndex === terrainBag.length, "Terrain bag size mismatch.");

    const neighbors = {};
    const edgesByHex = {};
    for (const id of hexOrder) {
      const h = hexes[id];
      neighbors[id] = [];
      edgesByHex[id] = [];
      for (let side = 0; side < 6; side++) {
        const n = hexKey(h.q + DIRS[side][0], h.r + DIRS[side][1]);
        neighbors[id].push(hexes[n] ? n : null);
        edgesByHex[id].push(null);
      }
    }

    const edgeMap = new Map();
    for (const id of hexOrder) {
      const h = hexes[id];
      for (let side = 0; side < 6; side++) {
        const neighborId = neighbors[id][side];
        const keyHere = `${id}:${side}`;
        if (neighborId) {
          const otherSide = (side + 3) % 6;
          const keyThere = `${neighborId}:${otherSide}`;
          const edgeId = keyHere < keyThere ? keyHere : keyThere;
          edgesByHex[id][side] = edgeId;
          if (edgeMap.has(edgeId)) continue;
          edgeMap.set(edgeId, {
            id: edgeId,
            hexIds: [id, neighborId].sort(),
            verts: [vertexKey(h.q, h.r, side), vertexKey(h.q, h.r, (side + 1) % 6)],
            anchor: { hexId: id, side }
          });
        } else {
          const edgeId = keyHere;
          edgesByHex[id][side] = edgeId;
          if (edgeMap.has(edgeId)) continue;
          edgeMap.set(edgeId, {
            id: edgeId,
            hexIds: [id],
            verts: [vertexKey(h.q, h.r, side), vertexKey(h.q, h.r, (side + 1) % 6)],
            anchor: { hexId: id, side }
          });
        }
      }
    }

    const edges = Array.from(edgeMap.values());
    const vertexEdges = {};
    for (const edge of edges) {
      for (const v of edge.verts) {
        if (!vertexEdges[v]) vertexEdges[v] = [];
        vertexEdges[v].push(edge.id);
      }
    }

    return {
      playerCount: players,
      maxDist,
      hexes,
      hexOrder,
      edges,
      edgesByHex,
      neighbors,
      vertexEdges,
      citadelIds: CITADEL_COORDS[players].map(([q, r]) => hexKey(q, r))
    };
  }

  // ---------------------------------------------------------------------------
  // Game creation and setup
  // ---------------------------------------------------------------------------

  function newGame(options) {
    options = options || {};
    const playerCount = options.playerCount || 4;
    assert([4, 5, 6].includes(playerCount), "Player count must be 4, 5, or 6.");
    const firstPlayer = options.firstPlayer === undefined ? 0 : Number(options.firstPlayer);
    assert(Number.isInteger(firstPlayer) && firstPlayer >= 0 && firstPlayer < playerCount, "Invalid First Player Crown seat.");
    let humans = options.humans;
    if (!humans) humans = Array.from({ length: playerCount }, (_, i) => i === 0);
    assert(Array.isArray(humans) && humans.length === playerCount, "Human flags must match player count.");
    const seed = (options.seed === undefined
      ? (Date.now() ^ Math.floor(Math.random() * 0xFFFFFFFF))
      : options.seed) >>> 0;

    const state = {
      version: VERSION,
      seed,
      rng: seed,
      playerCount,
      players: [],
      phase: "setup",
      round: 0,
      firstPlayer,
      activePlayer: firstPlayer,
      actionsLeft: 0,
      harvestUsed: false,
      activeDecree: null,
      pending: null,
      council: null,
      turnsTaken: 0,
      pieces: {},
      roads: {},
      decreeDecks: {},
      charterDeck: [],
      charterRow: [],
      bonusDeck: [],
      discovery: {},
      setupOrder: [],
      setup: null,
      log: [],
      scoreLog: [],
      winners: [],
      finalSummary: null
    };

    for (let i = 0; i < playerCount; i++) {
      const color = COLORS[i];
      state.players.push({
        id: i,
        name: color.name,
        colorId: color.id,
        color: color.color,
        dark: color.dark,
        soft: color.soft,
        ink: color.ink,
        isHuman: !!humans[i],
        resources: { grain: 2, timber: 2, stone: 2, coin: 2 },
        vp: 0,
        charters: []
      });
    }

    state.board = buildBoard(state, playerCount);

    for (let age = 1; age <= 3; age++) {
      state.decreeDecks[age] = shuffle(state, DECREES.filter(c => c.age === age).map(c => c.id));
    }
    state.charterDeck = shuffle(state, CHARTERS.map(c => c.id));
    state.charterRow = [];
    for (let i = 0; i < 4; i++) state.charterRow.push(state.charterDeck.pop());
    state.bonusDeck = shuffle(state, BONUS_TILES.map(c => c.id));

    const ruins = state.board.hexOrder.filter(id => state.board.hexes[id].terrain === "ruins");
    const tokens = [];
    for (const token of DISCOVERY_TOKENS) {
      for (let i = 0; i < token.copies; i++) tokens.push(token.id);
    }
    shuffle(state, tokens);
    ruins.forEach((hexId, i) => { state.discovery[hexId] = tokens[i]; });

    const clockwise = [];
    for (let i = 0; i < playerCount; i++) clockwise.push((firstPlayer + i) % playerCount);
    state.setupOrder = clockwise;
    state.setup = { seq: 0, pendingHex: null };
    addLog(state, `A new realm rises. ${playerCount} players, ${state.board.hexOrder.length} hexes.`, "system");
    addLog(state, "Setup begins clockwise from the First Player Crown holder.", "system");
    return state;
  }

  function getSetupPlayer(state) {
    if (state.phase !== "setup" || !state.setup) return null;
    return state.setupOrder[state.setup.seq];
  }

  function legalSetupHexes(state) {
    if (state.phase !== "setup") return [];
    return state.board.hexOrder.filter(id => {
      const h = state.board.hexes[id];
      return h.isOuter && ["meadow", "forest", "hills"].includes(h.terrain) && !state.pieces[id];
    });
  }

  function legalSetupEdges(state, hexId) {
    if (state.phase !== "setup" || !state.board.hexes[hexId]) return [];
    return state.board.edgesByHex[hexId].filter(edgeId => !state.roads[edgeId]);
  }

  function setupPlace(state, playerId, hexId, edgeId) {
    assert(state.phase === "setup" && state.setup, "The game is not in setup.");
    assert(playerId === getSetupPlayer(state), "It is not that player’s setup placement.");
    assert(legalSetupHexes(state).includes(hexId), "Choose an unoccupied outer-ring Meadow, Forest, or Hills hex.");
    assert(legalSetupEdges(state, hexId).includes(edgeId), "Choose an unused side of that starting hex for the Road.");
    state.pieces[hexId] = { owner: playerId, settlement: "village", wonder: false };
    state.roads[edgeId] = playerId;
    addLog(state, `${state.players[playerId].name} founds a starting Village and Road.`, "setup");
    state.setup.seq += 1;
    state.setup.pendingHex = null;
    if (state.setup.seq >= state.setupOrder.length) {
      state.setup = null;
      state.round = 1;
      state.firstPlayer = firstPlayerOf(state);
      state.activePlayer = state.firstPlayer;
      state.turnsTaken = 0;
      addLog(state, "The realm is ready. Round 1 begins.", "round");
      startRound(state);
    }
    return state;
  }

  // firstPlayer is mutated as the Crown passes; initial Crown is recovered from setupOrder[0].
  function firstPlayerOf(state) {
    return state.setupOrder[0];
  }

  function startRound(state) {
    state.phase = "play";
    state.activePlayer = state.firstPlayer;
    state.turnsTaken = 0;
    state.actionsLeft = 2;
    state.harvestUsed = false;
    state.pending = null;
    const age = Math.ceil(state.round / 4);
    const deck = state.decreeDecks[age];
    assert(deck && deck.length > 0, "No Decree remains for this Age.");
    state.activeDecree = deck.pop();
    const decree = DECREE_BY_ID[state.activeDecree];
    addLog(state, `Age ${age} · Round ${state.round}: ${decree.name} — ${decree.text}`, "decree");
  }

  // ---------------------------------------------------------------------------
  // Pieces, network, and legal build targets
  // ---------------------------------------------------------------------------

  function getPiece(state, hexId) {
    return state.pieces[hexId] || null;
  }

  function getSettlements(state, playerId) {
    const result = [];
    for (const [hexId, piece] of Object.entries(state.pieces)) {
      if (piece.owner === playerId && piece.settlement) {
        result.push({ hexId, type: piece.settlement, terrain: state.board.hexes[hexId].terrain, piece });
      }
    }
    return result;
  }

  function getOccupiedHexes(state, playerId) {
    return Object.keys(state.pieces).filter(hexId => state.pieces[hexId].owner === playerId);
  }

  function getWonderHex(state, playerId) {
    for (const [hexId, piece] of Object.entries(state.pieces)) {
      if (piece.owner === playerId && piece.wonder) return hexId;
    }
    return null;
  }

  function getPlayerEdges(state, playerId) {
    return Object.keys(state.roads).filter(edgeId => state.roads[edgeId] === playerId);
  }

  function isAdjacentHex(state, a, b) {
    return state.board.neighbors[a].includes(b);
  }

  /**
   * Connected components containing this player's settlements, Wonders, and Roads.
   * Roads link at shared hex corners and to anchors in either adjacent hex; own anchors
   * in side-adjacent hexes are linked as well.
   */
  function getNetworkComponents(state, playerId) {
    const graph = {};
    const anchorIds = [];
    const roadIds = [];
    for (const [hexId, piece] of Object.entries(state.pieces)) {
      if (piece.owner === playerId) {
        const key = `h:${hexId}`;
        graph[key] = [];
        anchorIds.push(hexId);
      }
    }
    for (const edgeId of getPlayerEdges(state, playerId)) {
      graph[`r:${edgeId}`] = [];
      roadIds.push(edgeId);
    }
    const link = (a, b) => {
      if (!graph[a] || !graph[b] || a === b) return;
      graph[a].push(b);
      graph[b].push(a);
    };
    const anchorNode = id => `h:${id}`;
    for (const hexId of anchorIds) {
      for (const neighborId of state.board.neighbors[hexId]) {
        if (neighborId && graph[anchorNode(neighborId)]) link(anchorNode(hexId), anchorNode(neighborId));
      }
    }
    for (const edgeId of roadIds) {
      const edge = state.board.edges.find(e => e.id === edgeId);
      for (const hexId of edge.hexIds) if (graph[anchorNode(hexId)]) link(`r:${edgeId}`, anchorNode(hexId));
      for (const vertex of edge.verts) {
        for (const otherEdge of state.board.vertexEdges[vertex]) {
          if (graph[`r:${otherEdge}`]) link(`r:${edgeId}`, `r:${otherEdge}`);
        }
      }
    }
    const seen = new Set();
    const components = [];
    for (const start of Object.keys(graph)) {
      if (seen.has(start)) continue;
      const queue = [start];
      seen.add(start);
      const hexes = [];
      const roads = [];
      while (queue.length) {
        const node = queue.pop();
        if (node.startsWith("h:")) hexes.push(node.slice(2));
        else roads.push(node.slice(2));
        for (const next of graph[node]) {
          if (!seen.has(next)) { seen.add(next); queue.push(next); }
        }
      }
      components.push({
        hexes,
        roads,
        occupiedCount: hexes.length,
        roadCount: roads.length,
        townKeepCount: hexes.filter(id => ["town", "keep"].includes(state.pieces[id].settlement)).length
      });
    }
    return components;
  }

  function edgesById(state) {
    if (!state._edgeCache) {
      const map = {};
      for (const edge of state.board.edges) map[edge.id] = edge;
      Object.defineProperty(state, "_edgeCache", { value: map, enumerable: false, configurable: true });
    }
    return state._edgeCache;
  }

  function getOwnNetworkVerts(state, playerId) {
    const verts = new Set();
    const edgeLookup = edgesById(state);
    for (const edgeId of getPlayerEdges(state, playerId)) {
      for (const v of edgeLookup[edgeId].verts) verts.add(v);
    }
    return verts;
  }

  function getBuildTargets(state, playerId, kind) {
    const targets = [];
    if (kind === "road") {
      const anchors = new Set(getOccupiedHexes(state, playerId));
      const ownVerts = getOwnNetworkVerts(state, playerId);
      for (const edge of state.board.edges) {
        if (state.roads[edge.id] !== undefined) continue;
        const touchesAnchor = edge.hexIds.some(id => anchors.has(id));
        const touchesRoad = edge.verts.some(v => ownVerts.has(v));
        if (touchesAnchor || touchesRoad) targets.push(edge.id);
      }
    } else if (kind === "village") {
      for (const id of state.board.hexOrder) {
        if (state.pieces[id]) continue;
        const h = state.board.hexes[id];
        if (h.terrain === "citadel") continue;
        const touchesAnchor = state.board.neighbors[id].some(n => n && state.pieces[n] && state.pieces[n].owner === playerId);
        const touchesRoad = state.board.edgesByHex[id].some(e => state.roads[e] === playerId);
        if (touchesAnchor || touchesRoad) targets.push(id);
      }
    } else if (kind === "town" || kind === "keep") {
      const needed = kind === "town" ? "village" : "town";
      for (const [id, piece] of Object.entries(state.pieces)) {
        if (piece.owner === playerId && piece.settlement === needed) targets.push(id);
      }
    } else if (kind === "wonder") {
      if (getWonderHex(state, playerId)) return [];
      for (const [id, piece] of Object.entries(state.pieces)) {
        if (piece.owner === playerId && piece.settlement === "keep" && !piece.wonder) targets.push(id);
      }
      for (const id of state.board.citadelIds) {
        if (state.pieces[id]) continue;
        const touchesAnchor = state.board.neighbors[id].some(n => n && state.pieces[n] && state.pieces[n].owner === playerId);
        const touchesRoad = state.board.edgesByHex[id].some(e => state.roads[e] === playerId);
        if (touchesAnchor || touchesRoad) targets.push(id);
      }
    }
    return targets;
  }

  function getBuildCost(state, kind) {
    let cost = { ...BASE_COSTS[kind] };
    switch (state.activeDecree) {
      case "kings_highway":
        if (kind === "road") cost = { coin: 1 };
        break;
      case "stonecutters_guild":
        if (kind === "town") cost = { grain: 1, stone: 1 };
        break;
      case "crown_levy":
        if (kind === "keep") cost = { timber: 2, stone: 1 };
        break;
      case "monument_builders":
        if (kind === "wonder") cost = { grain: 2, timber: 2, stone: 3 };
        break;
      default:
        break;
    }
    return cost;
  }

  function paymentPlan(resources, cost) {
    let coins = cost.coin || 0;
    const goods = { grain: 0, timber: 0, stone: 0 };
    for (const good of GOODS) {
      const need = cost[good] || 0;
      const used = Math.min(need, resources[good]);
      goods[good] = used;
      coins += (need - used) * 2;
    }
    return { ok: resources.coin >= coins, cost: { ...cost }, goods, coins };
  }

  function getPaymentPlan(state, playerId, kind) {
    return paymentPlan(state.players[playerId].resources, getBuildCost(state, kind));
  }

  function payPlan(resources, plan) {
    resources.coin -= plan.coins;
    for (const good of GOODS) resources[good] -= plan.goods[good];
  }

  // ---------------------------------------------------------------------------
  // Guard helpers
  // ---------------------------------------------------------------------------

  function assertTurn(state, playerId) {
    assert(state.phase === "play", "That action is not available in the current phase.");
    assert(state.activePlayer === playerId, "It is not your turn.");
    assert(!state.pending, "Resolve the current pending choice first.");
  }

  function assertCanAct(state, playerId) {
    assertTurn(state, playerId);
    assert(state.actionsLeft > 0, "You have no actions left. Claim Charters or end your turn.");
  }

  // ---------------------------------------------------------------------------
  // Actions: Harvest, Tax, Bank Trade
  // ---------------------------------------------------------------------------

  function getHarvestInfo(state, playerId, hexId) {
    const piece = state.pieces[hexId];
    if (!piece || piece.owner !== playerId || !piece.settlement) return null;
    const terrain = state.board.hexes[hexId].terrain;
    const units = piece.settlement === "village" ? 1 : 2;
    const fixed = { grain: 0, timber: 0, stone: 0, coin: 0 };
    let goldChoices = 0;
    if (terrain === "gold") goldChoices += units;
    else if (terrain === "meadow") fixed.grain += units;
    else if (terrain === "forest") fixed.timber += units;
    else if (terrain === "hills") fixed.stone += units;
    else if (terrain === "river") fixed.coin += units;

    const d = state.activeDecree;
    if (d === "bumper_harvest" && terrain === "meadow") fixed.grain += 1;
    if (d === "foresters_fellowship" && terrain === "forest") fixed.timber += 1;
    if (d === "river_tolls" && terrain === "river") fixed.coin += 1;
    if (d === "gold_rush" && terrain === "gold") goldChoices += 1;
    if (d === "harvest_festival" && terrain !== "ruins") {
      if (terrain === "gold") goldChoices += 1;
      else if (terrain === "meadow") fixed.grain += 1;
      else if (terrain === "forest") fixed.timber += 1;
      else if (terrain === "hills") fixed.stone += 1;
      else if (terrain === "river") fixed.coin += 1;
    }
    return { hexId, playerId, terrain, settlement: piece.settlement, units, fixed, goldChoices };
  }

  function actHarvest(state, playerId, picks) {
    assertCanAct(state, playerId);
    assert(!state.harvestUsed, "Harvest may be used only once per turn.");
    assert(Array.isArray(picks) && picks.length <= 3, "Harvest selects at most three settlements.");
    const seen = new Set();
    const gain = { grain: 0, timber: 0, stone: 0, coin: 0 };
    const resolved = [];
    for (const pick of picks) {
      assert(pick && state.board.hexes[pick.hexId], "Invalid Harvest selection.");
      assert(!seen.has(pick.hexId), "A settlement may be selected only once.");
      seen.add(pick.hexId);
      const info = getHarvestInfo(state, playerId, pick.hexId);
      assert(info, "You do not control a settlement on that hex.");
      const outputs = pick.outputs || [];
      assert(Array.isArray(outputs) && outputs.length === info.goldChoices, "Choose every Goldpeak output explicitly.");
      const total = { ...info.fixed };
      for (const output of outputs) {
        assert(RESOURCES.includes(output), "Invalid Goldpeak output choice.");
        total[output] += 1;
      }
      for (const r of RESOURCES) gain[r] += total[r];
      resolved.push({ hexId: pick.hexId, total });
    }
    state.actionsLeft -= 1;
    state.harvestUsed = true;
    addBundle(state, playerId, gain);
    const parts = RESOURCES.filter(r => gain[r] > 0).map(r => `${gain[r]} ${RESOURCE_META[r].name}`);
    addLog(state, `${state.players[playerId].name} harvests ${parts.length ? parts.join(", ") : "nothing"}.`, "action");
    return { gain, resolved };
  }

  function actTax(state, playerId) {
    assertCanAct(state, playerId);
    const amount = state.activeDecree === "royal_taxation" ? 3 : 2;
    addResource(state, playerId, "coin", amount);
    state.actionsLeft -= 1;
    addLog(state, `${state.players[playerId].name} takes Tax: +${amount} Coins.`, "action");
    return { amount };
  }

  function actBankTrade(state, playerId, good) {
    assertCanAct(state, playerId);
    assert(GOODS.includes(good), "A Bank Trade takes 1 basic good: Grain, Timber, or Stone.");
    const rate = state.activeDecree === "merchants_fair" ? 1 : 2;
    const p = state.players[playerId];
    assert(p.resources.coin >= rate, `A Bank Trade costs ${rate} Coins.`);
    p.resources.coin -= rate;
    p.resources[good] += 1;
    state.actionsLeft -= 1;
    addLog(state, `${p.name} trades ${rate} Coin${rate === 1 ? "" : "s"} with the Bank for 1 ${RESOURCE_META[good].name}.`, "action");
    return { good, cost: rate };
  }

  // ---------------------------------------------------------------------------
  // Actions: Build
  // ---------------------------------------------------------------------------

  function awardRoadPlacement(state, playerId) {
    if (state.activeDecree === "road_survey") awardVP(state, playerId, 1, "Road Survey");
    if (state.activeDecree === "road_tolls") addResource(state, playerId, "coin", 1);
  }

  function finishVillageBuild(state, playerId, hexId) {
    if (state.activeDecree === "homestead_act") {
      addResource(state, playerId, "grain", 1);
      addLog(state, `Homestead Act: ${state.players[playerId].name} gains 1 Grain.`, "decree");
    }
    const neighbors = state.board.neighbors[hexId];
    for (const opponent of otherPlayers(state, playerId)) {
      const qualifies = neighbors.some(n => {
        if (!n || !state.pieces[n]) return false;
        const piece = state.pieces[n];
        return piece.owner === opponent && (piece.settlement === "town" || piece.settlement === "keep");
      });
      if (qualifies) {
        addResource(state, opponent, "coin", 1);
        addLog(state, `Market Toll: ${state.players[opponent].name} gains 1 Coin.`, "toll");
      }
    }
  }

  function resolveDiscoveryReward(state, playerId, hexId, tokenId) {
    const p = state.players[playerId];
    switch (tokenId) {
      case "stipend": addResource(state, playerId, "coin", 2); break;
      case "grain_cache": addResource(state, playerId, "grain", 2); break;
      case "timber_cache": addResource(state, playerId, "timber", 2); break;
      case "stone_cache": addResource(state, playerId, "stone", 2); break;
      case "patrons_favor": awardVP(state, playerId, 2, "Discovery: Patron’s Favor"); break;
      case "surveyors_charter": {
        const options = getBuildTargets(state, playerId, "road");
        if (options.length) {
          state.pending = { type: "discoveryRoad", player: playerId, options, villageHex: hexId };
          addLog(state, `${p.name} uncovers Surveyor’s Charter — choose a free Road placement.`, "discovery");
          return { pending: true };
        }
        addResource(state, playerId, "coin", 2);
        addLog(state, `${p.name} uncovers Surveyor’s Charter, but no Road fits; gains 2 Coins instead.`, "discovery");
        break;
      }
      default: break;
    }
    addLog(state, `${p.name} resolves Discovery: ${DISCOVERY_BY_ID[tokenId].name}.`, "discovery");
    return { pending: false };
  }

  function actBuild(state, playerId, kind, targetId) {
    assertCanAct(state, playerId);
    assert(BUILD_KINDS.includes(kind), "Unknown structure.");
    const targets = getBuildTargets(state, playerId, kind);
    assert(targets.includes(targetId), `That is not a legal placement for a ${STRUCTURE_NAMES[kind]}.`);
    const plan = getPaymentPlan(state, playerId, kind);
    assert(plan.ok, "Not enough resources for that build.");
    const p = state.players[playerId];
    const before = { ...p.resources };
    payPlan(p.resources, plan);
    state.actionsLeft -= 1;

    if (kind === "road") {
      state.roads[targetId] = playerId;
      awardRoadPlacement(state, playerId);
      addLog(state, `${p.name} builds a Road${state.activeDecree === "road_survey" ? " (+1 VP)" : state.activeDecree === "road_tolls" ? " (+1 Coin)" : ""}.`, "build");
      return { kind, targetId };
    }

    if (kind === "village") {
      state.pieces[targetId] = { owner: playerId, settlement: "village", wonder: false };
      addLog(state, `${p.name} founds a Village on ${TERRAIN_META[state.board.hexes[targetId].terrain].name}.`, "build");
      let pending = false;
      if (state.discovery[targetId]) {
        const tokenId = state.discovery[targetId];
        delete state.discovery[targetId];
        pending = !!resolveDiscoveryReward(state, playerId, targetId, tokenId).pending;
      }
      if (pending) return { kind, targetId, pending: true };
      finishVillageBuild(state, playerId, targetId);
      return { kind, targetId, before, spent: plan };
    }

    if (kind === "town") {
      state.pieces[targetId].settlement = "town";
      if (state.activeDecree === "burghers_bounty") {
        addResource(state, playerId, "coin", 2);
        addLog(state, `Burgher’s Bounty: ${p.name} gains 2 Coins.`, "decree");
      }
      addLog(state, `${p.name} upgrades a Village to a Town.`, "build");
      return { kind, targetId };
    }

    if (kind === "keep") {
      state.pieces[targetId].settlement = "keep";
      awardVP(state, playerId, 4, "Keep built");
      if (state.activeDecree === "masons_guild") {
        awardVP(state, playerId, 2, "Mason’s Guild");
        addLog(state, `Mason’s Guild: ${p.name} gains +2 VP.`, "decree");
      }
      addLog(state, `${p.name} raises a Keep (+4 VP).`, "build");
      return { kind, targetId };
    }

    // Grand Wonder
    const onCitadel = state.board.hexes[targetId].terrain === "citadel";
    if (onCitadel) state.pieces[targetId] = { owner: playerId, settlement: null, wonder: true };
    else state.pieces[targetId].wonder = true; // Keep remains underneath
    awardVP(state, playerId, 10, "Grand Wonder built");
    let adjacent = 0;
    for (const n of state.board.neighbors[targetId]) {
      if (n && state.pieces[n] && state.pieces[n].owner === playerId) adjacent += 1;
    }
    if (adjacent) awardVP(state, playerId, adjacent * 2, "Wonder adjacency");
    if (state.activeDecree === "masons_guild") {
      awardVP(state, playerId, 2, "Mason’s Guild");
      addLog(state, `Mason’s Guild: ${p.name} gains +2 VP.`, "decree");
    }
    addLog(state, `${p.name} raises a Grand Wonder${onCitadel ? " on a Crown Citadel" : " atop a Keep"} (+${10 + adjacent * 2} VP).`, "build");
    return { kind, targetId, adjacent };
  }

  function resolveDiscoveryRoad(state, playerId, edgeId) {
    assert(state.pending && state.pending.type === "discoveryRoad", "There is no free Road choice to resolve.");
    const pending = state.pending;
    assert(state.phase === "play" && state.activePlayer === playerId, "Only the active player may place the free Road.");
    assert(pending.player === playerId, "Only the player who found the Discovery may place its free Road.");
    assert(pending.options.includes(edgeId), "That is not a legal placement for the free Road.");
    assert(state.roads[edgeId] === undefined, "That Road side is already occupied.");
    state.roads[edgeId] = playerId;
    awardRoadPlacement(state, playerId);
    addLog(state, `${state.players[playerId].name} places a free Road from Surveyor’s Charter.`, "discovery");
    const villageHex = pending.villageHex;
    state.pending = null;
    finishVillageBuild(state, playerId, villageHex);
    return { edgeId };
  }

  // ---------------------------------------------------------------------------
  // Actions: player-to-player Trade offers
  // ---------------------------------------------------------------------------

  function validBundle(bundle) {
    if (!bundle || typeof bundle !== "object") return false;
    let total = 0;
    for (const key of Object.keys(bundle)) {
      if (!RESOURCES.includes(key) || !Number.isInteger(bundle[key]) || bundle[key] < 0) return false;
      total += bundle[key];
    }
    return total > 0;
  }

  function hasBundle(resources, bundle) {
    return RESOURCES.every(r => (resources[r] || 0) >= (bundle[r] || 0));
  }

  function proposePlayerTrade(state, playerId, targetId, give, wanted) {
    assertCanAct(state, playerId);
    assert(Number.isInteger(targetId) && targetId >= 0 && targetId < state.playerCount && targetId !== playerId, "Choose one other player as trade partner.");
    assert(validBundle(give) && validBundle(wanted), "Both sides of a trade must offer at least one resource or Coin.");
    const clean = bundle => Object.fromEntries(RESOURCES.map(r => [r, bundle[r] || 0]));
    const g = clean(give);
    const w = clean(wanted);
    assert(hasBundle(state.players[playerId].resources, g), "You cannot offer resources you do not hold.");
    assert(hasBundle(state.players[targetId].resources, w), "That player cannot pay the requested bundle.");
    state.pending = { type: "tradeOffer", from: playerId, to: targetId, give: g, wanted: w };
    addLog(state, `${state.players[playerId].name} offers ${state.players[targetId].name} a trade.`, "trade");
    return state.pending;
  }

  function acceptTrade(state, responderId) {
    const offer = state.pending;
    assert(offer && offer.type === "tradeOffer", "There is no trade offer to accept.");
    assert(offer.to === responderId, "Only the player receiving the offer may accept it.");
    const active = state.players[offer.from].resources;
    const partner = state.players[offer.to].resources;
    assert(hasBundle(active, offer.give) && hasBundle(partner, offer.wanted), "The offered bundles are no longer available.");
    payBundle(active, offer.give);
    addBundle(state, offer.to, offer.give);
    payBundle(partner, offer.wanted);
    addBundle(state, offer.from, offer.wanted);
    state.actionsLeft -= 1;
    if (state.activeDecree === "caravan_charter") {
      addResource(state, offer.from, "coin", 1);
      addLog(state, `Caravan Charter: ${state.players[offer.from].name} gains 1 Coin.`, "decree");
    }
    state.pending = null;
    addLog(state, `${state.players[offer.to].name} accepts the trade with ${state.players[offer.from].name}.`, "trade");
    return { from: offer.from, to: offer.to };
  }

  function payBundle(resources, bundle) {
    for (const r of RESOURCES) resources[r] -= (bundle[r] || 0);
  }

  function rejectTrade(state, responderId) {
    const offer = state.pending;
    assert(offer && offer.type === "tradeOffer", "There is no trade offer to reject.");
    assert(offer.to === responderId, "Only the player receiving the offer may reject it.");
    state.pending = null;
    addLog(state, `${state.players[responderId].name} declines the trade offer.`, "trade");
    return state;
  }

  // ---------------------------------------------------------------------------
  // Charters, scoring, Council vote, end of turn
  // ---------------------------------------------------------------------------

  function charterMet(state, playerId, charterId) {
    const p = state.players[playerId];
    const settlements = getSettlements(state, playerId);
    const occupied = getOccupiedHexes(state, playerId);
    const countsByTerrain = terrain => settlements.filter(s => s.terrain === terrain).length;
    const countType = type => settlements.filter(s => s.type === type).length;
    const components = getNetworkComponents(state, playerId);
    switch (charterId) {
      case "riverlord": return countsByTerrain("river") >= 2;
      case "highland_warden": return settlements.some(s => ["town", "keep"].includes(s.type) && ["hills", "gold"].includes(s.terrain));
      case "pathfinder": return components.some(c => c.roadCount >= 5);
      case "crown_treasury": return p.resources.coin >= 8;
      case "meadow_baron": return countsByTerrain("meadow") >= 4;
      case "timber_magnate": return countsByTerrain("forest") >= 4;
      case "stonewright": return countsByTerrain("hills") >= 3;
      case "ruin_reclaimer": return countsByTerrain("ruins") >= 1;
      case "township": return countType("town") >= 2;
      case "city_of_spires": return countType("keep") >= 2;
      case "crown_of_keeps": return countType("keep") >= 3;
      case "village_charter": return countType("village") >= 5;
      case "many_lands": return new Set(occupied.map(id => state.board.hexes[id].terrain)).size >= 4;
      case "roadbuilder": return getPlayerEdges(state, playerId).length >= 7;
      case "citadel_road": {
        const lookup = edgesById(state);
        return getPlayerEdges(state, playerId).some(edgeId => lookup[edgeId].hexIds.some(id => state.board.hexes[id].terrain === "citadel"));
      }
      case "broad_realm": return occupied.length >= 8;
      case "grand_realm": return occupied.length >= 12;
      case "united_realm": return components.some(c => c.townKeepCount >= 3);
      case "citadel_neighbour":
        return settlements.some(s => state.board.neighbors[s.hexId].some(n => n && state.board.hexes[n].terrain === "citadel"));
      case "master_builder": return !!getWonderHex(state, playerId);
      case "balanced_ledger": return p.resources.grain >= 2 && p.resources.timber >= 2 && p.resources.stone >= 2;
      case "granary_ledger": return p.resources.grain >= 6;
      case "timber_stockpile": return p.resources.timber >= 6;
      case "goldpeak_claim": return countsByTerrain("gold") >= 1;
      default: return false;
    }
  }

  function claimableCharters(state, playerId) {
    if (state.phase !== "play" || state.activePlayer !== playerId || state.pending) return [];
    const result = [];
    state.charterRow.forEach((charterId, slot) => {
      if (!charterId) return;
      const card = CHARTER_BY_ID[charterId];
      if (card.timing === "end" && state.actionsLeft > 0) return;
      if (charterMet(state, playerId, charterId)) result.push({ slot, charterId, card });
    });
    return result;
  }

  function claimCharter(state, playerId, slot) {
    assertTurn(state, playerId);
    assert(Number.isInteger(slot) && slot >= 0 && slot < state.charterRow.length, "Invalid Charter slot.");
    const charterId = state.charterRow[slot];
    assert(charterId, "That Charter slot is empty.");
    const card = CHARTER_BY_ID[charterId];
    assert(!(card.timing === "end" && state.actionsLeft > 0), "Crown Treasury can be claimed only in the end-of-turn window.");
    assert(charterMet(state, playerId, charterId), "You do not meet that Charter’s condition.");
    awardVP(state, playerId, card.vp, `Charter: ${card.name}`);
    if (state.activeDecree === "patent_of_nobility") awardVP(state, playerId, 1, "Patent of Nobility");
    state.players[playerId].charters.push(charterId);
    state.charterRow[slot] = state.charterDeck.length ? state.charterDeck.pop() : null;
    addLog(state, `${state.players[playerId].name} claims ${card.name} (+${card.vp} VP${state.activeDecree === "patent_of_nobility" ? ", +1 Patent" : ""}).`, "charter");
    return { card, slot };
  }

  function roadCount(state, playerId) {
    return getPlayerEdges(state, playerId).length;
  }

  function townAndKeepCount(state, playerId) {
    return Object.values(state.pieces).filter(p => p.owner === playerId && ["town", "keep"].includes(p.settlement)).length;
  }

  function scoreAgeI(state) {
    for (let p = 0; p < state.playerCount; p++) {
      const terrainTypes = new Set(getOccupiedHexes(state, p).map(id => state.board.hexes[id].terrain));
      const points = Math.min(10, terrainTypes.size * 2);
      awardVP(state, p, points, "Age I Feast: terrain types");
    }
    const mostRoads = Math.max(...Array.from({ length: state.playerCount }, (_, p) => roadCount(state, p)));
    for (let p = 0; p < state.playerCount; p++) if (roadCount(state, p) === mostRoads) awardVP(state, p, 3, "Age I Feast: most Roads");
    addLog(state, "Age I Feast Scoring is complete. Terrain variety and Roads have been rewarded.", "score");
  }

  function scoreAgeII(state) {
    for (let p = 0; p < state.playerCount; p++) {
      const townKeeps = townAndKeepCount(state, p);
      if (townKeeps) awardVP(state, p, townKeeps * 3, "Age II Feast: Towns and Keeps");
    }
    for (const citadelId of state.board.citadelIds) {
      const controller = state.pieces[citadelId] ? state.pieces[citadelId].owner : null;
      const borderers = [];
      for (let p = 0; p < state.playerCount; p++) {
        const borders = Object.entries(state.pieces).some(([hexId, piece]) =>
          piece.owner === p && piece.settlement && state.board.neighbors[citadelId].includes(hexId)
        );
        if (borders) borderers.push(p);
      }
      if (controller !== null) {
        awardVP(state, controller, 5, "Age II Feast: controls a Citadel");
        for (const p of borderers) if (p !== controller) awardVP(state, p, 2, "Age II Feast: borders a controlled Citadel");
      } else {
        for (const p of borderers) awardVP(state, p, 5, "Age II Feast: borders an uncontrolled Citadel");
      }
    }
    addLog(state, "Age II Feast Scoring is complete. Towns, Keeps, and Citadel influence have been rewarded.", "score");
  }

  function scoreBonusTile(state, playerId, tileId) {
    const p = state.players[playerId];
    switch (tileId) {
      case "citadel_patron": {
        const wonderHex = getWonderHex(state, playerId);
        return wonderHex && state.board.hexes[wonderHex].terrain === "citadel" ? 5 : 0;
      }
      case "open_roads": return Math.floor(roadCount(state, playerId) / 2);
      case "civic_pride": return 2 * getSettlements(state, playerId).filter(s => s.type === "town").length;
      case "granary_reserve": return Math.floor(p.resources.grain / 2);
      case "royal_mint": return Math.floor(p.resources.coin / 2);
      case "highland_legacy": return 2 * getSettlements(state, playerId).filter(s => s.type === "keep" && ["hills", "gold"].includes(s.terrain)).length;
      default: return 0;
    }
  }

  function scoreFinal(state) {
    for (let p = 0; p < state.playerCount; p++) {
      const keepCount = getSettlements(state, p).filter(s => s.type === "keep").length;
      if (keepCount) awardVP(state, p, keepCount * 4, "Final Coronation: Keeps");
      const components = getNetworkComponents(state, p);
      const largest = components.reduce((best, c) => Math.max(best, c.occupiedCount), 0);
      if (largest) awardVP(state, p, largest * 2, "Final Coronation: largest kingdom");
    }
    const counts = Array.from({ length: state.playerCount }, (_, p) => state.players[p].charters.length);
    const highest = Math.max(...counts);
    if (highest > 0) {
      for (let p = 0; p < state.playerCount; p++) if (counts[p] === highest) awardVP(state, p, 5, "Final Coronation: most Charters");
      const lower = Array.from(new Set(counts.filter(n => n > 0 && n < highest))).sort((a, b) => b - a);
      if (lower.length) {
        const second = lower[0];
        for (let p = 0; p < state.playerCount; p++) if (counts[p] === second) awardVP(state, p, 3, "Final Coronation: Charter runner-up");
      }
    }
    const council = state.council;
    if (council && council.winner) {
      for (let p = 0; p < state.playerCount; p++) {
        const points = scoreBonusTile(state, p, council.winner);
        if (points) awardVP(state, p, points, `Royal Council: ${BONUS_BY_ID[council.winner].name}`);
      }
    }
    addLog(state, "Final Coronation scoring is complete. All Prestige has been counted.", "score");
    state.winners = determineWinners(state);
    state.finalSummary = {
      consensusTile: council ? council.winner : null,
      winners: state.winners.slice(),
      standings: state.players.map(p => ({ player: p.id, vp: p.vp, coins: p.resources.coin, townsAndKeeps: townAndKeepCount(state, p.id) }))
    };
  }

  function determineWinners(state) {
    let candidates = state.players.map(p => p.id);
    const bestVP = Math.max(...candidates.map(p => state.players[p].vp));
    candidates = candidates.filter(p => state.players[p].vp === bestVP);
    if (candidates.length > 1) {
      const bestCoins = Math.max(...candidates.map(p => state.players[p].resources.coin));
      candidates = candidates.filter(p => state.players[p].resources.coin === bestCoins);
    }
    if (candidates.length > 1) {
      const bestTK = Math.max(...candidates.map(p => townAndKeepCount(state, p)));
      candidates = candidates.filter(p => townAndKeepCount(state, p) === bestTK);
    }
    return candidates;
  }

  // ---------------------------------------------------------------------------
  // Royal Council
  // ---------------------------------------------------------------------------

  function beginCouncil(state) {
    state.phase = "council";
    state.activePlayer = null;
    state.pending = null;
    const tiles = [state.bonusDeck.pop(), state.bonusDeck.pop()];
    const order = [];
    for (let i = 0; i < state.playerCount; i++) order.push((state.firstPlayer + i) % state.playerCount);
    state.council = { tiles, votes: Array(state.playerCount).fill(null), order, index: 0, stage: "vote", tally: null, winner: null };
    addLog(state, `Royal Council begins. The candidates are ${BONUS_BY_ID[tiles[0]].name} and ${BONUS_BY_ID[tiles[1]].name}.`, "council");
  }

  function getCouncilVoter(state) {
    if (!state.council || state.council.stage !== "vote") return null;
    return state.council.order[state.council.index];
  }

  function castCouncilVote(state, playerId, tileId) {
    assert(state.phase === "council" && state.council && state.council.stage === "vote", "The Council is not taking votes.");
    assert(playerId === getCouncilVoter(state), "It is not that player’s turn to vote.");
    assert(state.council.tiles.includes(tileId), "Vote for one of the two revealed Bonus Tiles.");
    state.council.votes[playerId] = tileId;
    state.council.index += 1;
    if (state.council.index >= state.playerCount) {
      const tally = {};
      for (const t of state.council.tiles) tally[t] = 0;
      for (const vote of state.council.votes) tally[vote] += 1;
      state.council.tally = tally;
      if (tally[state.council.tiles[0]] === tally[state.council.tiles[1]]) state.council.stage = "tie";
      else {
        state.council.winner = tally[state.council.tiles[0]] > tally[state.council.tiles[1]]
          ? state.council.tiles[0] : state.council.tiles[1];
        state.council.stage = "result";
        addLog(state, `The Council selects ${BONUS_BY_ID[state.council.winner].name} by vote.`, "council");
      }
    }
    return state.council;
  }

  function resolveCouncilTie(state, playerId, tileId) {
    assert(state.phase === "council" && state.council.stage === "tie", "There is no tied Council vote to break.");
    assert(playerId === state.firstPlayer, "Only the Round 9 First Player breaks a tied Council vote.");
    assert(state.council.tiles.includes(tileId), "Choose one of the two revealed Bonus Tiles.");
    state.council.winner = tileId;
    state.council.stage = "result";
    addLog(state, `The Round 9 First Player breaks the tie and selects ${BONUS_BY_ID[tileId].name}.`, "council");
    return state.council;
  }

  function completeCouncil(state) {
    assert(state.phase === "council" && state.council.stage === "result", "Finish the Council vote first.");
    assert(state.council.winner, "The Council has not selected a Bonus Tile.");
    state.council.stage = "done";
    startRound(state);
    return state;
  }

  function endTurn(state, playerId) {
    assertTurn(state, playerId);
    assert(state.actionsLeft === 0, "Take both actions before ending your turn.");
    addLog(state, `${state.players[playerId].name} ends their turn.`, "pass");
    state.turnsTaken += 1;
    if (state.turnsTaken >= state.playerCount) {
      finishRound(state);
    } else {
      state.activePlayer = (state.activePlayer + 1) % state.playerCount;
      state.actionsLeft = 2;
      state.harvestUsed = false;
      state.pending = null;
    }
    return state;
  }

  function finishRound(state) {
    const completedRound = state.round;
    state.pending = null;
    state.actionsLeft = 0;
    state.activeDecree = null;
    addLog(state, `Round ${completedRound} ends.`, "round");
    const nextFirst = (state.firstPlayer + 1) % state.playerCount;
    if (completedRound === 4) {
      scoreAgeI(state);
      state.round = 5;
      state.firstPlayer = nextFirst;
      startRound(state);
    } else if (completedRound === 8) {
      scoreAgeII(state);
      state.round = 9;
      state.firstPlayer = nextFirst;
      beginCouncil(state);
    } else if (completedRound === 12) {
      scoreFinal(state);
      state.phase = "gameover";
      addLog(state, `The game is over. ${state.winners.map(p => state.players[p].name).join(" and ")} ${state.winners.length > 1 ? "share the victory" : "wins"}.`, "score");
    } else {
      state.round = completedRound + 1;
      state.firstPlayer = nextFirst;
      startRound(state);
    }
  }

  // ---------------------------------------------------------------------------
  // Exports
  // ---------------------------------------------------------------------------

  return {
    VERSION, RESOURCES, GOODS, RESOURCE_META, COLORS, TERRAIN_META, TILE_BAGS, CITADEL_COORDS, DIRS, BUILD_KINDS, STRUCTURE_NAMES,
    DECREES, CHARTERS, BONUS_TILES, DISCOVERY_TOKENS, DECREE_BY_ID, CHARTER_BY_ID, BONUS_BY_ID, DISCOVERY_BY_ID, BASE_COSTS,
    newGame, getSetupPlayer, legalSetupHexes, legalSetupEdges, setupPlace,
    getPiece, getSettlements, getOccupiedHexes, getWonderHex, getPlayerEdges, getNetworkComponents, getBuildTargets, getBuildCost, getPaymentPlan,
    getHarvestInfo, actHarvest, actTax, actBankTrade, actBuild, resolveDiscoveryRoad,
    proposePlayerTrade, acceptTrade, rejectTrade,
    charterMet, claimableCharters, claimCharter, scoreAgeI, scoreAgeII, scoreAgeIII: scoreFinal, scoreBonusTile,
    beginCouncil, getCouncilVoter, castCouncilVote, resolveCouncilTie, completeCouncil,
    endTurn, generateHexCoords, vertexKey, clone, nextRandom, getPlayerRoadCount: roadCount, townAndKeepCount
  };
});
