import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9633 + Math.floor(Math.random() * 300);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-rules-'));
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pollTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
      const t = list.find((x) => x.type === 'page'); if (t) return t;
    } catch {}
    await sleep(200);
  }
  throw new Error('no target');
}
const target = await pollTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
let nextId = 1; const pending = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const h = pending.get(msg.id); pending.delete(msg.id); msg.error ? h.reject(new Error(JSON.stringify(msg.error))) : h.resolve(msg.result); }
});
function cdp(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) {
  const res = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}
await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await sleep(700);

const testSource = `
(function runRulesTests() {
  const D = CCGame._debug;
  const results = [];
  const ok = (cond, name, detail) => { results.push({ ok: !!cond, name, detail: cond ? '' : String(detail == null ? '' : detail) }); };
  const eq = (a, b, name) => ok(JSON.stringify(a) === JSON.stringify(b), name, 'expected ' + JSON.stringify(b) + ' got ' + JSON.stringify(a));
  function fresh(n, house, mode) {
    CCGame.createGame({ players: n || 4, mode: mode || 'solo', house: house || 'vance', name: 'Tester' });
    return CCGame.state;
  }
  function wipe(s) {
    s.hexes.forEach(h => { h.building = null; h.buildingOwner = null; h.banners.fill(0); h.ruinsClaimed = false; });
    s.players.forEach(p => {
      p.resources = { grain: 0, wood: 0, stone: 0, gold: 0 };
      p.influence = 0; p.vp = { citadel: 0, pilgrimage: 0, solis: 0 }; p.charters = []; p.pact = null;
      p.citadelRounds = 0; p.solisVpUsed = false;
    });
    s.herald = 0; s.roundData.musterBonus.fill(false); s.cathedralPool = s.cathedralPoolMax; s.roundData.lastCathedralBuilt = false;
  }
  function giveHex(s, idx, p, building) {
    s.hexes[idx].banners[p] = 1;
    if (building) { s.hexes[idx].building = building; s.hexes[idx].buildingOwner = p; }
  }
  function pairForTypes(s, t1, t2) {
    for (let i = 0; i < s.hexes.length; i++) {
      if (s.hexes[i].terrain !== t1 || i === s.centerIndex) continue;
      for (const j of s.hexes[i].nb) if (j !== s.centerIndex && s.hexes[j].terrain === t2) return [i, j];
    }
    return null;
  }

  /* ---------- Realm construction and scaling ---------- */
  let s = fresh(4, 'vance');
  eq(s.hexes.length, 37, '4 players build 37 hexes');
  eq(s.maxDist, 3, '4-player realm has three rings');
  eq(s.cathedralPool, 6, '4-player monument pool is 6');
  eq(s.players[0].resources.gold, 3, 'Vance begins with 3 Gold in a 4-player game');
  ok(s.players[0].charters.length === 1 && s.players[0].charters[0].cid, 'Vance begins with one Secret Charter');
  ok(s.hexes.filter(h => h.home != null).length === 4, 'four Home Hexes are assigned');
  ok(s.hexes.filter(h => h.home != null).every(h => h.building === 'settlement' && h.banners[h.home] === 1 && h.terrain !== 'ruins'), 'Home Hexes hold a free Settlement, one Banner, and are never Ruins');
  eq(s.hexes[s.centerIndex].terrain, 'citadel', 'High Citadel is at the centre');
  eq(s.players[0].resources, { grain: 2, wood: 2, stone: 1, gold: 3 }, 'starting stock for a 4-player Vance game');
  const diffs = [s.players[0].resources.grain, s.players[0].resources.wood, s.players[0].resources.stone];
  eq(diffs, [2, 2, 1], 'starting grain, wood and stone');

  s = fresh(5, 'ironhold');
  eq(s.hexes.length, 49, '5 players build 49 hexes');
  eq(s.cathedralPool, 7, '5-player monument pool is 7');
  eq(s.players[0].resources.gold, 3, '5-player starting Gold is 3');
  eq(s.hexes.filter(h => h.home != null).length, 5, 'five Home Hexes in a 5-player game');
  ok(s.hexes.every(h => h.banners.length === 5), 'five Banner tracks exist');
  s = fresh(6, 'korr');
  eq(s.hexes.length, 61, '6 players build 61 hexes');
  eq(s.cathedralPool, 8, '6-player monument pool is 8');
  eq(s.hexes.filter(h => h.home != null).length, 6, 'six Home Hexes in a 6-player game');
  eq(s.players.filter(p => p.house === 'solis').length <= 1, true, 'Solis is not duplicated');
  s = fresh(4, 'solis');
  const solisHasExtra = s.players.some(p => p.house === 'solis' && p.charters.length === 2);
  ok(solisHasExtra, 'House Solis begins with 2 Secret Charters');
  s = fresh(4, 'korr');
  ok(s.players.some(p => p.house === 'briar' || p.house === 'vance' || p.house === 'solis'), 'rival houses are assigned');

  /* ---------- Control and territory ---------- */
  s = fresh(4, 'vance');
  let home = s.hexes.findIndex(h => h.home === 0);
  ok(D.controllerOf(s.hexes[home]) === 0, 'a Banner claims control');
  ok(D.territoryOf(0).has(home), 'a controlled hex is territory');
  s.hexes[home].banners[0] = 0;
  ok(D.controllerOf(s.hexes[home]) === null, 'losing the last Banner loses control');
  ok(D.territoryOf(0).has(home), 'an unoccupied own building is still territory');
  s.hexes[home].banners[1] = 1;
  ok(!D.territoryOf(0).has(home), 'an opponent Banner denies territory');
  s.hexes[home].banners[1] = 0; s.hexes[home].banners[0] = 2;
  ok(D.controllerOf(s.hexes[home]) === 0, 'several friendly Banners still give control');

  /* ---------- Charter, ruins and house powers ---------- */
  s = fresh(4, 'vance');
  let targets = D.charterTargets(0);
  ok(targets.length > 0, 'Charter has lawful openings at the start');
  const coastEmpty = s.hexes.findIndex(h => h.terrain === 'coast' && !h.building && h.banners.every(b => b === 0));
  if (coastEmpty >= 0) ok(targets.includes(coastEmpty), 'any empty Coast / River hex is a Charter target');
  const ruin = s.hexes.findIndex(h => h.terrain === 'ruins' && !h.building && h.banners.every(b => b === 0));
  if (ruin >= 0) {
    const rn = s.hexes[ruin].nb.find(j => j !== s.centerIndex);
    s.hexes[rn].building = 'settlement'; s.hexes[rn].buildingOwner = 0; s.hexes[rn].banners.fill(0);
    ok(D.charterTargets(0).includes(ruin), 'empty Ruins adjacent to territory are a Charter target');
    const c0 = s.players[0].charters.length, i0 = s.players[0].influence;
    D.performCharter(0, ruin, { empowered: false });
    eq([s.hexes[ruin].ruinsClaimed, s.players[0].charters.length - c0, s.players[0].influence - i0], [true, 1, 1], 'first Settlement on Ruins draws a Charter and grants +1 Influence');
    s.hexes[ruin].building = null; s.hexes[ruin].buildingOwner = null;
    D.performCharter(0, ruin, { empowered: false });
    eq([s.players[0].charters.length - c0, s.players[0].influence - i0], [1, 1], 'Ruins first-claim reward is paid only once');
  } else { ok(false, 'ruin target existed for test'); }

  s = fresh(4, 'vance');
  const coast2 = s.hexes.findIndex(h => h.terrain === 'coast' && !h.building && h.banners.every(b => b === 0));
  if (coast2 >= 0) {
    s.players[0].influence = 1; s.players[0].resources = { grain: 0, wood: 0, stone: 0, gold: 0 };
    D.performCharter(0, coast2, { empowered: true, bonusChoice: 'stone' });
    eq([s.players[0].influence, s.players[0].resources.gold], [0, 1], 'empowered Charter grants the hex terrain resource and spends 1 Influence (Coast → Gold)');
  } else ok(false, 'empty coast existed for bonus test');

  s = fresh(4, 'briar');
  let bf = s.hexes.findIndex(h => h.terrain === 'forest' && !h.building && h.banners.every(b => b === 0));
  if (bf < 0) bf = s.hexes.findIndex(h => h.terrain === 'forest');
  const bn = s.hexes[bf].nb.find(j => j !== s.centerIndex);
  s.hexes.forEach(h => h.banners.fill(0)); s.hexes[bf].building = null; s.hexes[bf].buildingOwner = null;
  s.hexes[bn].building = 'settlement'; s.hexes[bn].buildingOwner = 0;
  s.players[0].resources.wood = 0;
  D.performCharter(0, bf, {});
  eq(s.players[0].resources.wood, 2, 'House Briar gains 2 Wood when chartering on Timberland');

  s = fresh(4, 'briar');
  const bp = s.hexes.findIndex(h => h.terrain === 'plains' && !h.building && h.banners.every(b => b === 0) && h.home == null);
  const bpn = s.hexes[bp].nb.find(j => j !== s.centerIndex);
  s.hexes.forEach(h => h.banners.fill(0)); s.hexes[bp].building = null; s.hexes[bp].buildingOwner = null;
  s.hexes[bpn].building = 'settlement'; s.hexes[bpn].buildingOwner = 0;
  s.players[0].resources.wood = 0;
  D.performCharter(0, bp, {});
  eq(s.players[0].resources.wood, 1, 'House Briar gains 1 Wood when chartering off Timberland');

  s = fresh(4, 'alver');
  let ca = -1, cb = -1;
  for (let i = 0; i < s.hexes.length; i++) if (s.hexes[i].terrain === 'coast') for (let j = 0; j < s.hexes.length; j++) if (j !== i && s.hexes[j].terrain === 'coast' && D.movementDistances(0, i).get(j) === 1) { ca = i; cb = j; break; }
  ok(ca >= 0 && cb >= 0, 'House Alver treats distant Coast / River hexes as adjacent for movement');
  const va = fresh(4, 'vance');
  let fa = -1, fb = -1;
  for (let i = 0; i < va.hexes.length && fa < 0; i++) if (va.hexes[i].terrain === 'coast') for (const j of va.hexes[i].nb) if (va.hexes[j].terrain === 'coast') { /* adjacent pair not useful */ }
  for (let i = 0; i < va.hexes.length && fa < 0; i++) if (va.hexes[i].terrain === 'coast') for (let j = 0; j < va.hexes.length; j++) if (j !== i && va.hexes[j].terrain === 'coast' && !va.hexes[i].nb.includes(j) && (!D.movementDistances(0, i).has(j) || D.movementDistances(0, i).get(j) > 2)) { fa = i; fb = j; break; }
  if (fa >= 0) ok(!D.movementDistances(0, fa).has(fb) || D.movementDistances(0, fa).get(fb) > 2, 'other houses cannot jump between distant Coast hexes');

  /* ---------- Building costs and Raise ---------- */
  s = fresh(4, 'vance');
  let c = D.raiseCost(0, 'keep', false, null).cost;
  eq([c.stone, c.wood], [2, 1], 'Keep costs 2 Stone + 1 Wood for a standard house');
  s = fresh(4, 'ironhold');
  c = D.raiseCost(0, 'keep', false, null).cost;
  eq([c.stone, c.wood], [1, 1], 'House Ironhold reduces Keep Stone cost by 1');
  c = D.raiseCost(0, 'watchtower', false, null).cost;
  eq(c.stone, 1, 'House Ironhold reduces Watchtower Stone cost to 1');
  s.roundData.eventId = 'pilgrimage';
  c = D.raiseCost(0, 'cathedral', false, null).cost;
  eq([c.stone, c.gold], [2, 2], 'Pilgrimage reduces Cathedral cost to 2 Stone + 2 Gold');
  c = D.raiseCost(0, 'cathedral', true, { empowered: true, bonusChoice: 'stone', discountUsed: false });
  eq([c.cost.stone, c.cost.gold, c.discount], [1, 3, 1], 'second structure adds 1 Gold and Raise bonus saves 1 Stone');
  s = fresh(4, 'vance');
  c = D.raiseCost(0, 'granary', true, null).cost;
  eq(c.gold, 1, 'second structure this turn costs +1 Gold');

  s = fresh(4, 'vance');
  wipe(s);
  s.roundData.eventId = 'pilgrimage';
  const pair = pairForTypes(s, 'plains', 'forest') || (() => { for (let i = 0; i < s.hexes.length; i++) if (i !== s.centerIndex) for (const j of s.hexes[i].nb) if (j !== s.centerIndex) return [i, j]; return null; })();
  const cTarget = pair[0], cKeepNeighbor = pair[1];
  giveHex(s, cKeepNeighbor, 0, 'keep'); giveHex(s, cTarget, 0, null);
  ok(D.validBuildTargets(0, 'cathedral').includes(cTarget), 'Cathedral can be built on a controlled empty hex beside a controlled Keep');
  s.players[0].resources = { grain: 0, wood: 0, stone: 5, gold: 5 }; s.players[0].influence = 0;
  s.cathedralPool = 1;
  const cc = D.raiseCost(0, 'cathedral', false, null).cost;
  D.applyBuild(0, 'cathedral', cTarget, cc);
  eq([s.hexes[cTarget].building, s.cathedralPool, s.roundData.lastCathedralBuilt, s.players[0].influence, s.players[0].vp.pilgrimage], ['cathedral', 0, true, 2, 2], 'Cathedral grants +2 Influence and Pilgrimage +2 Prestige, and the last miniature flags the final season');
  eq([s.players[0].resources.stone, s.players[0].resources.gold], [3, 3], 'Cathedral cost was paid (2 Stone + 2 Gold during Pilgrimage)');
  // A hex without an adjacent Keep is not a Cathedral target.
  s = fresh(4, 'vance'); wipe(s);
  let noKeep = -1;
  for (let i = 0; i < s.hexes.length; i++) if (i !== s.centerIndex && s.hexes[i].terrain !== 'citadel') { s.hexes.forEach(h => h.building = null); s.hexes[i].banners[0] = 1; if (!D.validBuildTargets(0, 'cathedral').includes(i)) { noKeep = i; break; } }
  ok(noKeep >= 0, 'a controlled empty hex with no adjacent Keep is not a Cathedral target');
  // Keep upgrade.
  s = fresh(4, 'vance'); wipe(s);
  let kh = s.hexes.findIndex(h => h.terrain !== 'citadel');
  giveHex(s, kh, 0, 'settlement'); s.players[0].resources = { grain: 0, wood: 5, stone: 5, gold: 0 };
  ok(D.validBuildTargets(0, 'keep').includes(kh), 'a controlled Settlement is a Keep target');
  D.applyBuild(0, 'keep', kh, { stone: 2, wood: 1 });
  eq(s.hexes[kh].building, 'keep', 'upgrading a Settlement creates a Keep');
  ok(!D.validBuildTargets(0, 'keep').includes(kh), 'a Keep is not upgraded a second time');

  /* ---------- Harvest yields ---------- */
  s = fresh(4, 'vance'); wipe(s);
  s.roundData.eventId = 'bountiful';
  let hA = -1, hB = -1;
  for (let i = 0; i < s.hexes.length && hA < 0; i++) {
    if (s.hexes[i].terrain !== 'plains' || i === s.centerIndex) continue;
    const n = s.hexes[i].nb.find(j => j !== s.centerIndex);
    if (n != null) { hA = i; hB = n; }
  }
  giveHex(s, hA, 0, 'keep'); giveHex(s, hB, 0, 'granary');
  eq(D.harvestSingle(0, hA, 'grain').grain, 4, 'Plains with Keep, adjacent Granary and Bountiful Harvest yields 4 Grain');
  s.roundData.eventId = 'fair';
  const htFair = D.harvestTotals(0, [hA], 'grain');
  eq(htFair.totals.grain, 3, 'Keep and adjacent Granary yield 3 Grain without Bountiful Harvest');
  eq([htFair.gh.base, htFair.gh.fairExtra, htFair.gh.total], [0, 0, 0], 'no controlled Guildhall means no flat Harvest Gold');
  let noncenter = [];
  for (let i = 0; i < s.hexes.length; i++) if (i !== s.centerIndex && i !== hA && i !== hB) noncenter.push(i);
  let gi = 0;
  for (const i of noncenter) { if (gi >= 3) break; s.hexes[i].banners[0] = 1; s.hexes[i].building = 'guildhall'; s.hexes[i].buildingOwner = 0; gi++; }
  const ht3 = D.harvestTotals(0, [hA], 'grain');
  eq([ht3.gh.base, ht3.gh.fairExtra, ht3.gh.total], [4, 3, 7], 'Guildhall Harvest Gold is capped at +4 base, with Royal Fair adding +1 per Guildhall');

  s = fresh(4, 'vance'); wipe(s);
  const ruinHarvest = s.hexes.findIndex(h => h.terrain === 'ruins' && h.dist < s.maxDist);
  if (ruinHarvest >= 0) { giveHex(s, ruinHarvest, 0, 'keep'); eq(D.harvestSingle(0, ruinHarvest, 'stone').stone, 2, 'a Ruins hex with a Keep yields 2 resources of the chosen kind'); }
  s.roundData.eventId = 'frost';
  const outer = s.hexes.findIndex(h => h.dist === s.maxDist && h.terrain !== 'citadel' && h.terrain !== 'ruins');
  if (outer >= 0) {
    s.hexes.forEach(h => { h.building = null; h.buildingOwner = null; });
    giveHex(s, outer, 0, null);
    const normal = D.harvestSingle(0, outer, 'grain');
    eq(Object.values(normal)[0], 1, 'Early Frost reduces an outer-rim hex yield by 1, to a minimum of 1');
    s.hexes[outer].building = 'keep'; s.hexes[outer].buildingOwner = 0;
    eq(Object.values(D.harvestSingle(0, outer, 'grain'))[0], 2, 'Early Frost does not reduce an outer-rim Keep hex');
    s.hexes[outer].building = null; s.hexes[outer].buildingOwner = null;
    s.roundData.eventId = 'bountiful';
    let fo = s.hexes.findIndex(h => h.dist === s.maxDist && h.terrain === 'plains');
    if (fo >= 0) {
      s.hexes.forEach(h => { h.building = null; h.buildingOwner = null; h.banners.fill(0); });
      const fnb = s.hexes[fo].nb.find(j => j !== s.centerIndex);
      if (fnb != null) { giveHex(s, fo, 0, null); giveHex(s, fnb, 0, 'granary'); s.roundData.eventId = 'frost'; eq(D.harvestSingle(0, fo, 'grain').grain, 2, 'Early Frost does not reduce a hex beside its controller’s Granary'); }
    }
  }
  s = fresh(4, 'vance'); wipe(s);
  let hp = s.hexes.findIndex(h => ['highlands', 'coast', 'plains'].includes(h.terrain) && h.dist < s.maxDist);
  s.roundData.eventId = 'bountiful'; // non-plains base remains 1
  giveHex(s, hp, 0, null); s.players[0].influence = 1;
  const beforeH = Object.assign({}, s.players[0].resources);
  const hv = D.performHarvest(0, [hp], { empowered: true, bonusChoice: 'wood', ruinYield: 'grain' });
  eq([s.players[0].influence, s.players[0].resources.wood - beforeH.wood], [0, 1], 'empowered Harvest spends 1 Influence and adds the chosen bonus Wood');

  /* ---------- Market and Pacts ---------- */
  s = fresh(4, 'vance'); wipe(s);
  s.roundData.eventId = 'fair';
  let mr = D.marketRates(0);
  eq([mr.sellNeed, mr.buyCosts.grain, mr.buyCosts.wood, mr.buyCosts.stone, mr.maxUpkeepExchanges], [1, 1, 1, 1, 1], 'Royal Fair gives 1-for-1 market rates');
  const ghHex = s.hexes.findIndex(h => h.terrain !== 'citadel');
  giveHex(s, ghHex, 0, 'guildhall');
  s.roundData.eventId = 'iron';
  mr = D.marketRates(0);
  eq([mr.guildhall, mr.maxUpkeepExchanges, mr.sellNeed, mr.buyCosts.grain, mr.buyCosts.wood, mr.buyCosts.stone], [true, 2, 2, 1, 1, 2], 'Guildhall makes Upkeep exchanges 2 and buys cost 1; Iron Shortage adds +1 Gold to Stone');
  s.players[0].resources = { grain: 3, wood: 0, stone: 0, gold: 5 };
  ok(D.sellResource(0, 'grain') && s.players[0].resources.grain === 1 && s.players[0].resources.gold === 6, 'selling 2 matching resources gives 1 Gold');
  ok(D.buyResource(0, 'stone') && s.players[0].resources.stone === 1 && s.players[0].resources.gold === 4, 'buying Stone under Iron Shortage at a Guildhall costs 2 Gold');
  ok(!D.sellResource(0, 'wood'), 'selling requires two matching resources');

  s = fresh(4, 'vance'); wipe(s);
  D.formPact(0, 1);
  D.triggerPact(0);
  eq([s.players[0].resources.gold, s.players[1].resources.gold, s.players[0].pact, s.players[1].pact], [2, 1, 1, 0], 'a Trade Pact payout gives +1 Gold each, +1 extra to House Vance');
  D.formPact(2, 1);
  eq([s.players[0].pact, s.players[1].pact, s.players[2].pact], [null, 2, 1], 'a new Pact Seal ends the old pact held by either partner');
  s.players[2].resources.gold = 0; s.players[1].resources.gold = 0;
  D.triggerPact(2);
  eq([s.players[2].resources.gold, s.players[1].resources.gold], [1, 1], 'new partners gain +1 Gold each when either plays Trade');
  s.players[0].resources.gold = 0; s.players[3].resources.gold = 0;
  D.settleTradePact(0, 3);
  eq([s.players[0].pact, s.players[3].pact, s.players[0].resources.gold, s.players[3].resources.gold], [3, 0, 2, 1], 'forming a Pact through Trade triggers it at once, with the Vance windfall');
  D.settleTradePact(1, null);
  eq([s.players[1].resources.gold, s.players[2].resources.gold], [2, 2], 'playing Trade with an existing Pact always pays both partners');

  /* ---------- Court ---------- */
  s = fresh(4, 'vance'); wipe(s);
  s.players[0].orders.raise = 'exhausted'; s.players[0].orders.harvest = 'exhausted'; s.players[0].influence = 0; s.herald = 2;
  D.performCourt(0, { empowered: false, keepCards: [{ uid: 'x1', cid: 'heartland' }], discardCards: [{ uid: 'x2', cid: 'timberBaron' }], pactChoice: null });
  eq([s.players[0].orders.raise, s.players[0].orders.harvest, s.players[0].orders.court, s.players[0].influence, s.herald, s.players[0].charters.length], ['ready', 'ready', 'ready', 2, 0, 1], 'Court recalls all exhausted Orders, grants 2 Influence, claims the First Herald, and keeps the chosen Charter');
  ok(s.charterDiscard.includes('timberBaron'), 'the unchosen Charter is discarded');
  s = fresh(4, 'solis'); wipe(s);
  s.players[0].influence = 0;
  D.performCourt(0, { empowered: false, solisMode: 'vp', keepCards: [], discardCards: [], pactChoice: null });
  eq([s.players[0].solisVpUsed, s.players[0].vp.solis, s.players[0].influence], [true, 2, 2], 'House Solis may take +2 Prestige once per game instead of drawing');
  s = fresh(4, 'vance'); wipe(s);
  s.players[0].orders.charter = 'exhausted'; s.players[0].influence = 1;
  D.performCourt(0, { empowered: true, keepCards: [], discardCards: [], pactChoice: null });
  eq([s.players[0].influence, s.players[0].orders.charter], [3, 'ready'], 'empowered Court spends 1 Influence, then grants 2 + 1');

  /* ---------- Upkeep and Season Events ---------- */
  s = fresh(4, 'vance'); wipe(s);
  giveHex(s, s.centerIndex, 0, null);
  const hl = s.hexes.findIndex(h => h.terrain === 'highlands' && h.dist < s.maxDist);
  giveHex(s, hl, 0, null);
  s.roundData.eventId = 'iron';
  D.applyUpkeepGlobals();
  eq([s.players[0].resources.gold, s.players[0].influence, s.players[0].vp.citadel, s.players[0].citadelRounds], [1, 1, 2, 1], 'Citadel Upkeep pays 1 Gold and 2 Prestige; Iron Shortage grants Highlands controllers +1 Influence');
  s = fresh(6, 'vance'); wipe(s); giveHex(s, s.centerIndex, 0, null);
  s.roundData.eventId = 'bountiful'; D.applyUpkeepGlobals();
  eq(s.players[0].vp.citadel, 3, 'High Citadel pays 3 Prestige per Upkeep in a 6-player game');
  s = fresh(4, 'vance'); wipe(s);
  s.roundData.eventId = 'tournament';
  s.hexes[0].banners[0] = 3; s.hexes[1].banners[1] = 3; s.hexes[2].banners[2] = 1;
  D.applyGrandTournament();
  eq([s.players[0].influence, s.players[0].resources.gold, s.players[1].influence, s.players[1].resources.gold, s.players[2].influence], [1, 1, 1, 1, 0], 'Grand Tournament tie gives tied leaders +1 Influence and +1 Gold');
  s.players.forEach(p => { p.influence = 0; p.resources.gold = 0; });
  s.hexes[0].banners[0] = 4;
  D.applyGrandTournament();
  eq([s.players[0].influence, s.players[0].resources.gold, s.players[1].influence, s.players[1].resources.gold], [2, 2, 0, 0], 'Grand Tournament sole leader gains +2 Influence and +2 Gold');

  s = fresh(4, 'vance'); wipe(s);
  s.roundData.eventId = 'tax'; s.players[0].resources = { grain: 4, wood: 4, stone: 1, gold: 0 };
  let draft = D.createUpkeepDraft(0);
  eq([draft.taxPending, draft.raiderPending], [true, false], 'Tax Collector triggers on more than 8 basic resources');
  s.roundData.eventId = 'raiders';
  draft = D.createUpkeepDraft(0);
  eq(draft.raiderPending, true, 'Border Raiders triggers without a Watchtower or Keep');
  let tw = s.hexes.findIndex(h => h.terrain !== 'citadel');
  giveHex(s, tw, 0, 'watchtower');
  draft = D.createUpkeepDraft(0);
  eq([draft.raiderPending, draft.raiderImmune], [false, true], 'a Watchtower makes its controller immune to Border Raiders');

  /* ---------- Skirmishes ---------- */
  function duel(house, setup) {
    s = fresh(4, house); wipe(s); s.roundData.eventId = 'bountiful';
    let pair = null;
    for (let i = 0; i < s.hexes.length && !pair; i++) {
      if (i === s.centerIndex || s.hexes[i].terrain === 'citadel') continue;
      for (const j of s.hexes[i].nb) if (j !== s.centerIndex && s.hexes[j].terrain === 'plains') { pair = [i, j]; break; }
    }
    if (!pair) for (let i = 0; i < s.hexes.length && !pair; i++) { if (i === s.centerIndex) continue; for (const j of s.hexes[i].nb) if (j !== s.centerIndex) { pair = [i, j]; break; } }
    const origin = pair[0], target = pair[1];
    s.hexes[target].terrain = 'plains'; s.hexes[origin].terrain = 'forest';
    setup(s, origin, target);
    return { origin, target };
  }
  let duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 3; s.hexes[t].banners[1] = 1; s.players[0].resources.gold = 2; s.players[1].resources.gold = 2;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 2, context: 'direct' });
    D.submitAttackerGold(1);
  });
  eq([s.skirmish.result.attackerWins, s.skirmish.result.aTotal, s.skirmish.result.dTotal, s.players[0].resources.gold, s.players[1].resources.gold], [false, 3, 3, 1, 0], 'defender takes a tie and secretly commits matching Gold');
  eq([s.hexes[duelInfo.origin].banners[0], s.hexes[duelInfo.target].banners[1]], [2, 1], 'failed attacker loses 1 Banner and returns the others; defender stays intact');

  duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 4; s.hexes[t].banners[1] = 1; s.players[0].resources.gold = 2; s.players[1].resources.gold = 2;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 4, context: 'direct' });
    D.submitAttackerGold(2);
  });
  ok(s.skirmish.result.attackerWins, 'a stronger attacker carrying Gold wins the Skirmish');
  eq([s.hexes[duelInfo.target].banners[0], s.hexes[duelInfo.target].banners[1], s.hexes[duelInfo.origin].banners[0], s.hexes[duelInfo.target].banners.reduce((a, b) => a + b, 0)], [1, 0, 3, 1], 'winner leaves exactly one Banner on the captured hex and returns the other moved Banners');

  duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 5; s.hexes[t].banners[1] = 3;
    const retreat = s.hexes[t].nb.find(j => j !== o && j !== s.centerIndex && D.controllerOf(s.hexes[j]) !== 0) || s.hexes[t].nb.find(j => j !== o && j !== s.centerIndex);
    s.hexes[retreat].banners.fill(0); s.hexes[retreat].building = null; s.hexes[retreat].banners[1] = 1;
    s._retreat = retreat;
    s.players[0].resources.gold = 2; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 2, defender: 1, origin: o, target: t, count: 5, context: 'direct' });
  });
  // Re-run with a human attacker so Gold can be submitted.
  const retHex = s._retreat;
  duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 5; s.hexes[t].banners[1] = 3;
    const retreat = s.hexes[t].nb.find(j => j !== o && j !== s.centerIndex && D.controllerOf(s.hexes[j]) !== 0) || s.hexes[t].nb.find(j => j !== o && j !== s.centerIndex);
    s.hexes.forEach(h => { if (h !== s.hexes[o] && h !== s.hexes[t]) { h.banners.fill(0); h.building = null; h.buildingOwner = null; } });
    s.hexes[retreat].banners[1] = 1; s._retreat = retreat;
    s.players[0].resources.gold = 2; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 5, context: 'direct' });
    D.submitAttackerGold(0);
  });
  eq([s.skirmish.result.attackerWins, s.hexes[s._retreat].banners[1], s.hexes[duelInfo.target].banners[1], s.hexes[duelInfo.target].banners[0]], [true, 3, 0, 1], 'a defeated defender loses 1 Banner, retreats all remaining Banners to an adjacent controlled hex, and the attacker captures with 1');

  duelInfo = duel('korr', (s, o, t) => {
    s.hexes[o].banners[0] = 3; s.hexes[t].banners[1] = 3; s.players[0].resources.gold = 0; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 3, context: 'direct' });
    D.submitAttackerGold(0);
  });
  eq([s.skirmish.result.aTotal, s.skirmish.result.dTotal, s.skirmish.result.attackerWins], [3, 3, true], 'House Korr wins a tied attack on a non-Citadel hex with 3 Banners');
  duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 3; s.hexes[t].banners[1] = 3; s.players[0].resources.gold = 0; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 3, context: 'direct' });
    D.submitAttackerGold(0);
  });
  eq([s.skirmish.result.aTotal, s.skirmish.result.dTotal, s.skirmish.result.attackerWins], [3, 3, false], 'a non-Korr house loses a tied attack');

  duelInfo = duel('vance', (s, o, t) => {
    s.players[1].house = 'ironhold';
    s.hexes[t].terrain = 'highlands';
    s.hexes[o].banners[0] = 3; s.hexes[t].banners[1] = 1; s.players[0].resources.gold = 0; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 3, context: 'direct' });
    D.submitAttackerGold(0);
  });
  eq([s.skirmish.result.aTotal, s.skirmish.result.dTotal, s.skirmish.result.attackerWins], [3, 3, false], 'House Ironhold Highlands defend with +2 terrain Defence');

  duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 3; s.hexes[t].banners[1] = 1; s.hexes[t].building = 'keep'; s.hexes[t].buildingOwner = 1;
    s.players[0].resources.gold = 0; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 3, context: 'direct' });
    D.submitAttackerGold(0);
  });
  eq([s.skirmish.result.aTotal, s.skirmish.result.dTotal, s.skirmish.result.attackerWins], [3, 3, false], 'a Keep adds +2 Defence in a Skirmish');

  duelInfo = duel('vance', (s, o, t) => {
    s.hexes[o].banners[0] = 3; s.hexes[t].banners[1] = 1;
    s.roundData.musterBonus[0] = true;
    s.players[0].resources.gold = 0; s.players[1].resources.gold = 0;
    s.pending = null; D.startSkirmish({ attacker: 0, defender: 1, origin: o, target: t, count: 2, context: 'direct' });
    D.submitAttackerGold(0);
  });
  eq([s.skirmish.result.aTotal, s.skirmish.result.attackerWins, s.roundData.musterBonus[0]], [3, true, false], 'the empowered Muster bonus adds +1 in one Skirmish and is then consumed');
  ok(s.hexes[duelInfo.origin].banners[0] === 2, 'one Banner remains at origin after a won attack with 2 moved');

  /* ---------- Final scoring ---------- */
  s = fresh(4, 'vance'); wipe(s);
  const byT = { plains: [], forest: [], highlands: [], coast: [], ruins: [] };
  s.hexes.forEach((h, i) => { if (h.terrain !== 'citadel') byT[h.terrain].push(i); });
  // p0: 4 Plains (Keep, Granary, Watchtower, Guildhall), 1 Forest (Settlement), 1 Ruins (Cathedral)
  giveHex(s, byT.plains[0], 0, 'keep'); giveHex(s, byT.plains[1], 0, 'granary'); giveHex(s, byT.plains[2], 0, 'watchtower'); giveHex(s, byT.plains[3], 0, 'guildhall');
  giveHex(s, byT.forest[0], 0, 'settlement'); giveHex(s, byT.ruins[0], 0, 'cathedral');
  // p1: 2 Plains, 1 Forest; p2: 1 Plains
  giveHex(s, byT.plains[4], 1, null); giveHex(s, byT.plains[5], 1, null); giveHex(s, byT.forest[1], 1, null);
  giveHex(s, byT.plains[6], 2, null);
  s.players[0].vp = { citadel: 4, pilgrimage: 2, solis: 0 }; s.players[0].influence = 5; s.players[0].resources = { grain: 5, wood: 4, stone: 3, gold: 6 };
  s.players[1].influence = 1;
  const beforeRes = D.computeFinalScores();
  let r0 = beforeRes.rows.find(r => r.p === 0), r1 = beforeRes.rows.find(r => r.p === 1), r2 = beforeRes.rows.find(r => r.p === 2);
  eq(r0.buildingVP, 13, 'final building Prestige sums controlled buildings: Keep 3 + Granary 1 + Watchtower 1 + Guildhall 2 + Settlement 1 + Cathedral 5');
  eq(r0.majorityCount.plains, { count: 4, place: 1, vp: 4 }, 'Plains majority: first place scores 4');
  eq(r1.majorityCount.plains, { count: 2, place: 2, vp: 2 }, 'Plains majority: second place scores 2');
  eq(r2.majorityCount.plains, { count: 1, place: 0, vp: 0 }, 'third place in a majority scores nothing');
  eq(r0.majorityCount.ruins, { count: 2, place: 1, vp: 4 }, 'a Cathedral adds one extra hex of its terrain for majority scoring');
  eq([r0.majorityVP, r1.majorityVP, r2.majorityVP], [12, 6, 0], 'majority totals with shared first place in Timberland');
  eq([r0.stockSets, r0.stockVP, r0.immediateVP], [3, 3, 6], 'stock sets score 1 per group of 4 basic resources and immediate Prestige comes from the ledger');
  eq([r0.total, r1.total, r2.total], [34, 6, 0], 'final totals add Buildings, Majorities, Created Prestige, Charters and Stock');
  eq(beforeRes.winners, [0], 'highest total wins the crown');
  ok(beforeRes.rows.find(r => r.p === 0).charters.length === 0, 'no Charters gives 0');

  // Charter scoring checks
  s.players[0].charters = [
    { uid: 't1', cid: 'ruinsWarden' }, { uid: 't2', cid: 'highlandBastion' }, { uid: 't3', cid: 'merchantGuild' },
    { uid: 't4', cid: 'devoutRealm' }, { uid: 't5', cid: 'citadelLoyalist' }, { uid: 't6', cid: 'marchBanners' },
    { uid: 't7', cid: 'courtIntrigue' }, { uid: 't8', cid: 'royalTreasury' }, { uid: 't9', cid: 'fortifiedRealm' },
    { uid: 't10', cid: 'heartland' }, { uid: 't11', cid: 'timberBaron' }, { uid: 't12', cid: 'breadbasket' }
  ];
  s.players[0].citadelRounds = 6;
  s.players[0].influence = 6;
  s.players[0].resources.gold = 9;
  // Add conditions for highland keep, outer-ring hex, controlled ruins count 2, timber 2+, plains 8+ are not present: check actual expected from the board.
  const extraKeepIdx = byT.highlands[0]; giveHex(s, extraKeepIdx, 0, 'keep');
  const outerHex = s.hexes.find(h => h.dist === s.maxDist && ['coast', 'highlands'].includes(h.terrain) && D.controllerOf(h) === null);
  if (outerHex) giveHex(s, s.hexes.indexOf(outerHex), 0, null);
  const cv = (cid) => D.scoreCharterNow(0, cid);
  eq(cv('ruinsWarden'), 1, 'Warden of the Ruins scores controlled Ruins hexes (cathedral extra does not count as a second Ruins hex for this Charter)');
  eq(cv('breadbasket'), 0, 'Breadbasket scores 0 below 5 Plains');
  eq(cv('timberBaron'), 0, 'Timber Baron scores 0 below 2 Timberland hexes');
  eq(cv('highlandBastion'), 2, 'Highland Bastion scores 2 per controlled Highlands Keep');
  eq(cv('merchantGuild'), 2, 'Merchant Guild scores 2 per controlled Guildhall');
  eq(cv('devoutRealm'), 2, 'Devout Realm scores 2 per controlled Cathedral');
  eq(cv('citadelLoyalist'), 6, 'Citadel Loyalist scores 1 per round held, capped at 6');
  eq(cv('courtIntrigue'), 5, 'Court Intrigue scores 5 at 6+ Influence');
  eq(cv('royalTreasury'), 3, 'Royal Treasury scores 1 per 3 Gold');
  eq(cv('fortifiedRealm'), 2, 'Fortified Realm scores 2 per controlled Watchtower');
  eq(cv('marchBanners') >= 1, true, 'March of Banners scores controlled outer-rim hexes');
  eq(cv('heartland') >= 2, true, 'Heartland scores 2 per controlled hex within 2 steps of the Citadel');
  const withCh = D.computeFinalScores();
  const rr0 = withCh.rows.find(r => r.p === 0);
  eq(rr0.charterVP, rr0.charters.reduce((a, x) => a + x.score, 0), 'revealed Charters all score and sum into final total');
  ok(rr0.total === rr0.buildingVP + rr0.majorityVP + rr0.immediateVP + rr0.charterVP + rr0.stockVP, 'final total equals all five scoring categories');

  // Tiebreakers and shared victory.
  s = fresh(4, 'vance'); wipe(s);
  const tiePlains = [];
  s.hexes.forEach((h, i) => { if (h.terrain === 'plains') tiePlains.push(i); });
  const tieP = tiePlains[0];
  const tieP2 = tiePlains[1];
  giveHex(s, tieP, 0, 'settlement'); giveHex(s, tieP2, 1, 'settlement');
  s.players[0].influence = 2; s.players[1].influence = 3;
  let tie1 = D.computeFinalScores();
  eq(tie1.winners, [1], 'Influence is the first tiebreaker after equal total');
  s.players[1].influence = 2;
  s.players[0].resources.gold = 4; s.players[1].resources.gold = 2;
  let tie2 = D.computeFinalScores();
  // Gold 4 also adds Royal-treasury only if held as a Charter; there are no charters, so totals stay equal.
  eq(tie2.rows.find(r => r.p === 0).total, tie2.rows.find(r => r.p === 1).total, 'equal totals remain tied before Gold tiebreaker');
  eq(tie2.winners, [0], 'Gold is the third tiebreaker after equal Influence and Cathedrals');
  s.players[0].resources.gold = 2;
  let tie3 = D.computeFinalScores();
  ok(tie3.winners.includes(0) && tie3.winners.includes(1), 'fully tied sovereigns share the victory');

  return { total: results.length, passed: results.filter(r => r.ok).length, failed: results.filter(r => !r.ok) };
})()
`;
try {
  const res = await evaluate(testSource);
  console.log('Rules tests:', res.passed + '/' + res.total + ' passed');
  if (res.failed.length) {
    console.log('FAILURES:');
    for (const f of res.failed) console.log(' -', f.name, '::', f.detail);
    process.exitCode = 1;
  } else {
    console.log('All rules assertions passed.');
  }
} catch (err) {
  console.error('Test harness exception:', err.message);
  process.exitCode = 1;
}
try { await cdp('Browser.close'); } catch {}
await sleep(200); try { ws.close(); } catch {} chrome.kill(); fs.rmSync(profile, { recursive: true, force: true });
