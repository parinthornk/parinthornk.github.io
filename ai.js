/*
 * Crownward heuristic computer opponents.
 * Each aiStep() performs one atomic engine action; the UI calls it on a timer
 * and the test suite calls it in a loop until every game is complete.
 */
(function (root, factory) {
  const C = (typeof module === "object" && module.exports) ? require("./game.js") : root.Crownward;
  const api = factory(C);
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.CrownwardAI = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (C) {
  "use strict";

  const TERRAIN_START_VALUE = { meadow: 11, forest: 12, hills: 15 };
  const TERRAIN_BUILD_VALUE = { meadow: 18, forest: 19, hills: 23, river: 15, gold: 27, ruins: 20, citadel: 0 };
  const WEIGHTS = { grain: 1.0, timber: 1.2, stone: 1.5, coin: 0.9 };

  function ownRoads(state, playerId) {
    return C.getPlayerEdges(state, playerId);
  }

  function edgeLookup(state) {
    return Object.fromEntries(state.board.edges.map(e => [e.id, e]));
  }

  function scoreStartingHex(state, hexId) {
    const hex = state.board.hexes[hexId];
    const neighbors = state.board.neighbors[hexId].filter(Boolean);
    let score = (TERRAIN_START_VALUE[hex.terrain] || 0) * 2;
    score += neighbors.length * 3;
    for (const n of neighbors) {
      const t = state.board.hexes[n].terrain;
      if (t === "gold") score += 5;
      if (t === "ruins") score += 2;
      if (t === "hills" || t === "forest") score += 1;
    }
    return score;
  }

  function chooseStartingHex(state, playerId) {
    const options = C.legalSetupHexes(state);
    let best = null;
    let bestScore = -Infinity;
    for (const hexId of options) {
      // Slight spacing preference keeps computer kingdoms from starting on top of each other.
      let score = scoreStartingHex(state, hexId);
      for (const [id, piece] of Object.entries(state.pieces)) {
        if (piece.owner !== playerId) {
          const dist = Math.max(Math.abs(state.board.hexes[id].q - state.board.hexes[hexId].q),
            Math.abs(state.board.hexes[id].r - state.board.hexes[hexId].r),
            Math.abs(state.board.hexes[id].q + state.board.hexes[id].r - state.board.hexes[hexId].q - state.board.hexes[hexId].r));
          if (dist <= 1) score -= 5;
        }
      }
      if (score > bestScore) { bestScore = score; best = hexId; }
    }
    return best;
  }

  function scoreRoadEdge(state, playerId, edgeId) {
    const edge = edgeLookup(state)[edgeId];
    let score = 0;
    for (const id of edge.hexIds) {
      const h = state.board.hexes[id];
      if (h.terrain === "citadel") score += 7;
      else if (h.terrain === "gold") score += 4;
      else if (h.terrain === "hills") score += 3;
      else if (h.terrain === "forest" || h.terrain === "river") score += 1;
      score += Math.max(0, state.board.maxDist - h.dist) * 1.2;
      if (h.terrain !== "citadel" && !state.pieces[id]) score += 1;
    }
    // Prefer a tiny bit of road-building by players who are pursuing Road-oriented Charters.
    if (state.round <= 4) score += 2;
    if (state.activeDecree === "road_survey") score += 4;
    if (state.activeDecree === "road_tolls") score += 2;
    return score;
  }

  function chooseStartingEdge(state, playerId, hexId) {
    const options = C.legalSetupEdges(state, hexId);
    let best = options[0];
    let bestScore = -Infinity;
    for (const edgeId of options) {
      const score = scoreRoadEdge(state, playerId, edgeId);
      if (score > bestScore) { bestScore = score; best = edgeId; }
    }
    return best;
  }

  function chooseRoadEdge(state, playerId, options) {
    let best = options[0];
    let bestScore = -Infinity;
    for (const edgeId of options) {
      const score = scoreRoadEdge(state, playerId, edgeId);
      if (score > bestScore) { bestScore = score; best = edgeId; }
    }
    return best;
  }

  function chooseGoldOutputs(state, playerId, count) {
    const resources = state.players[playerId].resources;
    const outputs = [];
    for (let i = 0; i < count; i++) {
      let best = "stone";
      let bestScore = -Infinity;
      for (const r of C.RESOURCES) {
        const score = WEIGHTS[r] - resources[r] * 0.035 - outputs.filter(x => x === r).length * 0.08;
        if (score > bestScore) { bestScore = score; best = r; }
      }
      outputs.push(best);
    }
    return outputs;
  }

  function chooseHarvest(state, playerId) {
    const candidates = [];
    for (const [hexId, piece] of Object.entries(state.pieces)) {
      if (piece.owner !== playerId || !piece.settlement) continue;
      const info = C.getHarvestInfo(state, playerId, hexId);
      if (!info) continue;
      const outputs = chooseGoldOutputs(state, playerId, info.goldChoices);
      let value = 0;
      for (const r of C.RESOURCES) value += info.fixed[r] * WEIGHTS[r];
      for (const r of outputs) value += WEIGHTS[r];
      if (value > 0) candidates.push({ hexId, value, outputs });
    }
    candidates.sort((a, b) => b.value - a.value || a.hexId.localeCompare(b.hexId));
    return candidates.slice(0, 3).map(c => ({ hexId: c.hexId, outputs: c.outputs }));
  }

  function scoreVillageTarget(state, playerId, hexId) {
    const h = state.board.hexes[hexId];
    let score = TERRAIN_BUILD_VALUE[h.terrain] || 0;
    if (h.terrain === "ruins" && state.discovery[hexId]) score += 7;
    for (const n of state.board.neighbors[hexId]) {
      if (!n) continue;
      if (state.board.hexes[n].terrain === "citadel") score += 2;
      const piece = state.pieces[n];
      if (piece && piece.owner !== playerId && (piece.settlement === "town" || piece.settlement === "keep")) score -= 2;
      if (piece && piece.owner === playerId) score += 1;
    }
    return score;
  }

  function chooseBuild(state, playerId) {
    const candidates = [];
    for (const kind of C.BUILD_KINDS) {
      const plan = C.getPaymentPlan(state, playerId, kind);
      if (!plan.ok) continue;
      const targets = C.getBuildTargets(state, playerId, kind);
      for (const targetId of targets) {
        let score = 0;
        if (kind === "wonder") score = 130;
        else if (kind === "keep") score = 75;
        else if (kind === "town") score = 45;
        else if (kind === "village") score = scoreVillageTarget(state, playerId, targetId);
        else if (kind === "road") score = 9 + scoreRoadEdge(state, playerId, targetId);
        // Do not burn Coins on a Road substitute when a basic good is actually wanted for the future.
        if (kind === "road" && !(state.players[playerId].resources.timber > 0) && state.activeDecree !== "kings_highway") {
          score -= 8;
        }
        candidates.push({ kind, targetId, score });
      }
    }
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.score - a.score || a.kind.localeCompare(b.kind) || a.targetId.localeCompare(b.targetId));
    const best = candidates[0];
    // Tax is a useful fallback that preserves resources for a larger build next turn.
    if (best.score < 11) return null;
    return best;
  }

  function chooseCouncilTile(state, playerId, tiles) {
    const values = tiles.map(id => ({ id, value: C.scoreBonusTile(state, playerId, id) }));
    values.sort((a, b) => b.value - a.value || (a.id < b.id ? -1 : 1));
    return values[0].id;
  }

  function tradeBundleValue(bundle) {
    return C.RESOURCES.reduce((sum, r) => sum + (bundle[r] || 0) * WEIGHTS[r], 0);
  }

  /**
   * Whether the target player should accept an active player's offer.
   * give = what the target receives; wanted = what the target must hand over.
   */
  function tradeDecision(state, targetId, give, wanted) {
    const receipt = tradeBundleValue(give);
    const payment = tradeBundleValue(wanted);
    // A small margin stops the computer accepting strictly losing trades.
    return receipt >= payment * 0.97;
  }

  function setupStep(state) {
    const playerId = C.getSetupPlayer(state);
    if (playerId === null) return false;
    const hexId = chooseStartingHex(state, playerId);
    const edgeId = chooseStartingEdge(state, playerId, hexId);
    C.setupPlace(state, playerId, hexId, edgeId);
    return true;
  }

  /**
   * Perform one atomic AI move. Returns false when this AI has nothing to do right now.
   */
  function aiStep(state, playerId) {
    if (state.phase === "setup") {
      if (C.getSetupPlayer(state) !== playerId) return false;
      return setupStep(state);
    }
    if (state.phase === "council") {
      if (!state.council) return false;
      if (state.council.stage === "vote") {
        const voter = C.getCouncilVoter(state);
        if (voter === null) return false;
        const tile = chooseCouncilTile(state, voter, state.council.tiles);
        C.castCouncilVote(state, voter, tile);
        return true;
      }
      if (state.council.stage === "tie") {
        const tile = chooseCouncilTile(state, state.firstPlayer, state.council.tiles);
        C.resolveCouncilTie(state, state.firstPlayer, tile);
        return true;
      }
      if (state.council.stage === "result") {
        C.completeCouncil(state);
        return true;
      }
      return false;
    }
    if (state.phase === "gameover") return false;

    if (state.pending) {
      if (state.pending.type === "discoveryRoad" && state.pending.player === playerId) {
        C.resolveDiscoveryRoad(state, playerId, chooseRoadEdge(state, playerId, state.pending.options));
        return true;
      }
      if (state.pending.type === "tradeOffer" && state.pending.to === playerId) {
        const offer = state.pending;
        if (tradeDecision(state, playerId, offer.give, offer.wanted)) C.acceptTrade(state, playerId);
        else C.rejectTrade(state, playerId);
        return true;
      }
      return false;
    }
    if (state.activePlayer !== playerId) return false;

    const claims = C.claimableCharters(state, playerId).sort((a, b) => b.card.vp - a.card.vp);
    if (claims.length) {
      C.claimCharter(state, playerId, claims[0].slot);
      return true;
    }
    if (state.actionsLeft <= 0) {
      C.endTurn(state, playerId);
      return true;
    }
    if (!state.harvestUsed) {
      const picks = chooseHarvest(state, playerId);
      if (picks.length) {
        C.actHarvest(state, playerId, picks);
        return true;
      }
    }
    const build = chooseBuild(state, playerId);
    if (build) {
      C.actBuild(state, playerId, build.kind, build.targetId);
      return true;
    }
    C.actTax(state, playerId);
    return true;
  }

  /**
   * Drive all computer players until a human must act or the game finishes.
   * Used for simulation tests; returns the number of steps taken.
   */
  function driveAuto(state, maxSteps) {
    maxSteps = maxSteps || 20000;
    let steps = 0;
    while (steps < maxSteps) {
      let actor = null;
      if (state.phase === "setup") actor = C.getSetupPlayer(state);
      else if (state.phase === "play") actor = state.activePlayer;
      else if (state.phase === "council") {
        if (state.council.stage === "vote") actor = C.getCouncilVoter(state);
        else if (state.council.stage === "tie") actor = state.firstPlayer;
        else if (state.council.stage === "result") actor = state.firstPlayer;
      } else break;
      if (actor === null || actor === undefined) break;
      if (!state.players[actor].isHuman) {
        const did = aiStep(state, actor);
        if (!did) break;
        steps += 1;
        continue;
      }
      // In a simulation with all-human flags cleared, this branch never runs.
      break;
    }
    return steps;
  }

  return {
    setupStep, aiStep, driveAuto, chooseStartingHex, chooseStartingEdge, chooseRoadEdge, chooseCouncilTile,
    chooseBuild, chooseHarvest, tradeDecision, scoreStartingHex, scoreRoadEdge
  };
});
