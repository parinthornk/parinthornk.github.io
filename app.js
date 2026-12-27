/*
 * Crownward — browser interface for the v09 rules engine.
 */
(function () {
  "use strict";

  const C = window.Crownward;
  const AI = window.CrownwardAI;
  if (!C || !AI) {
    document.body.innerHTML = "<p style='padding:2rem;font-family:sans-serif'>Crownward could not load its rules engine.</p>";
    return;
  }

  const STORAGE_KEY = "crownward-v09-playable-save";
  const RES = C.RESOURCES;
  const ROMAN = ["", "I", "II", "III"];
  const AUTO_MODAL_TYPES = ["gameover", "councilVote", "councilTie", "councilResult", "tradeOffer"];
  const LOCKED_MODAL_TYPES = ["tradeOffer", "councilVote", "councilTie", "councilResult"];

  let state = null;
  let aiTimer = null;
  let saveNoteTimer = null;
  let toastCounter = 0;
  const ui = {
    modal: null,
    setupHex: null,
    buildKind: null,
    buildActor: null,
    tradeTab: "bank",
    tradeTarget: 1,
    setupDraft: null
  };

  const $ = (selector, root) => (root || document).querySelector(selector);
  const $$ = (selector, root) => Array.from((root || document).querySelectorAll(selector));

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
  }

  function resChip(resource, amount) {
    const meta = C.RESOURCE_META[resource];
    return `<span class="res-chip ${meta.className}"><span aria-hidden="true">${meta.icon}</span> ${amount == null ? "" : amount + " "}${meta.name}</span>`;
  }

  function costHtml(cost) {
    const parts = [];
    if (cost.coin) parts.push(resChip("coin", cost.coin));
    for (const r of C.GOODS) if (cost[r]) parts.push(resChip(r, cost[r]));
    if (cost.grain && cost.coin) parts.reverse();
    return parts.join("");
  }

  function resourceRowHtml(player) {
    return `<div class="resource-row">${RES.map(r => {
      const meta = C.RESOURCE_META[r];
      return `<div class="resource-chip ${meta.className}" title="${meta.name}: ${player.resources[r]}">
        <span class="res-icon" aria-hidden="true">${meta.icon}</span><span class="res-name">${meta.name}</span><span class="res-num">${player.resources[r]}</span>
      </div>`;
    }).join("")}</div>`;
  }

  function bundleChips(bundle) {
    const parts = RES.filter(r => (bundle[r] || 0) > 0).map(r => resChip(r, bundle[r]));
    return parts.length ? `<div class="offer-list">${parts.join("")}</div>` : `<div class="offer-empty">Nothing</div>`;
  }

  function buildingCost(stateRef, playerId, kind) {
    return C.getBuildCost(stateRef, kind);
  }

  // -------------------------------------------------------------------------
  // Persistence, lifecycle and timers
  // -------------------------------------------------------------------------

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const loaded = JSON.parse(raw);
      if (!loaded || loaded.version !== C.VERSION || !loaded.board || !Array.isArray(loaded.players)) return null;
      return loaded;
    } catch (error) {
      return null;
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      const note = $("#save-note");
      if (note) {
        note.textContent = "✓ Progress saved";
        clearTimeout(saveNoteTimer);
        saveNoteTimer = setTimeout(() => { note.textContent = ""; }, 1600);
      }
    } catch (error) {
      // A private browser session can refuse localStorage; the game remains playable.
    }
  }

  function makeDefaultGame() {
    const now = Date.now() >>> 0;
    const seed = (now ^ ((Math.random() * 0xFFFFFFFF) >>> 0)) >>> 0;
    return C.newGame({ playerCount: 4, humans: [true, false, false, false], firstPlayer: 0, seed });
  }

  function resetTransientUi() {
    ui.modal = null;
    ui.setupHex = null;
    ui.buildKind = null;
    ui.buildActor = null;
    ui.tradeTab = "bank";
    ui.tradeTarget = 1;
    ui.setupDraft = null;
  }

  function prepareUi() {
    if (!state) return;
    if (ui.setupHex) {
      const setupPlayer = C.getSetupPlayer(state);
      if (state.phase !== "setup" || setupPlayer === null || !state.players[setupPlayer].isHuman || !C.legalSetupHexes(state).includes(ui.setupHex)) {
        ui.setupHex = null;
      }
    }
    if (ui.buildKind) {
      if (state.phase !== "play" || state.activePlayer !== ui.buildActor || !state.players[ui.buildActor].isHuman || state.actionsLeft <= 0 || state.pending) {
        ui.buildKind = null;
        ui.buildActor = null;
      }
    }
  }

  function afterChange() {
    saveState();
    prepareUi();
    renderAll();
    syncStateModal();
    scheduleAI();
  }

  function nextAutoActor() {
    if (!state) return null;
    if (state.phase === "setup") {
      const p = C.getSetupPlayer(state);
      return p !== null && !state.players[p].isHuman ? p : null;
    }
    if (state.phase === "play") {
      if (state.pending && state.pending.type === "tradeOffer") {
        return !state.players[state.pending.to].isHuman ? state.pending.to : null;
      }
      if (state.pending && state.pending.type === "discoveryRoad") {
        return !state.players[state.pending.player].isHuman ? state.pending.player : null;
      }
      return !state.players[state.activePlayer].isHuman ? state.activePlayer : null;
    }
    if (state.phase === "council" && state.council) {
      if (state.council.stage === "vote") {
        const voter = C.getCouncilVoter(state);
        return voter !== null && !state.players[voter].isHuman ? voter : null;
      }
      if (state.council.stage === "tie") {
        return !state.players[state.firstPlayer].isHuman ? state.firstPlayer : null;
      }
      if (state.council.stage === "result" && state.players.every(player => !player.isHuman)) {
        // A table of only computers can advance past the revealed result by itself.
        return state.firstPlayer;
      }
    }
    return null;
  }

  function scheduleAI() {
    if (aiTimer) {
      clearTimeout(aiTimer);
      aiTimer = null;
    }
    if (!state) return;
    // Pause the computer while the user is reading help, setting up, or choosing in a dialog.
    if (ui.modal && !AUTO_MODAL_TYPES.includes(ui.modal.type)) return;
    const actor = nextAutoActor();
    if (actor === null) return;
    const delay = state.phase === "play" && !state.pending ? 390 : 300;
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (!state) return;
      const current = nextAutoActor();
      if (current !== actor) { scheduleAI(); return; }
      try {
        const acted = AI.aiStep(state, actor);
        if (!acted) { scheduleAI(); return; }
        afterChange();
      } catch (error) {
        // If a computer somehow meets an illegal state, surface it and keep the game recoverable.
        addFallbackLog("The computer could not finish its move. " + error.message);
        saveState();
        renderAll();
        showToast("A computer move failed: " + error.message, "error", 6000);
      }
    }, delay);
  }

  function addFallbackLog(message) {
    state.log.push({ round: state.round, player: state.activePlayer, text: message, kind: "error" });
  }

  function showToast(message, type, duration) {
    const root = $("#toast-root");
    const toast = document.createElement("div");
    toast.className = "toast" + (type ? " is-" + type : "");
    toast.textContent = message;
    root.appendChild(toast);
    const id = ++toastCounter;
    toast.dataset.toastId = String(id);
    setTimeout(() => {
      if (toast && toast.parentNode) toast.parentNode.removeChild(toast);
    }, duration || 3200);
  }

  // -------------------------------------------------------------------------
  // Top-level rendering
  // -------------------------------------------------------------------------

  function renderAll() {
    if (!state) return;
    const context = getBoardContext();
    renderHeader();
    renderHint(context);
    renderBoard(context);
    renderCharters();
    renderTurnPanel();
    renderPlayers();
    renderLog();
  }

  function renderHeader() {
    const host = $("#board-header");
    if (!state) { host.innerHTML = ""; return; }
    let roundText = "";
    let turnHtml = "";
    let bannerClass = "";
    let bannerIcon = "♛";
    let bannerKicker = "";
    let bannerTitle = "";
    let bannerText = "";

    if (state.phase === "setup") {
      const p = C.getSetupPlayer(state);
      roundText = `<span class="round-pill">FOUNDATIONS <small>· Setup</small></span>`;
      turnHtml = p === null ? "" : `<span class="turn-chip"><span class="turn-swatch" style="background:${state.players[p].color}"></span><strong>${escapeHtml(state.players[p].name)}</strong>${state.players[p].isHuman ? " is founding a realm" : " is placing a starting realm"}</span>`;
      bannerClass = " is-context";
      bannerIcon = "🏡";
      bannerKicker = "Before the first round";
      bannerTitle = "Found your first Village";
      bannerText = "Choose an outer-ring Meadow, Forest, or Hills hex, then an unused side for your Road.";
    } else if (state.phase === "play") {
      const age = Math.ceil(state.round / 4);
      const p = state.players[state.activePlayer];
      roundText = `<span class="round-pill">AGE ${ROMAN[age]} <small>· Round ${state.round} / 12</small></span>`;
      turnHtml = `<span class="turn-chip"><span class="turn-swatch" style="background:${p.color}"></span><strong>${escapeHtml(p.name)}</strong>${p.isHuman ? " to act" : " · computer turn"}</span>`;
      const decree = C.DECREE_BY_ID[state.activeDecree];
      bannerIcon = decree.icon;
      bannerKicker = `Royal Decree · Age ${ROMAN[age]}`;
      bannerTitle = escapeHtml(decree.name);
      bannerText = escapeHtml(decree.text);
    } else if (state.phase === "council") {
      roundText = `<span class="round-pill">AGE II <small>· Royal Council</small></span>`;
      turnHtml = `<span class="turn-chip"><strong>The Royal Council</strong> chooses the final Age III bonus</span>`;
      bannerClass = " is-context";
      bannerIcon = "👑";
      bannerKicker = "Between the Ages";
      bannerTitle = "Royal Council Vote";
      const council = state.council;
      bannerText = council ? `Two Bonus Tiles remain: ${escapeHtml(C.BONUS_BY_ID[council.tiles[0]].name)} and ${escapeHtml(C.BONUS_BY_ID[council.tiles[1]].name)}.` : "The realm’s notables gather to choose a final scoring goal.";
    } else if (state.phase === "gameover") {
      roundText = `<span class="round-pill">FINAL <small>· Coronation complete</small></span>`;
      const names = state.winners.map(id => state.players[id].name);
      turnHtml = `<span class="turn-chip"><strong>${state.winners.length > 1 ? "Shared Crownward" : "Crownward"}</strong> · ${escapeHtml(names.join(" & "))}</span>`;
      bannerClass = " is-context";
      bannerIcon = "👑";
      bannerKicker = "The realm is complete";
      bannerTitle = state.winners.length > 1 ? "A shared Crownward" : "A Crownward is won";
      bannerText = "The final ledger is sealed. Begin a new reign to write another history.";
    }

    host.innerHTML = `
      <div class="board-header-meta">
        ${roundText}
        ${turnHtml}
      </div>
      <div class="decree-banner${bannerClass}">
        <span class="decree-icon" aria-hidden="true">${bannerIcon}</span>
        <span class="decree-copy">
          <span class="decree-kicker">${bannerKicker}</span>
          <span class="decree-title">${bannerTitle}</span>
          ${bannerText ? `<span class="decree-text">${bannerText}</span>` : ""}
        </span>
      </div>`;
  }

  function getBoardContext() {
    const context = { targetHexes: [], targetEdges: [], selectedHex: null, hint: "", hintTone: "", actions: [] };
    if (!state) return context;
    if (state.phase === "setup") {
      const setupPlayer = C.getSetupPlayer(state);
      if (setupPlayer === null) return context;
      const p = state.players[setupPlayer];
      if (!p.isHuman) {
        context.hint = `${p.name} is choosing a starting homeland…`;
        context.hintTone = "waiting";
        return context;
      }
      const legal = C.legalSetupHexes(state);
      context.targetHexes = legal;
      context.actions.push({ label: "Auto-place for me", action: "auto-setup" });
      context.hintTone = "action";
      if (ui.setupHex && legal.includes(ui.setupHex)) {
        context.selectedHex = ui.setupHex;
        context.targetEdges = C.legalSetupEdges(state, ui.setupHex);
        context.hint = "Now choose an unused side of your Village hex for the starting Road.";
      } else {
        context.hint = "Choose an outer-ring Meadow, Forest, or Hills hex for your starting Village.";
      }
      return context;
    }

    if (state.phase === "play") {
      if (state.pending && state.pending.type === "discoveryRoad") {
        context.targetEdges = state.pending.options.slice();
        const p = state.players[state.pending.player];
        context.hint = p.isHuman
          ? "Surveyor’s Charter: choose any highlighted side for your free Road."
          : `${p.name} is placing a free Road from Surveyor’s Charter…`;
        context.hintTone = p.isHuman ? "action" : "waiting";
        return context;
      }
      if (state.pending && state.pending.type === "tradeOffer") {
        const target = state.players[state.pending.to];
        context.hint = target.isHuman
          ? `${target.name} is considering a trade offer…`
          : `${target.name} is considering the trade offer…`;
        context.hintTone = "waiting";
        return context;
      }
      const p = state.players[state.activePlayer];
      if (!p) return context;
      if (!p.isHuman) {
        context.hint = `${p.name} is taking their turn…`;
        context.hintTone = "waiting";
        return context;
      }
      if (ui.buildKind && ui.buildActor === p.id) {
        const targets = C.getBuildTargets(state, p.id, ui.buildKind);
        if (ui.buildKind === "road") context.targetEdges = targets;
        else context.targetHexes = targets;
        context.hint = `Build a ${C.STRUCTURE_NAMES[ui.buildKind]}: choose a highlighted ${ui.buildKind === "road" ? "hex side" : "hex"}.`;
        context.hintTone = "action";
        context.actions.push({ label: "Cancel build", action: "cancel-build" });
        return context;
      }
      if (state.actionsLeft <= 0) {
        context.hint = "Both actions are used. Claim any eligible Charters, then end your turn.";
      } else {
        context.hint = "Choose an action from your court. Building highlights every legal target on the map.";
      }
      return context;
    }

    if (state.phase === "council") {
      context.hint = "The Royal Council is in session — its winning tile will shape final scoring.";
      context.hintTone = "waiting";
    } else if (state.phase === "gameover") {
      context.hint = "The realm is complete. Review the ledger or begin a new game.";
    }
    return context;
  }

  function renderHint(context) {
    const host = $("#board-hint");
    let cls = "hint-bar";
    if (context.hintTone === "action") cls += " is-action";
    else if (context.hintTone === "waiting") cls += " is-waiting";
    host.className = cls;
    const badge = context.hintTone === "action" ? "◆" : context.hintTone === "waiting" ? "…" : "✦";
    const buttons = context.actions.map(a =>
      `<button class="hint-btn" type="button" data-action="${a.action}">${escapeHtml(a.label)}</button>`
    ).join("");
    host.innerHTML = `
      <div class="hint-main"><span class="hint-badge" aria-hidden="true">${badge}</span><span>${escapeHtml(context.hint)}</span></div>
      ${buttons ? `<div class="hint-actions">${buttons}</div>` : ""}`;
  }

  // -------------------------------------------------------------------------
  // Board rendering
  // -------------------------------------------------------------------------

  function hexCenter(q, r, size) {
    return { x: size * Math.sqrt(3) * (q + r / 2), y: size * 1.5 * r };
  }

  function hexPoints(cx, cy, radius) {
    const points = [];
    for (let i = 0; i < 6; i++) {
      const angle = (Math.PI / 180) * (60 * i - 30);
      points.push(`${(cx + radius * Math.cos(angle)).toFixed(2)},${(cy + radius * Math.sin(angle)).toFixed(2)}`);
    }
    return points.join(" ");
  }

  function edgePoints(edge, size) {
    const anchor = edge.anchor;
    const h = state.board.hexes[anchor.hexId];
    const center = hexCenter(h.q, h.r, size);
    const pointAt = index => {
      const angle = (Math.PI / 180) * (60 * index - 30);
      return { x: center.x + size * Math.cos(angle), y: center.y + size * Math.sin(angle) };
    };
    return { a: pointAt(anchor.side), b: pointAt((anchor.side + 1) % 6) };
  }

  function hexDescription(hexId) {
    const hex = state.board.hexes[hexId];
    const meta = C.TERRAIN_META[hex.terrain];
    let out = `${meta.name}`;
    if (hex.terrain === "meadow" || hex.terrain === "forest" || hex.terrain === "hills" || hex.terrain === "river") out += ` · ${meta.output}`;
    else if (hex.terrain === "gold") out += " · Gold output or Coins";
    else if (hex.terrain === "ruins") out += " · Discovery, no Harvest output";
    else if (hex.terrain === "citadel") out += " · Grand Wonder only";
    const piece = state.pieces[hexId];
    if (piece) {
      const p = state.players[piece.owner];
      if (piece.settlement) out += ` · ${p.name} ${C.STRUCTURE_NAMES[piece.settlement]}`;
      if (piece.wonder) out += ` · ${p.name} Grand Wonder`;
    }
    return out;
  }

  function renderBoard(context) {
    const svg = $("#board");
    if (!state) { svg.innerHTML = ""; return; }
    const pc = state.playerCount;
    const size = pc === 4 ? 33 : 26.5;
    const viewBox = pc === 4 ? "-245 -220 490 440" : "-265 -235 530 470";
    svg.setAttribute("viewBox", viewBox);
    svg.setAttribute("aria-label", `Crownward hex map — ${state.board.hexOrder.length} hexes, ${state.players.length} players`);
    const edgeMap = {};
    for (const edge of state.board.edges) edgeMap[edge.id] = edge;
    const targetHexes = new Set(context.targetHexes || []);
    const targetEdges = new Set(context.targetEdges || []);

    let html = `
      <defs>
        <filter id="piece-shadow" x="-40%" y="-40%" width="180%" height="190%">
          <feDropShadow dx="0" dy="1.6" stdDeviation="1.8" flood-color="#1d1309" flood-opacity="0.42"/>
        </filter>
        <filter id="road-shadow" x="-20%" y="-40%" width="140%" height="190%">
          <feDropShadow dx="0" dy="1.2" stdDeviation="1.1" flood-color="#22170c" flood-opacity="0.28"/>
        </filter>
        <radialGradient id="citadel-glow" cx="50%" cy="50%" r="60%">
          <stop offset="0%" stop-color="#d16975" stop-opacity="0.65"/>
          <stop offset="100%" stop-color="#8a2c3a" stop-opacity="0"/>
        </radialGradient>
      </defs>`;

    // Terrain tiles
    for (const id of state.board.hexOrder) {
      const h = state.board.hexes[id];
      const meta = C.TERRAIN_META[h.terrain];
      const c = hexCenter(h.q, h.r, size);
      const textColor = h.terrain === "citadel" || h.terrain === "forest" || h.terrain === "river" ? "#fff8ea" : "#2b2218";
      const occupied = !!state.pieces[id];
      const font = h.terrain === "citadel" ? size * 0.67 : size * 0.54;
      html += `<g class="hex-tile">
        <polygon points="${hexPoints(c.x, c.y, size - 1.35)}" fill="${meta.fill}" stroke="${meta.stroke}" stroke-width="1.7"/>
        ${h.terrain === "citadel" ? `<circle cx="${c.x.toFixed(2)}" cy="${c.y.toFixed(2)}" r="${(size * 0.8).toFixed(2)}" fill="url(#citadel-glow)"/>` : ""}
        <text class="terrain-glyph${occupied ? " piece-under" : ""}" x="${c.x.toFixed(2)}" y="${(c.y + font * 0.34).toFixed(2)}" text-anchor="middle" font-size="${font.toFixed(1)}" fill="${textColor}">${meta.glyph}</text>
        <title>${escapeHtml(hexDescription(id))}</title>
      </g>`;
    }

    // Roads
    for (const [edgeId, owner] of Object.entries(state.roads)) {
      const edge = edgeMap[edgeId];
      if (!edge) continue;
      const pts = edgePoints(edge, size);
      const p = state.players[owner];
      html += `<g class="road-piece" filter="url(#road-shadow)">
        <line x1="${pts.a.x.toFixed(2)}" y1="${pts.a.y.toFixed(2)}" x2="${pts.b.x.toFixed(2)}" y2="${pts.b.y.toFixed(2)}" stroke="${p.dark}" stroke-width="${(size * 0.245).toFixed(2)}" stroke-linecap="round"/>
        <line x1="${pts.a.x.toFixed(2)}" y1="${pts.a.y.toFixed(2)}" x2="${pts.b.x.toFixed(2)}" y2="${pts.b.y.toFixed(2)}" stroke="${p.color}" stroke-width="${(size * 0.15).toFixed(2)}" stroke-linecap="round"/>
        <title>${escapeHtml(p.name)} Road</title>
      </g>`;
    }

    // Discovery tokens (unrevealed faces)
    for (const hexId of Object.keys(state.discovery)) {
      const h = state.board.hexes[hexId];
      const c = hexCenter(h.q, h.r, size);
      const tx = c.x + size * 0.49;
      const ty = c.y + size * 0.43;
      html += `<g class="piece discovery-token">
        <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${(size * 0.225).toFixed(1)}" fill="#3a2a21" stroke="#f4dfb0" stroke-width="1.25" filter="url(#piece-shadow)"/>
        <text x="${tx.toFixed(1)}" y="${(ty + 0.2).toFixed(1)}" font-size="${(size * 0.3).toFixed(1)}" fill="#ffe8b1" font-family="Georgia,serif" font-weight="700">?</text>
        <title>Face-down Discovery Token</title>
      </g>`;
    }

    // Settlements and Wonders
    for (const [hexId, piece] of Object.entries(state.pieces)) {
      const h = state.board.hexes[hexId];
      const c = hexCenter(h.q, h.r, size);
      const p = state.players[piece.owner];
      const title = `${p.name} ${piece.settlement ? C.STRUCTURE_NAMES[piece.settlement] : "Crown Citadel Wonder"}${piece.wonder ? " + Grand Wonder" : ""}`;
      if (!piece.settlement && piece.wonder) {
        const r = size * 0.55;
        html += `<g class="piece citadel-wonder">
          <circle cx="${c.x.toFixed(2)}" cy="${c.y.toFixed(2)}" r="${r.toFixed(2)}" fill="${p.color}" stroke="${p.dark}" stroke-width="2.4" filter="url(#piece-shadow)"/>
          <circle cx="${c.x.toFixed(2)}" cy="${c.y.toFixed(2)}" r="${(r - 2.6).toFixed(2)}" fill="none" stroke="#f7dea0" stroke-width="1.45" opacity="0.88"/>
          <text x="${c.x.toFixed(2)}" y="${(c.y + 0.5).toFixed(2)}" font-size="${(r * 1.05).toFixed(1)}" fill="${p.ink}">♛</text>
          <title>${escapeHtml(title)}</title>
        </g>`;
        continue;
      }
      if (!piece.settlement) continue;
      const type = piece.settlement;
      const r = size * (type === "village" ? 0.355 : type === "town" ? 0.4 : 0.435);
      const glyph = type === "village" ? "V" : type === "town" ? "T" : "K";
      html += `<g class="piece settlement-piece">
        <circle cx="${c.x.toFixed(2)}" cy="${c.y.toFixed(2)}" r="${r.toFixed(2)}" fill="${p.color}" stroke="${p.dark}" stroke-width="2.2" filter="url(#piece-shadow)"/>
        ${type === "town" ? `<circle cx="${c.x.toFixed(2)}" cy="${c.y.toFixed(2)}" r="${(r - 2.35).toFixed(2)}" fill="none" stroke="rgba(255,248,226,0.58)" stroke-width="1.05"/>` : ""}
        ${type === "keep" ? `<circle cx="${c.x.toFixed(2)}" cy="${c.y.toFixed(2)}" r="${(r + 2.1).toFixed(2)}" fill="none" stroke="#f5d77f" stroke-width="1.8"/>` : ""}
        <text x="${c.x.toFixed(2)}" y="${(c.y + 0.45).toFixed(2)}" font-size="${(r * 1.1).toFixed(1)}" fill="${p.ink}">${glyph}</text>
        <title>${escapeHtml(title)}</title>
      </g>`;
      if (piece.wonder) {
        const bx = c.x + size * 0.4;
        const by = c.y - size * 0.38;
        const br = size * 0.27;
        html += `<g class="piece wonder-badge">
          <circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="${br.toFixed(1)}" fill="#f5d77f" stroke="#805b13" stroke-width="1.35" filter="url(#piece-shadow)"/>
          <text x="${bx.toFixed(1)}" y="${(by + 0.25).toFixed(1)}" font-size="${(br * 1.22).toFixed(1)}" fill="#5b3d08">★</text>
          <title>Grand Wonder on this Keep</title>
        </g>`;
      }
    }

    // Clickable legal hex overlays
    for (const id of context.targetHexes || []) {
      const h = state.board.hexes[id];
      const c = hexCenter(h.q, h.r, size);
      const selected = context.selectedHex === id;
      html += `<polygon class="hex-target${selected ? " selected" : ""}" data-hex="${id}" points="${hexPoints(c.x, c.y, size - 2.6)}"><title>${selected ? "Selected starting hex" : escapeHtml("Choose " + C.TERRAIN_META[h.terrain].name)}</title></polygon>`;
    }

    // Clickable legal Road-side overlays
    for (const edgeId of context.targetEdges || []) {
      const edge = edgeMap[edgeId];
      if (!edge) continue;
      const pts = edgePoints(edge, size);
      html += `<g class="edge-target" data-edge="${edgeId}">
        <line class="edge-visual" x1="${pts.a.x.toFixed(2)}" y1="${pts.a.y.toFixed(2)}" x2="${pts.b.x.toFixed(2)}" y2="${pts.b.y.toFixed(2)}"/>
        <line class="edge-hit" x1="${pts.a.x.toFixed(2)}" y1="${pts.a.y.toFixed(2)}" x2="${pts.b.x.toFixed(2)}" y2="${pts.b.y.toFixed(2)}"/>
        <title>Choose this hex side</title>
      </g>`;
    }

    svg.innerHTML = html;
  }

  // -------------------------------------------------------------------------
  // Charter strip, turn court, ledger and chronicle
  // -------------------------------------------------------------------------

  function renderCharters() {
    const grid = $("#charter-grid");
    const meta = $("#charter-meta");
    if (!state) { grid.innerHTML = ""; meta.textContent = ""; return; }
    const activeIsHuman = state.phase === "play" && state.activePlayer !== null && state.players[state.activePlayer].isHuman;
    const eligible = activeIsHuman ? C.claimableCharters(state, state.activePlayer) : [];
    const eligibleSlots = new Map(eligible.map(item => [item.slot, item]));
    meta.textContent = `${state.charterDeck.length} in deck · ${state.players.reduce((sum, p) => sum + p.charters.length, 0)} claimed`;
    let html = "";
    state.charterRow.forEach((charterId, slot) => {
      if (!charterId) {
        html += `<article class="charter-card is-empty"><span>✦</span><span>The Charter deck is exhausted.</span></article>`;
        return;
      }
      const card = C.CHARTER_BY_ID[charterId];
      const isEligible = eligibleSlots.has(slot);
      let status = "";
      if (activeIsHuman && !isEligible) {
        if (state.pending) status = "Resolve the pending choice first.";
        else if (card.timing === "end" && state.actionsLeft > 0 && C.charterMet(state, state.activePlayer, charterId)) status = "Claimable at the end of your turn.";
        else if (C.charterMet(state, state.activePlayer, charterId)) status = "Meets condition; timing not yet open.";
      }
      html += `<article class="charter-card${isEligible ? " claimable" : ""}">
        <div class="charter-kicker"><span>Royal Charter</span><span>${card.timing === "end" ? "End of turn" : "State goal"}</span></div>
        <h3 class="charter-name">${escapeHtml(card.name)}</h3>
        <p class="charter-text">${escapeHtml(card.text)}</p>
        ${status ? `<div class="charter-status">${escapeHtml(status)}</div>` : ""}
        <div class="charter-footer">
          <span class="vp-badge">+${card.vp} VP</span>
          ${isEligible ? `<button class="claim-btn" type="button" data-action="claim-charter" data-slot="${slot}">Claim Charter</button>` : ""}
        </div>
      </article>`;
    });
    grid.innerHTML = html;
    // An active human may qualify for Crown Treasury at the end; keep that loud but non-intrusive in the meta line.
    if (activeIsHuman && state.actionsLeft === 0 && eligible.length > 0) {
      meta.textContent = `${eligible.length} Charter${eligible.length === 1 ? "" : "s"} ready to claim · ${state.charterDeck.length} in deck`;
    }
  }

  function playerIdentityHtml(p, kicker, roleText) {
    return `<div class="turn-banner">
      <span class="turn-sigil" style="background:${p.color};color:${p.ink}" aria-hidden="true">${escapeHtml(p.name.slice(0, 1))}</span>
      <div class="turn-who">
        <div class="turn-kicker">${escapeHtml(kicker)}</div>
        <h2 class="turn-name">${escapeHtml(p.name)}</h2>
        <div class="turn-role">${escapeHtml(roleText)}</div>
      </div>
      <div class="turn-score"><strong>${p.vp}</strong><span>Prestige</span></div>
    </div>`;
  }

  function actionPipsHtml(actionsLeft) {
    return `<div class="action-pips"><span>Actions remaining</span><span class="pips" aria-label="${actionsLeft} of 2 actions left">
      <i class="pip ${actionsLeft >= 1 ? "is-full" : "is-used"}"></i><i class="pip ${actionsLeft >= 2 ? "is-full" : "is-used"}"></i>
    </span></div>`;
  }

  function thinkingHtml(text) {
    return `<div class="thinking"><span>${escapeHtml(text)}</span><span class="thinking-dots" aria-hidden="true"><i></i><i></i><i></i></span></div>`;
  }

  function renderTurnPanel() {
    const host = $("#turn-panel");
    if (!state) { host.innerHTML = ""; return; }

    if (state.phase === "setup") {
      const setupPlayer = C.getSetupPlayer(state);
      if (setupPlayer === null) { host.innerHTML = ""; return; }
      const p = state.players[setupPlayer];
      let body = playerIdentityHtml(p, "Setup · Founding a realm", p.isHuman ? "Human · place your starting Village and Road" : "Computer · choosing a starting homeland");
      if (p.isHuman) {
        const hexDone = !!(ui.setupHex && C.legalSetupHexes(state).includes(ui.setupHex));
        body += `<p class="setup-intro">The realm begins with one Village and one Road. Pick your starting ground on the highlighted outer ring, then choose the side for your Road.</p>
          <ol class="setup-steps">
            <li><span class="step-dot ${hexDone ? "is-done" : "is-current"}">${hexDone ? "✓" : "1"}</span><span><strong>Starting Village</strong> — choose an outer-ring Meadow, Forest, or Hills hex.</span></li>
            <li><span class="step-dot ${hexDone ? "is-current" : ""}">2</span><span><strong>Starting Road</strong> — choose any unused side of that hex.</span></li>
          </ol>
          ${resourceRowHtml(p)}
          <button class="btn btn-soft btn-block" type="button" data-action="auto-setup">Let the steward place for me</button>`;
      } else {
        body += `<p class="turn-note">A computer is choosing its starting ground. The First Player Crown holder begins, then play continues clockwise.</p>${thinkingHtml("Choosing a homeland")}`;
      }
      host.innerHTML = body;
      return;
    }

    if (state.phase === "council") {
      const council = state.council;
      let body = `<div class="turn-banner">
        <span class="turn-sigil" style="background:#f3dcae;color:#6c4712" aria-hidden="true">♛</span>
        <div class="turn-who"><div class="turn-kicker">Between the Ages</div><h2 class="turn-name">Royal Council</h2><div class="turn-role">One secret vote each · one Bonus Tile survives</div></div>
      </div>`;
      if (council) {
        const a = C.BONUS_BY_ID[council.tiles[0]];
        const b = C.BONUS_BY_ID[council.tiles[1]];
        body += `<p class="turn-note">The candidates: <strong>${escapeHtml(a.name)}</strong> and <strong>${escapeHtml(b.name)}</strong>. The winning tile scores for every player at final Coronation.</p>`;
      }
      if (council && council.stage === "vote") {
        const voter = C.getCouncilVoter(state);
        if (voter !== null) body += thinkingHtml(`${state.players[voter].name} is casting a secret vote`);
      } else if (council && council.stage === "tie") {
        body += `<p class="turn-note">The ballots are tied. The Round 9 First Player will break the tie.</p>`;
      }
      host.innerHTML = body;
      return;
    }

    if (state.phase === "gameover") {
      const winners = state.winners.map(id => state.players[id]);
      let body = "";
      if (winners.length === 1) body += playerIdentityHtml(winners[0], "Crownward", "The realm’s highest Prestige after every Ceremony");
      else body += `<div class="turn-banner"><span class="turn-sigil" style="background:#d9b45f;color:#4a330b" aria-hidden="true">♛</span><div class="turn-who"><div class="turn-kicker">Shared Crownward</div><h2 class="turn-name">${escapeHtml(winners.map(w => w.name).join(" & "))}</h2><div class="turn-role">Equal Prestige, equal Coins, equal Towns and Keeps</div></div></div>`;
      body += `<p class="turn-note">The final Coronation is complete. The <strong>Chronicle</strong> below records every step of the reign.</p>
        <button class="btn btn-primary btn-block" type="button" data-action="open-new-game">Begin a new reign</button>`;
      host.innerHTML = body;
      return;
    }

    // Play phase
    const p = state.players[state.activePlayer];
    if (!p) { host.innerHTML = ""; return; }
    let body = playerIdentityHtml(p, p.isHuman ? "Your turn" : "Computer turn", p.isHuman ? "Human · choose two actions" : "Computer · taking counsel");
    body += actionPipsHtml(state.actionsLeft);
    body += resourceRowHtml(p);

    const pending = state.pending;
    const canAct = p.isHuman && !pending && !ui.buildKind && state.actionsLeft > 0;
    if (!p.isHuman) {
      let message = pending && pending.type === "discoveryRoad" ? "Placing a free Road from a Discovery" : "Taking a turn";
      body += thinkingHtml(message);
    } else if (pending && pending.type === "discoveryRoad") {
      body += `<p class="turn-note"><strong>Surveyor’s Charter:</strong> choose one of the highlighted sides on the map to place your free Road. This costs no action or Timber.</p>`;
    } else if (pending && pending.type === "tradeOffer") {
      body += `<p class="turn-note"><strong>Trade offer in progress.</strong> ${escapeHtml(state.players[pending.to].name)} must accept or decline. Your offer uses one action only if accepted.</p>`;
    } else if (ui.buildKind) {
      body += `<p class="turn-note"><strong>Placement mode:</strong> choose a highlighted target on the map, or use <em>Cancel build</em> above the board. Your resources are only spent when you place.</p>`;
    } else {
      const taxAmount = state.activeDecree === "royal_taxation" ? 3 : 2;
      body += `<div class="action-grid">
        <button class="action-btn harvest" type="button" data-action="open-harvest" ${canAct && !state.harvestUsed ? "" : "disabled"}>
          <span class="action-icon" aria-hidden="true">🌾</span><span class="action-copy"><span class="action-title">Harvest</span><span class="action-sub">${state.harvestUsed ? "Already used this turn" : "Up to 3 settlements"}</span></span>
        </button>
        <button class="action-btn build" type="button" data-action="open-build" ${canAct ? "" : "disabled"}>
          <span class="action-icon" aria-hidden="true">🏗️</span><span class="action-copy"><span class="action-title">Build</span><span class="action-sub">One structure or upgrade</span></span>
        </button>
        <button class="action-btn tax" type="button" data-action="tax" ${canAct ? "" : "disabled"}>
          <span class="action-icon" aria-hidden="true">🪙</span><span class="action-copy"><span class="action-title">Tax</span><span class="action-sub">Take ${taxAmount} Coins</span></span>
        </button>
        <button class="action-btn trade" type="button" data-action="open-trade" ${canAct ? "" : "disabled"}>
          <span class="action-icon" aria-hidden="true">⚖️</span><span class="action-copy"><span class="action-title">Trade</span><span class="action-sub">Bank or rival offer</span></span>
        </button>
      </div>`;
      const canEnd = !pending && !ui.buildKind && state.actionsLeft === 0;
      const note = state.actionsLeft === 0
        ? "Both actions are spent. Claim any eligible Charters above, then end your turn."
        : state.harvestUsed
          ? "Harvest is spent. Use your remaining action to build, tax, or trade."
          : "Each turn has two actions. Harvest may be used once; other actions may repeat.";
      body += `<button class="btn btn-primary end-turn-btn" type="button" data-action="end-turn" ${canEnd ? "" : "disabled"}>Pass the turn <span aria-hidden="true">→</span></button>
        <p class="turn-note">${note}</p>`;
    }
    host.innerHTML = body;
  }

  function renderPlayers() {
    const host = $("#players-panel");
    if (!state) { host.innerHTML = ""; return; }
    const setupPlayer = state.phase === "setup" ? C.getSetupPlayer(state) : null;
    const active = state.phase === "play" ? state.activePlayer : setupPlayer;
    let html = `<div class="panel-heading"><h3 id="players-title">The Royal Ledger</h3><span class="panel-note">${state.players.length} seats · Prestige and holdings</span></div><div class="players-list">`;
    for (const p of state.players) {
      const settlements = C.getSettlements(state, p.id);
      const villages = settlements.filter(s => s.type === "village").length;
      const towns = settlements.filter(s => s.type === "town").length;
      const keeps = settlements.filter(s => s.type === "keep").length;
      const roads = C.getPlayerRoadCount(state, p.id);
      const wonder = !!C.getWonderHex(state, p.id);
      const isWinner = state.phase === "gameover" && state.winners.includes(p.id);
      const light = p.colorId === "amber" || p.colorId === "ivory";
      html += `<div class="player-row${active === p.id ? " is-active" : ""}${isWinner ? " is-winner" : ""}">
        <span class="player-swatch${light ? " is-light" : ""}" style="background:${p.color};color:${p.ink}" aria-hidden="true">${escapeHtml(p.name.slice(0, 1))}</span>
        <div class="player-main">
          <div class="player-line"><span class="player-name">${escapeHtml(p.name)}<span class="player-role${p.isHuman ? " is-human" : ""}">${p.isHuman ? "Human" : "Computer"}</span></span><span class="player-vp">${p.vp} VP</span></div>
          <div class="player-resources">${RES.map(r => `<span title="${C.RESOURCE_META[r].name}">${C.RESOURCE_META[r].icon} ${p.resources[r]}</span>`).join("")}</div>
          <div class="player-stats">${p.charters.length} Charter${p.charters.length === 1 ? "" : "s"} · ${roads} Road${roads === 1 ? "" : "s"} · ${villages}V / ${towns}T / ${keeps}K${wonder ? " · ★ Wonder" : ""}</div>
        </div>
      </div>`;
    }
    html += `</div>`;
    host.innerHTML = html;
  }

  function renderLog() {
    const list = $("#log-list");
    if (!state) { list.innerHTML = ""; return; }
    const entries = state.log.slice(-42).reverse();
    if (!entries.length) {
      list.innerHTML = `<li class="log-empty">The Chronicle is waiting for its first entry.</li>`;
      return;
    }
    list.innerHTML = entries.map(entry => {
      const kind = entry.kind || "info";
      const round = entry.round > 0 ? `R${entry.round}` : "";
      return `<li class="log-entry kind-${escapeHtml(kind)}"><span class="log-dot" aria-hidden="true"></span><span><span class="muted">${round ? escapeHtml(round) + " · " : ""}</span>${escapeHtml(entry.text)}</span></li>`;
    }).join("");
  }

  // -------------------------------------------------------------------------
  // Dialogs
  // -------------------------------------------------------------------------

  function wrapModal(options) {
    const closable = options.closable !== false && !LOCKED_MODAL_TYPES.includes(ui.modal.type);
    return `<div class="modal-backdrop">
      <section class="modal-card ${options.size || "modal-md"}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        ${closable ? `<button class="modal-close" type="button" data-action="close-modal" aria-label="Close dialog">×</button>` : ""}
        ${options.kicker ? `<p class="modal-kicker">${options.kicker}</p>` : ""}
        <h2 class="modal-title" id="modal-title">${options.title}</h2>
        ${options.body || ""}
        ${options.footer ? `<div class="modal-actions">${options.footer}</div>` : ""}
      </section>
    </div>`;
  }

  function isClosableModal(type) {
    return !LOCKED_MODAL_TYPES.includes(type);
  }

  function renderModal() {
    const root = $("#modal-root");
    if (!ui.modal || !state) {
      root.hidden = true;
      root.innerHTML = "";
      document.body.classList.remove("modal-open");
      return;
    }
    root.hidden = false;
    document.body.classList.add("modal-open");
    let html = "";
    switch (ui.modal.type) {
      case "newgame": html = renderNewGameModal(); break;
      case "help": html = renderHelpModal(); break;
      case "harvest": html = renderHarvestModal(); break;
      case "build": html = renderBuildModal(); break;
      case "trade": html = renderTradeModal(); break;
      case "tradeOffer": html = renderTradeOfferModal(); break;
      case "councilVote": html = renderCouncilVoteModal(); break;
      case "councilTie": html = renderCouncilTieModal(); break;
      case "councilResult": html = renderCouncilResultModal(); break;
      case "gameover": html = renderGameoverModal(); break;
      default: html = ""; break;
    }
    root.innerHTML = html;
    bindModalInputs();
  }

  function syncStateModal() {
    if (!state) return;
    if (state.phase === "gameover") {
      if (!ui.modal || ui.modal.type !== "gameover") {
        ui.modal = { type: "gameover" };
        renderModal();
      }
      return;
    }
    if (state.phase === "council" && state.council) {
      const council = state.council;
      if (council.stage === "vote") {
        const voter = C.getCouncilVoter(state);
        if (voter !== null && state.players[voter].isHuman) {
          if (!ui.modal || ui.modal.type !== "councilVote" || ui.modal.voter !== voter) {
            ui.modal = { type: "councilVote", voter };
            renderModal();
          }
          return;
        }
      } else if (council.stage === "tie") {
        if (state.players[state.firstPlayer].isHuman) {
          if (!ui.modal || ui.modal.type !== "councilTie") {
            ui.modal = { type: "councilTie" };
            renderModal();
          }
          return;
        }
      } else if (council.stage === "result") {
        if (!ui.modal || ui.modal.type !== "councilResult") {
          ui.modal = { type: "councilResult" };
          renderModal();
        }
        return;
      }
    }
    if (state.phase === "play" && state.pending && state.pending.type === "tradeOffer") {
      if (state.players[state.pending.to].isHuman) {
        if (!ui.modal || ui.modal.type !== "tradeOffer") {
          ui.modal = { type: "tradeOffer" };
          renderModal();
        }
        return;
      }
    }
    if (ui.modal && AUTO_MODAL_TYPES.includes(ui.modal.type)) {
      ui.modal = null;
      renderModal();
    }
  }

  function closeModal() {
    if (!ui.modal || !isClosableModal(ui.modal.type)) return;
    ui.modal = null;
    renderModal();
    scheduleAI();
  }

  function openUserModal(modal) {
    ui.modal = modal;
    renderModal();
    scheduleAI(); // clears any pending computer timer while the dialog is open
  }

  function openNewGameModal() {
    const count = state ? state.playerCount : 4;
    const existingHumans = state ? state.players.map(p => p.isHuman) : [true, false, false, false];
    const humans = Array.from({ length: count }, (_, i) => i < existingHumans.length ? existingHumans[i] : i === 0);
    ui.setupDraft = { count, humans, firstPlayer: 0 };
    openUserModal({ type: "newgame" });
  }

  function renderNewGameModal() {
    const draft = ui.setupDraft || { count: 4, humans: [true, false, false, false], firstPlayer: 0 };
    const countButtons = [4, 5, 6].map(n =>
      `<button class="seg-btn${n === draft.count ? " is-selected" : ""}" type="button" data-action="setup-count" data-count="${n}" aria-pressed="${n === draft.count}">${n} players</button>`
    ).join("");
    const seats = draft.humans.map((human, i) => {
      const color = C.COLORS[i];
      return `<div class="seat-row">
        <span class="seat-swatch" style="background:${color.color}" aria-hidden="true"></span>
        <span class="seat-name">${escapeHtml(color.name)}</span>
        <button class="seat-toggle${human ? "" : " is-computer"}" type="button" data-action="toggle-seat" data-seat="${i}" aria-label="${color.name}: ${human ? "Human" : "Computer"}; click to switch">
          <span aria-hidden="true">${human ? "🧑" : "🤖"}</span>${human ? "Human" : "Computer"}
        </button>
      </div>`;
    }).join("");
    const crownOptions = Array.from({ length: draft.count }, (_, i) =>
      `<option value="${i}"${i === draft.firstPlayer ? " selected" : ""}>${escapeHtml(C.COLORS[i].name)}</option>`
    ).join("");
    const allComputer = draft.humans.every(human => !human);
    return wrapModal({
      size: "modal-md",
      kicker: "A new reign",
      title: "Shape the next Crownward",
      body: `
        <p class="modal-intro">Take your place at the table. Toggle any seat to Computer for a solo reign, or keep several seats Human for pass-and-play on this device. The First Player Crown starts the clockwise setup and the first turn.</p>
        <div class="form-group"><span class="form-label">Players</span><div class="segmented" role="group" aria-label="Player count">${countButtons}</div></div>
        <div class="form-group"><span class="form-label">The Royal Seats</span><div class="seat-list">${seats}</div></div>
        <div class="form-group"><label class="form-label" for="new-crown">First Player Crown</label>
          <div class="crown-field"><select class="select-input" id="new-crown">${crownOptions}</select><span class="modal-note">Setup begins clockwise from the Crown holder.${allComputer ? " All seats are computers, so this game will play itself." : ""}</span></div>
        </div>
        <p class="modal-note" style="margin-top:0.8rem;">Starting a new game replaces the realm currently saved in this browser.</p>`,
      footer: `<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-primary" type="button" data-action="start-new-game">Found the realm <span aria-hidden="true">→</span></button>`
    });
  }

  function renderHelpModal() {
    const costRows = C.BUILD_KINDS.map(kind => {
      const cost = C.BASE_COSTS[kind];
      return `<li><strong>${C.STRUCTURE_NAMES[kind]}:</strong> ${RES.filter(r => cost[r]).map(r => `${cost[r]} ${C.RESOURCE_META[r].name}`).join(", ")}</li>`;
    }).join("");
    return wrapModal({
      size: "modal-help",
      kicker: "The traveler’s guide",
      title: "How to rule a realm",
      body: `
        <p class="modal-intro">Crownward is played over 12 rounds in three Ages. Each round every player takes one turn of two actions, starting with the First Player Crown and continuing clockwise. After Round 4, Round 8, and Round 12, the realm pauses for scoring.</p>
        <div class="help-sections">
          <article class="help-card">
            <h3>🎯 The Crownward</h3>
            <p>The player with the highest total Prestige after final Coronation wins. If tied, compare remaining Coins, then Towns and Keeps. If still tied, the Crownward is shared.</p>
            <p>Prestige comes from building, Charters, three Feasts, and the winning Council Bonus Tile.</p>
          </article>
          <article class="help-card">
            <h3>♟ Your two actions</h3>
            <ul>
              <li><strong>Harvest (once per turn):</strong> up to 3 of your settlements produce from their terrain. Goldpeak outputs are chosen individually.</li>
              <li><strong>Build:</strong> place a Road or Village, upgrade a Village to a Town or a Town to a Keep, or raise a Grand Wonder.</li>
              <li><strong>Tax:</strong> take 2 Coins (3 under <em>Royal Taxation</em>).</li>
              <li><strong>Trade:</strong> give the Bank 2 Coins for one basic good, or offer a bundle trade to one rival.</li>
            </ul>
          </article>
          <article class="help-card">
            <h3>🧱 The five structures</h3>
            <ul>${costRows}</ul>
            <p>Need a basic good you lack? Pay 2 Coins for each missing Grain, Timber, or Stone unit when building. There is no hand limit.</p>
          </article>
          <article class="help-card">
            <h3>🗺 Reading the map</h3>
            <p><strong>V / T / K</strong> are Villages, Towns, and Keeps. A gold <strong>★</strong> marks a Grand Wonder, either on a Keep or on a Crown Citadel. Colored lines are Roads along hex sides. A <strong>?</strong> badge is a face-down Ruins Discovery.</p>
            <p>When you build, legal hexes or sides glow on the map. Click a highlighted target to place. Settlements link to your network through adjacent hexes and Roads; Roads link at shared corners.</p>
          </article>
          <article class="help-card">
            <h3>📜 Charters &amp; the Council</h3>
            <p>On your own turn you may claim any eligible face-up Royal Charter for free. Claims can be made before, between, or after your actions. <em>Crown Treasury</em> is special: claim it only at the end of your turn.</p>
            <p>After the Age II Feast, every player casts one secret vote between two Bonus Tiles. The winner becomes an extra final-scoring rule.</p>
          </article>
          <article class="help-card">
            <h3>♛ The three Feasts</h3>
            <ul>
              <li><strong>Age I:</strong> +2 VP per distinct terrain type you occupy (max 10); +3 VP to each Road leader.</li>
              <li><strong>Age II:</strong> +3 VP per Town or Keep; each Crown Citadel awards +5 to its controller (or to borderers if uncontrolled) and +2 to other borderers.</li>
              <li><strong>Final:</strong> +4 VP per Keep, +2 VP per occupied hex in your largest connected kingdom, Charter leader awards, and the Council Bonus.</li>
            </ul>
          </article>
        </div>
        <div class="help-controls">
          <span><span class="kbd">Click</span> highlighted hexes and sides</span>
          <span><span class="kbd">Esc</span> closes optional dialogs</span>
          <span>AI turns pause while a dialog is open</span>
          <span>Progress autosaves in this browser</span>
        </div>`,
      footer: `<button class="btn btn-primary" type="button" data-action="close-modal">Return to the realm</button>`
    });
  }

  function renderHarvestModal() {
    const player = state.players[state.activePlayer];
    const settlements = C.getSettlements(state, player.id);
    const rows = settlements.map(settlement => {
      const info = C.getHarvestInfo(state, player.id, settlement.hexId);
      const meta = C.TERRAIN_META[info.terrain];
      const textColor = info.terrain === "forest" || info.terrain === "river" ? "#fff8ea" : "#2b2218";
      const fixedChips = RES.filter(r => info.fixed[r] > 0).map(r => resChip(r, info.fixed[r])).join("");
      const choiceChip = info.goldChoices > 0 ? `<span class="res-chip muted-chip">＋ ${info.goldChoices} chosen output${info.goldChoices === 1 ? "" : "s"}</span>` : "";
      let outputs = "";
      if (info.goldChoices > 0) {
        outputs = `<div class="gold-outputs">${Array.from({ length: info.goldChoices }, (_, i) =>
          `<label class="gold-output-group">Output ${i + 1}
            <select class="output-select gold-output" data-choice-for="${settlement.hexId}" aria-label="${meta.name} output ${i + 1}">
              <option value="coin">🪙 Coin</option><option value="grain">🌾 Grain</option><option value="timber">🪵 Timber</option><option value="stone">🪨 Stone</option>
            </select>
          </label>`
        ).join("")}</div>`;
      }
      return `<div class="harvest-row${info.terrain === "ruins" ? " is-ruin" : ""}" data-harvest-hex="${settlement.hexId}">
        <input class="harvest-check" type="checkbox" value="${settlement.hexId}" aria-label="Select ${C.STRUCTURE_NAMES[info.settlement]} on ${meta.name} for Harvest" />
        <span class="harvest-info">
          <span class="harvest-title"><span class="terrain-mini" style="background:${meta.fill};color:${textColor}" aria-hidden="true">${meta.glyph}</span>${C.STRUCTURE_NAMES[info.settlement]} on ${meta.name}</span>
          <span class="harvest-prod">${fixedChips}${choiceChip || (!fixedChips ? `<span class="muted tiny">No Harvest output</span>` : "")}</span>
          ${info.terrain === "ruins" ? `<span class="harvest-note">Ruins produce nothing, even with a settlement.</span>` : ""}
          ${info.terrain === "gold" ? `<span class="harvest-note">For each output choose Coin or a basic good. Choices may differ.</span>` : ""}
          ${outputs}
        </span>
      </div>`;
    }).join("");
    const decree = C.DECREE_BY_ID[state.activeDecree];
    return wrapModal({
      size: "modal-md",
      kicker: `${player.name} · Harvest`,
      title: "Bring in the yield",
      body: `<p class="modal-intro">Choose up to three settlements. Each produces its full yield, including any active Decree bonus. Goldpeak choices are made before the Harvest resolves.</p>
        <div class="harvest-list">${rows || `<p class="modal-note">You have no settlements to harvest.</p>`}</div>
        <div class="harvest-selection"><span>Selected</span><span class="selection-count" id="harvest-selected-count">0</span><span>/ 3 settlements</span><span style="margin-left:auto">Decree in force: <strong>${escapeHtml(decree.name)}</strong></span></div>`,
      footer: `<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button><button class="btn btn-gold" type="button" data-action="harvest-submit">Harvest selected</button>`
    });
  }

  function renderBuildModal() {
    const buildUi = {
      road: { icon: "🛤️", note: "Extend your network along any unused hex side, including a boundary side." },
      village: { icon: "🏡", note: "Found on a linked empty hex. A Ruins Village claims its Discovery Token." },
      town: { icon: "🏘️", note: "Upgrade one of your Villages. Towns produce 2 outputs and earn Market Toll." },
      keep: { icon: "🏰", note: "Upgrade one of your Towns. Gain +4 VP now, again at the Age II Feast, and again at Coronation." },
      wonder: { icon: "🗿", note: "Once per player — atop your Keep or on a linked Crown Citadel. Gain +10 VP and one-time adjacency VP." }
    };
    const options = C.BUILD_KINDS.map(kind => {
      const info = buildUi[kind];
      const cost = C.getBuildCost(state, kind);
      const targets = C.getBuildTargets(state, state.activePlayer, kind);
      const plan = C.getPaymentPlan(state, state.activePlayer, kind);
      const available = targets.length > 0 && plan.ok;
      let note = targets.length === 0 ? "No legal placement" : !plan.ok ? "Not enough resources" : `${targets.length} legal target${targets.length === 1 ? "" : "s"}`;
      return `<button class="build-option" type="button" data-action="build-kind" data-kind="${kind}" ${available ? "" : "disabled"}>
        <span class="build-icon" aria-hidden="true">${info.icon}</span>
        <span class="build-copy">
          <span class="build-name">${C.STRUCTURE_NAMES[kind]}</span>
          <span class="build-note">${info.note}</span>
          <span class="build-cost cost-line">${costHtml(cost)}</span>
          <span class="build-target-note${available ? "" : " is-unavailable"}">${note}</span>
        </span>
      </button>`;
    }).join("");
    return wrapModal({
      size: "modal-lg",
      kicker: `${state.players[state.activePlayer].name} · Build`,
      title: "Raise a structure",
      body: `<p class="modal-intro">Choose what to build. Costs already include the round’s Decree. Missing basic goods are paid for automatically with 2 Coins each. After choosing, click a highlighted target on the map.</p>
        <div class="build-grid">${options}</div>
        <p class="modal-note" style="margin-top:0.75rem;">One Build action places or upgrades one structure. A Village built with your first action can be upgraded with your second.</p>`,
      footer: `<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button>`
    });
  }

  function ensureTradeTarget() {
    const others = state.players.filter(p => p.id !== state.activePlayer).map(p => p.id);
    if (!others.includes(ui.tradeTarget)) ui.tradeTarget = others[0];
  }

  function renderTradeModal() {
    const you = state.players[state.activePlayer];
    ensureTradeTarget();
    const tabs = `<div class="trade-tabs" role="tablist" aria-label="Trade type">
      <button class="trade-tab${ui.tradeTab === "bank" ? " is-selected" : ""}" type="button" role="tab" aria-selected="${ui.tradeTab === "bank"}" data-action="trade-tab" data-tab="bank">Bank Trade</button>
      <button class="trade-tab${ui.tradeTab === "player" ? " is-selected" : ""}" type="button" role="tab" aria-selected="${ui.tradeTab === "player"}" data-action="trade-tab" data-tab="player">Offer to a Rival</button>
    </div>`;
    let body = "";
    let footer = `<button class="btn btn-ghost" type="button" data-action="close-modal">Cancel</button>`;
    if (ui.tradeTab === "bank") {
      const rate = state.activeDecree === "merchants_fair" ? 1 : 2;
      const canPay = you.resources.coin >= rate;
      body = `<p class="modal-intro">The Bank exchanges basic goods for Coins. Give <strong>${rate} Coin${rate === 1 ? "" : "s"}</strong> and receive one Grain, Timber, or Stone. A Bank Trade uses one action.</p>
        <div class="trade-bank-grid">${C.GOODS.map(good => {
          const meta = C.RESOURCE_META[good];
          return `<button class="bank-option" type="button" data-action="trade-bank" data-good="${good}" ${canPay ? "" : "disabled"}>
            <span class="bank-icon" aria-hidden="true">${meta.icon}</span><span class="bank-name">1 ${meta.name}</span><span class="bank-cost">Give ${rate} Coin${rate === 1 ? "" : "s"}</span>
          </button>`;
        }).join("")}</div>
        <p class="modal-note" style="margin-top:0.7rem;">You hold ${you.resources.coin} Coin${you.resources.coin === 1 ? "" : "s"}. A Bank Trade never buys goods from you, and is different from Coin substitution when paying a build cost.</p>`;
    } else {
      const target = state.players[ui.tradeTarget];
      const targetOptions = state.players.filter(p => p.id !== you.id).map(p =>
        `<option value="${p.id}"${p.id === target.id ? " selected" : ""}>${escapeHtml(p.name)}${p.isHuman ? " (Human)" : " (Computer)"}</option>`
      ).join("");
      const inputRows = (prefix, player, emphasize) => RES.map(r => {
        const meta = C.RESOURCE_META[r];
        return `<div class="trade-row">
          <label for="${prefix}-${r}"><input class="qty-input" type="number" id="${prefix}-${r}" min="0" max="${player.resources[r]}" value="0" inputmode="numeric" /> <span aria-hidden="true">${meta.icon}</span> ${meta.name}</label>
          <span class="trade-have">${emphasize ? "You hold" : "They hold"} ${player.resources[r]}</span>
        </div>`;
      }).join("");
      body = `<p class="modal-intro">Offer one rival any non-empty bundle of basic goods and Coins in exchange for another non-empty bundle. The partner spends no action; you spend one action only if they accept.</p>
        <div class="trade-recipient"><label for="trade-to">Trade with</label><select class="select-input" id="trade-to">${targetOptions}</select><span class="modal-note">Both bundles must contain at least one item.</span></div>
        <div class="trade-exchange">
          <div class="trade-side is-you"><div class="trade-side-title">You give</div><div class="trade-side-sub">${escapeHtml(you.name)}’s offer</div>${inputRows("give", you, true)}</div>
          <div class="trade-arrow" aria-hidden="true">⇄</div>
          <div class="trade-side is-them"><div class="trade-side-title">You receive</div><div class="trade-side-sub">From ${escapeHtml(target.name)}</div>${inputRows("wanted", target, false)}</div>
        </div>
        <p class="modal-note" style="margin-top:0.55rem;">A declined offer costs nothing. The offer is binding only after both players agree to this exact exchange.</p>`;
      footer += `<button class="btn btn-gold" type="button" data-action="propose-trade">Send trade offer</button>`;
    }
    return wrapModal({
      size: "modal-lg",
      kicker: `${you.name} · Trade`,
      title: "Weigh the scales",
      body: tabs + body,
      footer
    });
  }

  function renderTradeOfferModal() {
    const offer = state.pending;
    const from = state.players[offer.from];
    const to = state.players[offer.to];
    return wrapModal({
      size: "modal-sm",
      closable: false,
      kicker: "Trade offer",
      title: `${escapeHtml(to.name)}, accept this bargain?`,
      body: `<p class="modal-intro"><strong>${escapeHtml(from.name)}</strong> offers an immediate exchange. If you accept, the bundles swap at once. This uses one of ${escapeHtml(from.name)}’s actions, not one of yours.</p>
        <div class="offer-boxes">
          <div class="offer-box is-in"><p class="offer-label">You receive</p>${bundleChips(offer.give)}</div>
          <div class="offer-box is-out"><p class="offer-label">You give</p>${bundleChips(offer.wanted)}</div>
        </div>`,
      footer: `<button class="btn btn-ghost" type="button" data-action="trade-reject">Decline</button><button class="btn btn-gold" type="button" data-action="trade-accept">Accept exchange</button>`
    });
  }

  function councilChoiceButton(tileId, actionName, extra) {
    const tile = C.BONUS_BY_ID[tileId];
    return `<button class="council-choice${extra && extra.winner ? " is-winner" : ""}" type="button" data-action="${actionName}" data-tile="${tileId}">
      <span class="council-icon" aria-hidden="true">${tile.icon}</span>
      <span class="council-copy">
        <span class="council-name">${escapeHtml(tile.name)}</span>
        <span class="council-text">${escapeHtml(tile.text)}</span>
        ${extra && extra.tally ? `<span class="council-tally"><span class="tally-badge${extra.winner ? " is-winner" : ""}">${extra.tally} vote${extra.tally === 1 ? "" : "s"}</span>${extra.winner ? `<span class="tally-badge is-winner">Winning tile</span>` : ""}</span>` : ""}
      </span>
    </button>`;
  }

  function renderCouncilVoteModal() {
    const council = state.council;
    const voter = C.getCouncilVoter(state);
    const p = state.players[voter];
    const progress = Array.from({ length: state.playerCount }, (_, i) => `<i class="${i < council.index ? "is-done" : ""}"></i>`).join("");
    return wrapModal({
      size: "modal-md",
      closable: false,
      kicker: `Royal Council · Secret ballot ${council.index + 1} of ${state.playerCount}`,
      title: `Pass the seal to ${escapeHtml(p.name)}`,
      body: `<p class="modal-intro">${escapeHtml(p.name)}, choose one of the two revealed Bonus Tiles. Your ballot stays secret until every player has voted. The winner scores for every player at final Coronation.</p>
        <div class="council-progress" aria-hidden="true">${progress}</div>
        <div class="council-choice-grid">${council.tiles.map(id => councilChoiceButton(id, "council-vote")).join("")}</div>`,
      footer: ""
    });
  }

  function renderCouncilTieModal() {
    const council = state.council;
    const p = state.players[state.firstPlayer];
    const tally = council.tally || {};
    return wrapModal({
      size: "modal-md",
      closable: false,
      kicker: "Royal Council · The vote is tied",
      title: `${escapeHtml(p.name)}, break the tie`,
      body: `<p class="modal-intro">The secret ballots are tied ${tally[council.tiles[0]]}–${tally[council.tiles[1]]}. As First Player for Round 9, ${escapeHtml(p.name)} chooses which of the two revealed tiles becomes the winning Council Bonus.</p>
        <div class="council-choice-grid">${council.tiles.map(id => councilChoiceButton(id, "council-tie", { tally: tally[id] || 0 })).join("")}</div>`,
      footer: ""
    });
  }

  function renderCouncilResultModal() {
    const council = state.council;
    const tally = council.tally || {};
    const winner = C.BONUS_BY_ID[council.winner];
    return wrapModal({
      size: "modal-md",
      closable: false,
      kicker: "Royal Council · Decision",
      title: "The Council has spoken",
      body: `<p class="modal-intro"><strong>${escapeHtml(winner.name)}</strong> wins the Council’s favour and becomes an extra scoring rule at final Coronation.</p>
        <div class="council-choice-grid">${council.tiles.map(id => {
          const tile = C.BONUS_BY_ID[id];
          const votes = tally[id] || 0;
          const isWinner = id === council.winner;
          return `<div class="council-choice${isWinner ? " is-winner" : ""}">
            <span class="council-icon" aria-hidden="true">${tile.icon}</span>
            <span class="council-copy"><span class="council-name">${escapeHtml(tile.name)}</span><span class="council-text">${escapeHtml(tile.text)}</span><span class="council-tally"><span class="tally-badge${isWinner ? " is-winner" : ""}">${votes} vote${votes === 1 ? "" : "s"}</span>${isWinner ? `<span class="tally-badge is-winner">Winning tile</span>` : ""}</span></span>
          </div>`;
        }).join("")}</div>
        <p class="council-result-note">The score printed on ${escapeHtml(winner.name)} will be added at final Coronation. Return the voting tokens to the box and begin Round 9 of Age III.</p>`,
      footer: `<button class="btn btn-primary" type="button" data-action="council-continue">Begin Age III <span aria-hidden="true">→</span></button>`
    });
  }

  function renderGameoverModal() {
    const sorted = state.players.slice().sort((a, b) =>
      b.vp - a.vp ||
      b.resources.coin - a.resources.coin ||
      C.townAndKeepCount(state, b.id) - C.townAndKeepCount(state, a.id)
    );
    const winners = state.winners.map(id => state.players[id]);
    const winnerNames = winners.map(p => p.name).join(" & ");
    const bonus = state.council && state.council.winner ? C.BONUS_BY_ID[state.council.winner].name : null;
    const rows = sorted.map((p, index) => {
      const light = p.colorId === "amber" || p.colorId === "ivory";
      const isWinner = state.winners.includes(p.id);
      return `<div class="standing-row${isWinner ? " is-winner" : ""}">
        <span class="standing-rank">${index + 1}</span>
        <span class="player-swatch${light ? " is-light" : ""}" style="background:${p.color};color:${p.ink}" aria-hidden="true">${escapeHtml(p.name.slice(0, 1))}</span>
        <span style="min-width:0;flex:1"><span class="standing-name">${escapeHtml(p.name)}${isWinner ? " ♛" : ""}</span><span class="standing-detail"> · ${p.resources.coin} Coins · ${C.townAndKeepCount(state, p.id)} Towns &amp; Keeps · ${p.charters.length} Charter${p.charters.length === 1 ? "" : "s"}</span></span>
        <span class="standing-vp">${p.vp} VP</span>
      </div>`;
    }).join("");
    return wrapModal({
      size: "modal-lg",
      kicker: "Final Coronation",
      title: state.winners.length > 1 ? "A shared Crownward" : "A Crownward is won",
      body: `<div class="winner-banner"><strong>${escapeHtml(winnerNames)}</strong><span>${winners[0].vp} Prestige · ${winners.length > 1 ? "equal after every tie-breaker" : "highest Prestige in the realm"}${bonus ? ` · Council bonus: ${escapeHtml(bonus)}` : ""}</span></div>
        <p class="modal-note">Standings after all Feasts, Charters, and the Royal Council’s chosen Bonus Tile:</p>
        <div class="standings">${rows}</div>
        <p class="modal-note" style="margin-top:0.65rem;">Ties were broken, in order, by remaining Coins, then Towns and Keeps. The board remains behind this dialog if you want to inspect the finished realm.</p>`,
      footer: `<button class="btn btn-ghost" type="button" data-action="close-modal">Inspect the board</button><button class="btn btn-primary" type="button" data-action="open-new-game">Begin a new reign</button>`
    });
  }

  function bindModalInputs() {
    const root = $("#modal-root");
    if (ui.modal && ui.modal.type === "harvest") {
      const counter = $("#harvest-selected-count");
      const boxes = $$(".harvest-check", root);
      const update = () => {
        const count = boxes.filter(box => box.checked).length;
        if (counter) {
          counter.textContent = String(count);
          counter.classList.toggle("is-over", count > 3);
        }
      };
      boxes.forEach(box => box.addEventListener("change", update));
      $$(".harvest-row", root).forEach(row => row.addEventListener("click", event => {
        if (event.target.closest("input, select, option")) return;
        const box = $(".harvest-check", row);
        if (!box) return;
        box.checked = !box.checked;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      }));
      update();
    }
    if (ui.modal && ui.modal.type === "newgame") {
      const select = $("#new-crown", root);
      if (select) select.addEventListener("change", event => {
        if (ui.setupDraft) ui.setupDraft.firstPlayer = Number(event.target.value);
      });
    }
    if (ui.modal && ui.modal.type === "trade") {
      const select = $("#trade-to", root);
      if (select) select.addEventListener("change", event => {
        ui.tradeTarget = Number(event.target.value);
        renderModal();
      });
    }
  }

  // -------------------------------------------------------------------------
  // Engine action adapters
  // -------------------------------------------------------------------------

  function performBuild(kind, targetId) {
    try {
      const result = C.actBuild(state, ui.buildActor, kind, targetId);
      ui.buildKind = null;
      ui.buildActor = null;
      afterChange();
      if (result && result.pending) showToast("Discovery: Surveyor’s Charter — place your free Road on a highlighted side.", "success", 4200);
    } catch (error) {
      showToast(error.message, "error", 4200);
    }
  }

  function handleBoardClick(event) {
    if (!state) return;
    const edgeNode = event.target.closest("[data-edge]");
    if (edgeNode) {
      handleEdgeTarget(edgeNode.getAttribute("data-edge"));
      return;
    }
    const hexNode = event.target.closest("[data-hex]");
    if (hexNode) handleHexTarget(hexNode.getAttribute("data-hex"));
  }

  function handleHexTarget(hexId) {
    if (!state) return;
    if (state.phase === "setup") {
      const playerId = C.getSetupPlayer(state);
      if (playerId === null || !state.players[playerId].isHuman) return;
      if (!C.legalSetupHexes(state).includes(hexId)) {
        showToast("Choose an unoccupied outer-ring Meadow, Forest, or Hills hex.", "error");
        return;
      }
      ui.setupHex = hexId;
      renderAll();
      return;
    }
    if (state.phase === "play" && state.players[state.activePlayer].isHuman && ui.buildKind && ui.buildKind !== "road") {
      const legal = C.getBuildTargets(state, state.activePlayer, ui.buildKind);
      if (!legal.includes(hexId)) {
        showToast("That hex is not a legal target for this build.", "error");
        return;
      }
      performBuild(ui.buildKind, hexId);
    }
  }

  function handleEdgeTarget(edgeId) {
    if (!state) return;
    if (state.phase === "setup") {
      const playerId = C.getSetupPlayer(state);
      if (playerId === null || !state.players[playerId].isHuman) return;
      if (!ui.setupHex || !C.legalSetupEdges(state, ui.setupHex).includes(edgeId)) {
        showToast("Choose a highlighted unused side of your starting Village hex.", "error");
        return;
      }
      try {
        C.setupPlace(state, playerId, ui.setupHex, edgeId);
        ui.setupHex = null;
        afterChange();
      } catch (error) {
        showToast(error.message, "error");
      }
      return;
    }
    if (state.pending && state.pending.type === "discoveryRoad") {
      if (!state.players[state.pending.player].isHuman) return;
      if (!state.pending.options.includes(edgeId)) return;
      try {
        C.resolveDiscoveryRoad(state, state.pending.player, edgeId);
        afterChange();
      } catch (error) {
        showToast(error.message, "error");
      }
      return;
    }
    if (state.phase === "play" && state.players[state.activePlayer].isHuman && ui.buildKind === "road") {
      const legal = C.getBuildTargets(state, state.activePlayer, "road");
      if (!legal.includes(edgeId)) {
        showToast("That hex side is not a legal target for your Road.", "error");
        return;
      }
      performBuild("road", edgeId);
    }
  }

  function submitHarvest() {
    const root = $("#modal-root");
    const rows = $$(".harvest-row", root);
    const picks = [];
    for (const row of rows) {
      const checkbox = $(".harvest-check", row);
      if (!checkbox || !checkbox.checked) continue;
      const outputs = $$(".gold-output", row).map(select => select.value);
      picks.push({ hexId: row.getAttribute("data-harvest-hex"), outputs });
    }
    if (picks.length === 0) {
      showToast("Select at least one settlement to Harvest.", "error");
      return;
    }
    if (picks.length > 3) {
      showToast("Harvest may select at most three settlements.", "error");
      return;
    }
    try {
      C.actHarvest(state, state.activePlayer, picks);
      ui.modal = null;
      renderModal();
      afterChange();
    } catch (error) {
      showToast(error.message, "error", 4200);
    }
  }

  function startNewGame() {
    const draft = ui.setupDraft;
    if (!draft) return;
    const select = $("#new-crown");
    const first = select ? Number(select.value) : draft.firstPlayer;
    try {
      const seed = ((Date.now() ^ ((Math.random() * 0xFFFFFFFF) >>> 0)) >>> 0);
      state = C.newGame({ playerCount: draft.count, humans: draft.humans.slice(0, draft.count), firstPlayer: first, seed });
      resetTransientUi();
      renderModal();
      afterChange();
      showToast(`A new ${draft.count}-player realm rises. Your starting Village awaits.`, "success", 4200);
    } catch (error) {
      showToast(error.message, "error");
    }
  }

  function handleAction(action, button) {
    const data = button.dataset;
    switch (action) {
      case "open-help":
        openUserModal({ type: "help" });
        return;
      case "open-new-game":
        openNewGameModal();
        return;
      case "close-modal":
        closeModal();
        return;
      case "setup-count": {
        const count = Number(data.count);
        const draft = ui.setupDraft;
        if (!draft || ![4, 5, 6].includes(count)) return;
        const previous = draft.humans;
        draft.count = count;
        draft.humans = Array.from({ length: count }, (_, i) => i < previous.length ? previous[i] : false);
        draft.firstPlayer = Math.min(draft.firstPlayer, count - 1);
        renderModal();
        return;
      }
      case "toggle-seat": {
        const seat = Number(data.seat);
        if (!ui.setupDraft || !Number.isInteger(seat) || seat < 0 || seat >= ui.setupDraft.count) return;
        ui.setupDraft.humans[seat] = !ui.setupDraft.humans[seat];
        renderModal();
        return;
      }
      case "start-new-game":
        startNewGame();
        return;
      case "auto-setup":
        if (state.phase === "setup" && state.players[C.getSetupPlayer(state)].isHuman) {
          AI.setupStep(state);
          ui.setupHex = null;
          afterChange();
        }
        return;
      case "open-harvest":
        if (state.phase === "play" && state.players[state.activePlayer].isHuman && !state.harvestUsed && state.actionsLeft > 0 && !state.pending && !ui.buildKind) {
          openUserModal({ type: "harvest" });
        }
        return;
      case "harvest-submit":
        submitHarvest();
        return;
      case "open-build":
        if (state.phase === "play" && state.players[state.activePlayer].isHuman && state.actionsLeft > 0 && !state.pending && !ui.buildKind) {
          openUserModal({ type: "build" });
        }
        return;
      case "build-kind": {
        if (state.phase !== "play" || !state.players[state.activePlayer].isHuman || state.actionsLeft <= 0 || state.pending || ui.buildKind) return;
        const kind = data.kind;
        if (!C.BUILD_KINDS.includes(kind)) return;
        const plan = C.getPaymentPlan(state, state.activePlayer, kind);
        const targets = C.getBuildTargets(state, state.activePlayer, kind);
        if (!plan.ok || targets.length === 0) return;
        ui.buildKind = kind;
        ui.buildActor = state.activePlayer;
        ui.modal = null;
        renderModal();
        renderAll();
        scheduleAI();
        return;
      }
      case "cancel-build":
        ui.buildKind = null;
        ui.buildActor = null;
        renderAll();
        return;
      case "claim-charter":
        try {
          const slot = Number(data.slot);
          const result = C.claimCharter(state, state.activePlayer, slot);
          afterChange();
          showToast(`${result.card.name} claimed: +${result.card.vp} VP${state.activeDecree === "patent_of_nobility" ? " + 1 Patent VP" : ""}.`, "success", 3600);
        } catch (error) {
          showToast(error.message, "error", 4200);
        }
        return;
      case "tax":
        try {
          const result = C.actTax(state, state.activePlayer);
          afterChange();
          showToast(`Tax collected: +${result.amount} Coins.`, "success", 2500);
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      case "open-trade":
        if (state.phase === "play" && state.players[state.activePlayer].isHuman && state.actionsLeft > 0 && !state.pending && !ui.buildKind) {
          ui.tradeTab = "bank";
          ensureTradeTarget();
          openUserModal({ type: "trade" });
        }
        return;
      case "trade-tab":
        if (data.tab === "bank" || data.tab === "player") {
          ui.tradeTab = data.tab;
          ensureTradeTarget();
          renderModal();
        }
        return;
      case "trade-bank":
        try {
          C.actBankTrade(state, state.activePlayer, data.good);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      case "propose-trade": {
        const give = {};
        const wanted = {};
        for (const r of RES) {
          const giveInput = $(`#give-${r}`, $("#modal-root"));
          const wantedInput = $(`#wanted-${r}`, $("#modal-root"));
          give[r] = giveInput ? Number(giveInput.value) : 0;
          wanted[r] = wantedInput ? Number(wantedInput.value) : 0;
        }
        try {
          C.proposePlayerTrade(state, state.activePlayer, ui.tradeTarget, give, wanted);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error", 4200);
        }
        return;
      }
      case "trade-accept":
        try {
          C.acceptTrade(state, state.pending.to);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      case "trade-reject":
        try {
          C.rejectTrade(state, state.pending.to);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      case "council-vote": {
        const voter = C.getCouncilVoter(state);
        if (voter === null) return;
        try {
          C.castCouncilVote(state, voter, data.tile);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      }
      case "council-tie":
        try {
          C.resolveCouncilTie(state, state.firstPlayer, data.tile);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      case "council-continue":
        try {
          C.completeCouncil(state);
          ui.modal = null;
          renderModal();
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      case "end-turn":
        try {
          C.endTurn(state, state.activePlayer);
          ui.buildKind = null;
          afterChange();
        } catch (error) {
          showToast(error.message, "error");
        }
        return;
      default:
        return;
    }
  }

  function bindEvents() {
    document.addEventListener("click", event => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      if (button.disabled) return;
      event.preventDefault();
      handleAction(button.getAttribute("data-action"), button);
    });
    $("#board").addEventListener("click", handleBoardClick);
    $("#modal-root").addEventListener("click", event => {
      if (event.target.classList && event.target.classList.contains("modal-backdrop") && ui.modal && isClosableModal(ui.modal.type)) {
        closeModal();
      }
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape" && ui.modal && isClosableModal(ui.modal.type)) {
        event.preventDefault();
        closeModal();
      }
    });
    window.addEventListener("beforeunload", () => {
      if (state) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (error) { /* ignore */ }
      }
    });
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------

  function init() {
    bindEvents();
    const saved = loadSavedState();
    if (saved) {
      state = saved;
      showToast("Welcome back — your saved realm has been restored.", "success", 3200);
    } else {
      state = makeDefaultGame();
    }
    resetTransientUi();
    renderAll();
    renderModal();
    syncStateModal();
    scheduleAI();
    if (!saved) saveState();
  }

  init();

})();
