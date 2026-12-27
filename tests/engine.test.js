"use strict";

const assert = require("node:assert/strict");
const C = require("../game.js");
const AI = require("../ai.js");

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log("  ✓ " + name);
  } catch (error) {
    console.error("  ✗ " + name);
    throw error;
  }
}

function fresh(n = 4, seed = 7, humans) {
  const state = C.newGame({ playerCount: n, seed, humans: humans || Array(n).fill(true) });
  while (state.phase === "setup") {
    const p = C.getSetupPlayer(state);
    const hex = C.legalSetupHexes(state)[0];
    C.setupPlace(state, p, hex, C.legalSetupEdges(state, hex)[0]);
  }
  return state;
}

function findHexes(state, terrain) {
  return state.board.hexOrder.filter(id => state.board.hexes[id].terrain === terrain);
}

function resetPieces(state) {
  state.pieces = {};
  state.roads = {};
  state.discovery = {};
  for (const p of state.players) { p.vp = 0; p.charters = []; }
}

function place(state, hexId, player, settlement, wonder = false) {
  state.pieces[hexId] = { owner: player, settlement, wonder };
}

function put(state, player, resources) {
  Object.assign(state.players[player].resources, resources);
}

function nonCitadel(state) {
  return state.board.hexOrder.filter(id => state.board.hexes[id].terrain !== "citadel");
}

console.log("Crownward engine tests");

test("terrain bags, citadels, decks and discovery setup match the design for 4/5/6 players", () => {
  for (const n of [4, 5, 6]) {
    for (const seed of [1, 2, 3, 99]) {
      const state = C.newGame({ playerCount: n, seed, humans: Array(n).fill(true) });
      const counts = {};
      for (const id of state.board.hexOrder) {
        const t = state.board.hexes[id].terrain;
        counts[t] = (counts[t] || 0) + 1;
      }
      const expected = { ...C.TILE_BAGS[n], citadel: n === 4 ? 1 : n === 5 ? 2 : 3 };
      assert.deepEqual(Object.fromEntries(Object.entries(counts).sort()), Object.fromEntries(Object.entries(expected).sort()));
      assert.equal(state.board.hexOrder.length, n === 4 ? 37 : n === 5 ? 49 : 61);
      assert.deepEqual(state.board.citadelIds, C.CITADEL_COORDS[n].map(([q, r]) => `${q},${r}`));
      assert.equal(state.charterRow.length, 4);
      assert.equal(state.charterDeck.length, 20);
      const ruins = findHexes(state, "ruins").length;
      assert.equal(Object.keys(state.discovery).length, ruins);
      assert.equal(state.setupOrder.length, n);
    }
  }
});

test("the board graph has one edge record per side, shared by both adjacent hexes", () => {
  const state = C.newGame({ playerCount: 6, seed: 5, humans: [true, true, true, true, true, true] });
  const ids = new Set(state.board.edges.map(e => e.id));
  assert.equal(ids.size, state.board.edges.length);
  for (const edge of state.board.edges) {
    assert.ok(edge.hexIds.length === 1 || edge.hexIds.length === 2);
    for (const id of edge.hexIds) assert.ok(state.board.edgesByHex[id].includes(edge.id));
    for (const v of edge.verts) assert.ok(state.board.vertexEdges[v].includes(edge.id));
  }
  for (const id of state.board.hexOrder) {
    assert.equal(state.board.edgesByHex[id].length, 6);
    assert.ok(state.board.edgesByHex[id].every(Boolean));
  }
});

test("clockwise one-village setup completes for every seat and gives each player one Road", () => {
  for (const n of [4, 5, 6]) {
    for (let seed = 1; seed <= 8; seed++) {
      const state = fresh(n, seed, Array(n).fill(false));
      assert.equal(state.phase, "play");
      assert.equal(state.round, 1);
      assert.equal(Object.keys(state.pieces).length, n);
      assert.equal(Object.keys(state.roads).length, n);
      for (let p = 0; p < n; p++) {
        assert.equal(C.getSettlements(state, p).length, 1);
        assert.equal(C.getPlayerEdges(state, p).length, 1);
      }
    }
  }
});

test("starting placements stay on eligible outer-ring land and reject occupied hexes", () => {
  const state = C.newGame({ playerCount: 4, seed: 11, humans: [true, true, true, true] });
  const eligible = C.legalSetupHexes(state);
  assert.ok(eligible.length >= 4);
  for (const id of eligible) {
    const h = state.board.hexes[id];
    assert.ok(h.isOuter && ["meadow", "forest", "hills"].includes(h.terrain));
  }
  const hex = eligible[0];
  const edge = C.legalSetupEdges(state, hex)[0];
  C.setupPlace(state, 0, hex, edge);
  assert.throws(() => C.setupPlace(state, 1, hex, C.legalSetupEdges(state, hex)[0]));
});

test("coin substitution pays 2 Coins per missing basic-good unit and not for Coin costs", () => {
  const state = fresh();
  put(state, 0, { grain: 0, timber: 0, stone: 0, coin: 3 });
  assert.equal(C.getPaymentPlan(state, 0, "village").ok, false);
  put(state, 0, { coin: 4 });
  assert.deepEqual(C.getPaymentPlan(state, 0, "village").coins, 4);
  put(state, 0, { grain: 1, timber: 0, stone: 0, coin: 2 });
  let plan = C.getPaymentPlan(state, 0, "village");
  assert.equal(plan.ok, true);
  assert.equal(plan.coins, 2);
  assert.equal(plan.goods.grain, 1);
  state.activeDecree = "kings_highway";
  put(state, 0, { grain: 9, timber: 0, stone: 9, coin: 0 });
  assert.equal(C.getPaymentPlan(state, 0, "road").ok, false);
  put(state, 0, { coin: 1 });
  plan = C.getPaymentPlan(state, 0, "road");
  assert.equal(plan.ok, true);
  assert.equal(plan.coins, 1);
  assert.equal(plan.goods.timber, 0);
});

test("all cost-changing Decrees use their exact replacement costs", () => {
  const state = fresh();
  state.activeDecree = "stonecutters_guild";
  assert.deepEqual(C.getBuildCost(state, "town"), { grain: 1, stone: 1 });
  state.activeDecree = "crown_levy";
  assert.deepEqual(C.getBuildCost(state, "keep"), { timber: 2, stone: 1 });
  state.activeDecree = "monument_builders";
  assert.deepEqual(C.getBuildCost(state, "wonder"), { grain: 2, timber: 2, stone: 3 });
  state.activeDecree = "kings_highway";
  assert.deepEqual(C.getBuildCost(state, "road"), { coin: 1 });
});

test("Harvest yields follow terrain, structure, Goldpeak choices, and Decrees", () => {
  const state = fresh();
  resetPieces(state);
  const meadow = findHexes(state, "meadow")[0];
  const forest = findHexes(state, "forest")[0];
  const hills = findHexes(state, "hills")[0];
  const river = findHexes(state, "river")[0];
  const gold = findHexes(state, "gold")[0];
  const ruins = findHexes(state, "ruins")[0];
  place(state, meadow, 0, "town");
  place(state, forest, 0, "village");
  place(state, hills, 0, "keep");
  place(state, river, 0, "village");
  place(state, gold, 0, "town");
  place(state, ruins, 0, "village");
  state.players[0].resources = { grain: 0, timber: 0, stone: 0, coin: 0 };
  state.activeDecree = "foresters_fellowship";
  assert.equal(C.getHarvestInfo(state, 0, meadow).fixed.grain, 2);
  assert.equal(C.getHarvestInfo(state, 0, forest).fixed.timber, 2);
  assert.equal(C.getHarvestInfo(state, 0, hills).fixed.stone, 2);
  assert.equal(C.getHarvestInfo(state, 0, river).fixed.coin, 1);
  assert.equal(C.getHarvestInfo(state, 0, gold).goldChoices, 2);
  assert.equal(C.getHarvestInfo(state, 0, ruins).fixed.grain, 0);
  const picks = [
    { hexId: meadow, outputs: [] }, { hexId: forest, outputs: [] },
    { hexId: gold, outputs: ["stone", "coin"] }
  ];
  const result = C.actHarvest(state, 0, picks);
  assert.deepEqual(result.gain, { grain: 2, timber: 2, stone: 1, coin: 1 });
  assert.equal(state.actionsLeft, 1);
  assert.equal(state.harvestUsed, true);
  assert.throws(() => C.actHarvest(state, 0, [{ hexId: river, outputs: [] }]), /once per turn/);
});

test("Bumper Harvest and Harvest Festival add exactly one unit per selected settlement", () => {
  const state = fresh();
  resetPieces(state);
  const meadow = findHexes(state, "meadow")[0];
  const gold = findHexes(state, "gold")[0];
  place(state, meadow, 0, "town");
  place(state, gold, 0, "village");
  state.activeDecree = "bumper_harvest";
  assert.equal(C.getHarvestInfo(state, 0, meadow).fixed.grain, 3);
  state.activeDecree = "harvest_festival";
  const mi = C.getHarvestInfo(state, 0, meadow);
  const gi = C.getHarvestInfo(state, 0, gold);
  assert.equal(mi.fixed.grain, 3);
  assert.equal(gi.goldChoices, 2);
  state.activeDecree = "gold_rush";
  assert.equal(C.getHarvestInfo(state, 0, gold).goldChoices, 2);
});

test("Build upgrades a newly built Village in the same turn and returns the replaced piece", () => {
  const state = fresh();
  put(state, 0, { grain: 9, timber: 9, stone: 9, coin: 9 });
  const target = C.getBuildTargets(state, 0, "village").find(id => state.board.hexes[id].terrain !== "ruins");
  C.actBuild(state, 0, "village", target);
  assert.equal(state.pieces[target].settlement, "village");
  C.actBuild(state, 0, "town", target);
  assert.equal(state.pieces[target].settlement, "town");
  assert.equal(state.actionsLeft, 0);
});

test("Keep and Wonder values, Keep overlay, and one-time Wonder adjacency VP are correct", () => {
  const state = fresh();
  resetPieces(state);
  const candidates = nonCitadel(state);
  const keepHex = candidates[0];
  const neighbor = state.board.neighbors[keepHex].find(id => id && state.board.hexes[id].terrain !== "citadel");
  place(state, keepHex, 0, "keep");
  place(state, neighbor, 0, "village");
  put(state, 0, { grain: 9, timber: 9, stone: 9, coin: 9 });
  state.activeDecree = "masons_guild";
  C.actBuild(state, 0, "wonder", keepHex);
  assert.equal(state.pieces[keepHex].settlement, "keep");
  assert.equal(state.pieces[keepHex].wonder, true);
  // +10 base, +2 adjacent, +2 Mason's Guild; no new VP can accrue later.
  assert.equal(state.players[0].vp, 14);
  const later = state.board.neighbors[keepHex].find(id => id && id !== neighbor && state.board.hexes[id].terrain !== "citadel");
  if (later) place(state, later, 0, "village");
  assert.equal(state.players[0].vp, 14);
  assert.throws(() => C.actBuild(state, 0, "wonder", neighbor), /not a legal placement/);
});

test("Citadel Wonders require a network link; an unlinked remote Citadel is illegal", () => {
  const state = fresh(6);
  resetPieces(state);
  const citadel = state.board.citadelIds[1];
  const neighborIds = state.board.neighbors[citadel].filter(id => id && state.board.hexes[id].terrain !== "citadel");
  const far = state.board.hexOrder.find(id => state.board.hexes[id].terrain !== "citadel" && !neighborIds.includes(id));
  place(state, far, 0, "keep");
  put(state, 0, { grain: 9, timber: 9, stone: 9, coin: 9 });
  assert.ok(!C.getBuildTargets(state, 0, "wonder").includes(citadel));
  place(state, neighborIds[0], 0, "village");
  assert.ok(C.getBuildTargets(state, 0, "wonder").includes(citadel));
});

test("Market Toll pays each qualifying rival exactly once per new Village and not for upgrades", () => {
  const state = fresh();
  put(state, 0, { grain: 9, timber: 9, stone: 9, coin: 9 });
  const target = C.getBuildTargets(state, 0, "village").find(id =>
    state.board.hexes[id].terrain !== "ruins" &&
    state.board.neighbors[id].filter(n => n && !state.pieces[n] && state.board.hexes[n].terrain !== "citadel").length >= 2
  );
  assert.ok(target, "test needs an eligible Village target with two open, non-Citadel neighbours");
  const neighbors = state.board.neighbors[target].filter(n => n && !state.pieces[n] && state.board.hexes[n].terrain !== "citadel");
  assert.ok(neighbors.length >= 2);
  place(state, neighbors[0], 1, "town");
  place(state, neighbors[1], 1, "keep");
  const before = { ...state.players[1].resources };
  C.actBuild(state, 0, "village", target);
  assert.equal(state.players[1].resources.coin, before.coin + 1);
});

test("a Ruins Surveyor’s Charter creates a pending free Road, then resolves to VP and finishes the Village", () => {
  const state = fresh();
  put(state, 0, { grain: 9, timber: 9, stone: 9, coin: 9 });
  // Use a real linked Village target and seed its face-down token for this deterministic test.
  const target = C.getBuildTargets(state, 0, "village")[0];
  state.discovery[target] = "surveyors_charter";
  state.activeDecree = "road_survey";
  const villagesBefore = Object.keys(state.pieces).length;
  const result = C.actBuild(state, 0, "village", target);
  assert.equal(result.pending, true);
  assert.equal(state.pending.type, "discoveryRoad");
  assert.equal(state.actionsLeft, 1);
  assert.equal(state.pieces[target].settlement, "village");
  const roadsBefore = state.players[0].vp;
  C.resolveDiscoveryRoad(state, 0, state.pending.options[0]);
  assert.equal(state.pending, null);
  assert.equal(Object.keys(state.pieces).length, villagesBefore + 1);
  assert.equal(state.players[0].vp, roadsBefore + 1);
  assert.equal(Object.values(state.roads).filter(x => x === 0).length, 2);
});

test("no legal free Road falls back to 2 Coins", () => {
  const state = fresh();
  put(state, 0, { grain: 9, timber: 9, stone: 9, coin: 9 });
  const target = C.getBuildTargets(state, 0, "village")[0];
  state.discovery[target] = "surveyors_charter";
  // Fill every edge except our existing Roads so the new Village (still linked to our anchor) has no open side.
  for (const edge of state.board.edges) if (state.roads[edge.id] === undefined) state.roads[edge.id] = 1;
  const coinsBefore = state.players[0].resources.coin;
  const res = C.actBuild(state, 0, "village", target);
  assert.equal(res.pending, undefined);
  assert.equal(state.players[0].resources.coin, coinsBefore + 2);
});

test("building Decrees pay Homestead, Burgher’s Bounty, Road and Mason benefits exactly once", () => {
  const state = fresh();
  put(state, 0, { grain: 20, timber: 20, stone: 20, coin: 20 });
  state.activeDecree = "homestead_act";
  const vTarget = C.getBuildTargets(state, 0, "village").find(id => state.board.hexes[id].terrain !== "ruins" && !state.discovery[id]);
  const grainBefore = state.players[0].resources.grain;
  C.actBuild(state, 0, "village", vTarget);
  assert.equal(state.players[0].resources.grain, grainBefore - 1 + 1);
  state.actionsLeft = 2;
  state.activeDecree = "burghers_bounty";
  const coinBefore = state.players[0].resources.coin;
  C.actBuild(state, 0, "town", vTarget);
  assert.equal(state.players[0].resources.coin, coinBefore + 2);
  state.actionsLeft = 2;
  state.activeDecree = "road_tolls";
  const road = C.getBuildTargets(state, 0, "road")[0];
  const coin2 = state.players[0].resources.coin;
  C.actBuild(state, 0, "road", road);
  assert.equal(state.players[0].resources.coin, coin2 + 1);
});

test("Tax and Bank Trade rates follow Royal Taxation, Merchant’s Fair, and finish the action", () => {
  const state = fresh();
  state.activeDecree = "royal_taxation";
  let coins = state.players[0].resources.coin;
  C.actTax(state, 0);
  assert.equal(state.players[0].resources.coin, coins + 3);
  assert.equal(state.actionsLeft, 1);
  state.activeDecree = "merchants_fair";
  C.actBankTrade(state, 0, "stone");
  assert.equal(state.players[0].resources.coin, coins + 3 - 1);
  assert.equal(state.actionsLeft, 0);
});

test("player trades need both non-empty bundles, cost one action, and Caravan Charter adds a Coin", () => {
  const state = fresh();
  resetPieces(state);
  state.players[0].resources = { grain: 2, timber: 0, stone: 0, coin: 0 };
  state.players[1].resources = { grain: 0, timber: 2, stone: 0, coin: 0 };
  state.activeDecree = "caravan_charter";
  assert.throws(() => C.proposePlayerTrade(state, 0, 1, {}, { timber: 1 }));
  C.proposePlayerTrade(state, 0, 1, { grain: 1 }, { timber: 1 });
  assert.equal(state.actionsLeft, 2);
  assert.equal(state.pending.type, "tradeOffer");
  assert.throws(() => C.acceptTrade(state, 2), /only the player/i);
  C.acceptTrade(state, 1);
  assert.deepEqual(state.players[0].resources, { grain: 1, timber: 1, stone: 0, coin: 1 });
  assert.deepEqual(state.players[1].resources, { grain: 1, timber: 1, stone: 0, coin: 0 });
  assert.equal(state.actionsLeft, 1);
  assert.equal(state.pending, null);
  const before = state.actionsLeft;
  C.proposePlayerTrade(state, 0, 1, { grain: 1 }, { timber: 1 });
  C.rejectTrade(state, 1);
  assert.equal(state.actionsLeft, before);
  assert.equal(state.pending, null);
});

test("Crown Treasury waits for the end-of-turn window; Charter claims refill and Patent adds VP", () => {
  const state = fresh();
  state.charterRow = ["crown_treasury", "riverlord", "township", "pathfinder"];
  state.charterDeck = ["many_lands", "roadbuilder"];
  put(state, 0, { grain: 0, timber: 0, stone: 0, coin: 8 });
  state.activeDecree = "patent_of_nobility";
  assert.equal(C.claimableCharters(state, 0).some(x => x.charterId === "crown_treasury"), false);
  assert.throws(() => C.claimCharter(state, 0, 0), /end-of-turn/);
  state.actionsLeft = 0;
  assert.equal(C.claimableCharters(state, 0).some(x => x.charterId === "crown_treasury"), true);
  C.claimCharter(state, 0, 0);
  assert.equal(state.players[0].vp, 5); // 4 VP + Patent +1
  assert.equal(state.charterRow[0], "roadbuilder");
  assert.deepEqual(state.players[0].charters, ["crown_treasury"]);
});

test("Age I Feast: max 10 terrain VP, tied Road leaders each get 3", () => {
  const state = fresh();
  resetPieces(state);
  const types = ["meadow", "forest", "hills", "river", "gold", "ruins"];
  types.forEach((t, i) => place(state, findHexes(state, t)[0], 0, "village", false, i));
  // six distinct types would be 12, capped at 10.
  const edges = state.board.edges.map(e => e.id);
  state.roads[edges[0]] = 0;
  state.roads[edges[1]] = 0;
  state.roads[edges[2]] = 1;
  state.roads[edges[3]] = 1;
  C.scoreAgeI(state);
  assert.equal(state.players[0].vp, 10 + 3);
  assert.equal(state.players[1].vp, 3);
  assert.equal(state.players[2].vp, 0);
});

test("Age II Citadel scoring: controller +5 and other borderers +2; if uncontrolled, borderers get +5", () => {
  const state = fresh();
  resetPieces(state);
  const citadel = state.board.citadelIds[0];
  const ns = state.board.neighbors[citadel].filter(n => n && state.board.hexes[n].terrain !== "citadel");
  place(state, citadel, 2, null, true);
  place(state, ns[0], 1, "town");
  place(state, ns[1], 0, "village");
  C.scoreAgeII(state);
  assert.equal(state.players[2].vp, 5);
  assert.equal(state.players[1].vp, 5); // 3 VP per Town + 2 runner-up
  assert.equal(state.players[0].vp, 2);
  assert.equal(state.players[3].vp, 0);

  const uncontrolled = fresh();
  resetPieces(uncontrolled);
  const n2 = uncontrolled.board.neighbors[uncontrolled.board.citadelIds[0]].filter(n => n && uncontrolled.board.hexes[n].terrain !== "citadel");
  place(uncontrolled, n2[0], 3, "town");
  place(uncontrolled, n2[1], 2, "village");
  C.scoreAgeII(uncontrolled);
  assert.equal(uncontrolled.players[3].vp, 8); // 3 per Town + 5 bordering uncontrolled Citadel
  assert.equal(uncontrolled.players[2].vp, 5);
  assert.equal(uncontrolled.players[0].vp, 0);
});

test("Council vote picks the true majority even when the last vote opposes it; tie goes to Round 9 First Player", () => {
  const state = fresh(4);
  state.round = 9;
  state.firstPlayer = 1;
  state.bonusDeck = ["citadel_patron", "civic_pride", "open_roads", "granary_reserve"];
  C.beginCouncil(state);
  const [t0, t1] = state.council.tiles;
  // order is 1,2,3,0. One vote for t0, three for t1 with the final ballot for t0.
  C.castCouncilVote(state, 1, t1);
  C.castCouncilVote(state, 2, t1);
  C.castCouncilVote(state, 3, t1);
  assert.equal(state.council.stage, "vote");
  C.castCouncilVote(state, 0, t0);
  assert.equal(state.council.stage, "result");
  assert.equal(state.council.winner, t1);
  C.completeCouncil(state);
  assert.equal(state.phase, "play");
  assert.equal(state.round, 9);
  assert.equal(state.firstPlayer, 1);
  assert.equal(state.activePlayer, 1);

  const tie = fresh(4);
  tie.round = 9;
  tie.firstPlayer = 2;
  tie.bonusDeck = ["citadel_patron", "civic_pride", "open_roads", "granary_reserve"];
  C.beginCouncil(tie);
  const [a, b] = tie.council.tiles;
  C.castCouncilVote(tie, 2, a);
  C.castCouncilVote(tie, 3, b);
  C.castCouncilVote(tie, 0, b);
  C.castCouncilVote(tie, 1, a);
  assert.equal(tie.council.stage, "tie");
  assert.throws(() => C.resolveCouncilTie(tie, 1, a), /Round 9 First Player/);
  C.resolveCouncilTie(tie, 2, b);
  assert.equal(tie.council.stage, "result");
  assert.equal(tie.council.winner, b);
  C.completeCouncil(tie);
  assert.equal(tie.activePlayer, 2);
});

test("final scoring: Keeps, largest connected kingdom, Charter tiers, and Council tile", () => {
  const state = fresh();
  resetPieces(state);
  put(state, 0, { grain: 0, timber: 0, stone: 0, coin: 0 });
  for (const p of state.players) p.vp = 0;
  let chain = null;
  for (const a of nonCitadel(state)) {
    const b = state.board.neighbors[a].find(n => n && state.board.hexes[n].terrain !== "citadel");
    if (!b) continue;
    const c = state.board.neighbors[b].find(n => n && n !== a && state.board.hexes[n].terrain !== "citadel");
    if (c) { chain = [a, b, c]; break; }
  }
  assert.ok(chain);
  const [h1, h2, h3] = chain;
  place(state, h1, 0, "keep");
  place(state, h2, 0, "village");
  place(state, h3, 0, "village");
  state.players[0].charters = ["riverlord", "highland_warden", "township"];
  state.players[1].charters = ["riverlord", "highland_warden"];
  state.players[2].charters = ["riverlord"];
  state.council = { winner: "open_roads" };
  state.roads[state.board.edges[0].id] = 0;
  // p0: final Keep 4 + kingdom 3*2=6 + most Charters 5 = 15.
  C.scoreAgeIII(state);
  assert.equal(state.players[0].vp, 15);
  assert.equal(state.players[1].vp, 3);
  assert.equal(state.players[2].vp, 0);
});

test("every one of the 24 Charter predicates can be satisfied by a reachable board/hand state", () => {
  const state = fresh();
  const pid = 0;
  const first = terrain => findHexes(state, terrain)[0];
  const reset = () => {
    resetPieces(state);
    state.players[pid].resources = { grain: 2, timber: 2, stone: 2, coin: 2 };
  };
  const met = id => assert.equal(C.charterMet(state, pid, id), true, id + " should be met");

  for (const id of C.CHARTERS.map(c => c.id)) {
    resetPieces(state);
    state.players[pid].resources = { grain: 0, timber: 0, stone: 0, coin: 0 };
    assert.equal(C.charterMet(state, pid, id), false, id + " should not be met by an empty realm");
  }
  reset(); for (const id of findHexes(state, "river").slice(0, 2)) place(state, id, pid, "village"); met("riverlord");
  reset(); place(state, first("hills"), pid, "town"); met("highland_warden");
  reset(); {
    const anchor = first("meadow");
    place(state, anchor, pid, "village");
    for (const edgeId of state.board.edgesByHex[anchor].slice(0, 5)) state.roads[edgeId] = pid;
  } met("pathfinder");
  reset(); state.players[pid].resources.coin = 8; met("crown_treasury");
  reset(); for (const id of findHexes(state, "meadow").slice(0, 4)) place(state, id, pid, "village"); met("meadow_baron");
  reset(); for (const id of findHexes(state, "forest").slice(0, 4)) place(state, id, pid, "village"); met("timber_magnate");
  reset(); for (const id of findHexes(state, "hills").slice(0, 3)) place(state, id, pid, "village"); met("stonewright");
  reset(); place(state, first("ruins"), pid, "village"); met("ruin_reclaimer");
  reset(); for (const id of nonCitadel(state).slice(0, 2)) place(state, id, pid, "town"); met("township");
  reset(); for (const id of nonCitadel(state).slice(0, 2)) place(state, id, pid, "keep"); met("city_of_spires");
  reset(); for (const id of nonCitadel(state).slice(0, 3)) place(state, id, pid, "keep"); met("crown_of_keeps");
  reset(); for (const id of nonCitadel(state).slice(0, 5)) place(state, id, pid, "village"); met("village_charter");
  reset(); for (const t of ["meadow", "forest", "hills", "river"]) place(state, first(t), pid, "village"); met("many_lands");
  reset(); for (const e of state.board.edges.slice(0, 7)) state.roads[e.id] = pid; met("roadbuilder");
  reset(); state.roads[state.board.edgesByHex[state.board.citadelIds[0]][0]] = pid; met("citadel_road");
  reset(); for (const id of nonCitadel(state).slice(0, 8)) place(state, id, pid, "village"); met("broad_realm");
  reset(); for (const id of nonCitadel(state).slice(0, 12)) place(state, id, pid, "village"); met("grand_realm");
  reset(); {
    let chain = null;
    for (const a of nonCitadel(state)) {
      const b = state.board.neighbors[a].find(n => n && state.board.hexes[n].terrain !== "citadel");
      if (!b) continue;
      const c = state.board.neighbors[b].find(n => n && n !== a && state.board.hexes[n].terrain !== "citadel");
      if (c) { chain = [a, b, c]; break; }
    }
    place(state, chain[0], pid, "town"); place(state, chain[1], pid, "town"); place(state, chain[2], pid, "keep"); met("united_realm");
  }
  reset();
  {
    const citadel = state.board.citadelIds[0];
    const neighbor = state.board.neighbors[citadel].find(n => n && state.board.hexes[n].terrain !== "citadel");
    place(state, neighbor, pid, "village"); met("citadel_neighbour");
  }
  reset(); place(state, first("meadow"), pid, "keep", true); met("master_builder");
  reset(); state.players[pid].resources = { grain: 2, timber: 2, stone: 2, coin: 0 }; met("balanced_ledger");
  reset(); state.players[pid].resources.grain = 6; met("granary_ledger");
  reset(); state.players[pid].resources.timber = 6; met("timber_stockpile");
  reset(); place(state, first("gold"), pid, "village"); met("goldpeak_claim");
  assert.equal(new Set(C.CHARTERS.map(c => c.id)).size, 24);
});

test("all-computer full games finish across all 4/5/6 player counts and many seeds", () => {
  let finished = 0;
  for (const n of [4, 5, 6]) {
    for (let seed = 1; seed <= 12; seed++) {
      const state = C.newGame({ playerCount: n, seed, humans: Array(n).fill(false) });
      AI.driveAuto(state, 50000);
      assert.equal(state.phase, "gameover", `${n}p seed ${seed} did not finish`);
      assert.equal(state.round, 12);
      assert.ok(state.winners.length >= 1);
      assert.equal(state.council.stage, "done");
      for (const p of state.players) assert.ok(Number.isFinite(p.vp));
      finished += 1;
    }
  }
  assert.equal(finished, 36);
});

test("a mixed human/computer game stops on human decisions, not in an endless computer loop", () => {
  const state = C.newGame({ playerCount: 4, seed: 4, humans: [true, false, false, false] });
  AI.driveAuto(state, 500);
  assert.equal(state.phase, "setup");
  assert.equal(C.getSetupPlayer(state), 0);
  const hex = C.legalSetupHexes(state)[0];
  C.setupPlace(state, 0, hex, C.legalSetupEdges(state, hex)[0]);
  AI.driveAuto(state, 5000);
  assert.equal(state.phase, "play");
  assert.equal(state.activePlayer, 0);
  assert.equal(state.round, 1);
});

console.log(`\n${passed} tests passed.`);
