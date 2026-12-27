import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const port = 10033 + Math.floor(Math.random() * 100);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-edge-'));
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--window-size=1440,900', 'about:blank'
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pollTarget() { for (let i = 0; i < 80; i++) { try { const t = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((x) => x.type === 'page'); if (t) return t; } catch {} await sleep(200); } throw new Error('no target'); }
const target = await pollTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
let nextId = 1; const pending = new Map(); const listeners = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const h = pending.get(msg.id); pending.delete(msg.id); msg.error ? h.reject(new Error(JSON.stringify(msg.error))) : h.resolve(msg.result); }
  else if (msg.method && listeners.has(msg.method)) for (const fn of listeners.get(msg.method)) fn(msg.params);
});
function cdp(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
async function evaluate(expression) { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
async function click(selector) {
  const ok = await evaluate(`(() => { const e=document.querySelector(${JSON.stringify(selector)}); if(!e || e.disabled) return false; e.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
  if (!ok) throw new Error('cannot click ' + selector);
  await sleep(110);
}
async function waitFor(expr, timeout = 15000) { const start = Date.now(); while (Date.now() - start < timeout) { if (await evaluate(`(() => { try { return !!(${expr}); } catch(e) { return false; } })()`)) return; await sleep(100); } throw new Error('timeout waiting for ' + expr); }
const results = [];
function check(name, cond, detail) { results.push({ name, ok: !!cond, detail: cond ? '' : String(detail || '') }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond ? '' : ' :: ' + detail)); }

await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await sleep(750);
await evaluate('localStorage.clear(); location.reload(); true');
await sleep(750);

/* A. Solis Court UI: toggle to +2 Prestige, back to drawing, select two, confirm. */
await click('[data-action="setup-house"][data-value="solis"]');
await evaluate(`(() => { document.querySelector('[data-action="start-game"]').click(); return true; })()`);
await waitFor("CCGame.state && CCGame.state.phase==='decree' && CCGame.state.pick");
let a = JSON.parse(await evaluate('JSON.stringify({house:CCGame.state.players[0].house,charters:CCGame.state.players[0].charters.length})'));
check('Solis setup grants the extra starting Charter', a.house === 'solis' && a.charters === 2, JSON.stringify(a));
await click('.pick-card[data-value="court"]');
await click('[data-action="pick-confirm"]');
await waitFor("CCGame.state.pending && CCGame.state.pending.type==='court'");
let before = JSON.parse(await evaluate('JSON.stringify({mode:CCGame.state.pending.solisMode,drawn:CCGame.state.pending.drawn.length,keep:CCGame.state.pending.keepCount,deck:CCGame.state.charterDeck.length})'));
check('Solis Court starts by drawing 3 and keeping 2', before.mode === 'draw' && before.drawn === 3 && before.keep === 2, JSON.stringify(before));
await click('[data-action="court-solis-mode"][data-value="vp"]');
let vpMode = JSON.parse(await evaluate(`JSON.stringify({mode:CCGame.state.pending.solisMode,drawn:CCGame.state.pending.drawn.length,deck:CCGame.state.charterDeck.length,enabled:!!document.querySelector('[data-action="court-confirm"]:not(:disabled)')})`));
check('Solis can switch Court to +2 Prestige and the undrawn cards return to the deck', vpMode.mode === 'vp' && vpMode.drawn === 0 && vpMode.deck === before.deck + 3 && vpMode.enabled, JSON.stringify(vpMode));
await click('[data-action="court-solis-mode"][data-value="draw"]');
let drawMode = JSON.parse(await evaluate('JSON.stringify({mode:CCGame.state.pending.solisMode,drawn:CCGame.state.pending.drawn.length,deck:CCGame.state.charterDeck.length})'));
check('Solis can switch back to drawing 3', drawMode.mode === 'draw' && drawMode.drawn === 3 && drawMode.deck === before.deck, JSON.stringify(drawMode));
await evaluate(`(() => { const b=document.querySelector('.charter-choice:not(.on)'); b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(100);
let oneSelected = JSON.parse(await evaluate(`JSON.stringify({keep:CCGame.state.pending.keepUids.length,enabled:!!document.querySelector('[data-action="court-confirm"]:not(:disabled)')})`));
check('Solis cannot confirm Court with only one of two Charters selected', oneSelected.keep === 1 && !oneSelected.enabled, JSON.stringify(oneSelected));
await evaluate(`(() => { const b=document.querySelector('.charter-choice:not(.on)'); b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(100);
await click('[data-action="court-confirm"]:not(:disabled)');
let afterCourt = JSON.parse(await evaluate('JSON.stringify({pending:CCGame.state.pending,charters:CCGame.state.players[0].charters.length,inf:CCGame.state.players[0].influence,herald:CCGame.state.herald,used:CCGame.state.players[0].solisVpUsed,orders:CCGame.state.players[0].orders})'));
check('Solis keeps 2 drawn Charters, gains 2 Influence and claims the First Herald', afterCourt.pending === null && afterCourt.charters === 4 && afterCourt.inf === 2 && afterCourt.herald === 0 && afterCourt.used === false, JSON.stringify(afterCourt));

/* B. Empowering a Charter through the interface. */
await evaluate(`(() => {
  CCGame.createGame({players:4, mode:'solo', house:'vance', name:'Power Tester'});
  const s = CCGame.state, D = CCGame._debug;
  s.phase = 'resolve'; s.pick = null; s.pending = null; s.activeIndex = 0;
  s.roundData.startHerald = 0; s.roundData.orderDone = [false, false, false, false];
  s.roundData.chosenOrders = ['charter', null, null, null];
  s.players[0].influence = 2;
  D.beginHumanOrder(0, 0, 'charter');
  return true;
})()`);
await sleep(150);
await click('[data-action="pending-empower"]');
let emp = JSON.parse(await evaluate('JSON.stringify({empowered:CCGame.state.pending.empowered,inf:CCGame.state.players[0].influence})'));
check('pending empower toggle arms the Charter bonus without spending early', emp.empowered && emp.inf === 2, JSON.stringify(emp));
await click('[data-action="pending-bonus"][data-value="stone"]');
const hexTarget = await evaluate('document.querySelector(".hex.target")?.getAttribute("data-idx")');
check('empowered Charter highlights a target', hexTarget != null, 'no target');
await evaluate(`document.querySelector('.hex.target').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); true`);
await sleep(150);
let afterCh = JSON.parse(await evaluate('JSON.stringify({pending:CCGame.state.pending,inf:CCGame.state.players[0].influence,order:CCGame.state.players[0].orders.charter,done:CCGame.state.roundData.orderDone[0],empoweredLog:CCGame.state.log.some(l=>l.text.includes("empowered (+1"))})'));
check('empowered Charter spends 1 Influence, applies its bonus and exhausts Charter', afterCh.pending === null && afterCh.inf === 1 && afterCh.order === 'exhausted' && afterCh.done === true && afterCh.empoweredLog, JSON.stringify(afterCh));

/* C. Empowering Raise, building once, and finishing via the interface. */
await sleep(800);
await evaluate(`(() => {
  CCGame.createGame({players:4, mode:'solo', house:'vance', name:'Raise Tester'});
  const s = CCGame.state, D = CCGame._debug;
  s.phase = 'resolve'; s.pick = null; s.pending = null; s.activeIndex = 0;
  s.roundData.startHerald = 0; s.roundData.orderDone = [false, false, false, false];
  s.roundData.chosenOrders = ['raise', null, null, null];
  s.roundData.eventId = 'bountiful';
  s.players[0].influence = 1;
  s.players[0].resources = { grain: 3, wood: 3, stone: 3, gold: 2 };
  D.beginHumanOrder(0, 0, 'raise');
  return true;
})()`);
await sleep(150);
await click('[data-action="pending-empower"]');
let raiseArmed = JSON.parse(await evaluate('JSON.stringify({emp:CCGame.state.pending.empowered,choice:CCGame.state.pending.bonusChoice,options:document.querySelectorAll(".option-card:not(:disabled)").length})'));
check('empowered Raise lists affordable structures', raiseArmed.emp && raiseArmed.choice === 'wood' && raiseArmed.options > 0, JSON.stringify(raiseArmed));
const beforeBuildings = await evaluate('CCGame.state.hexes.map(h=>h.building||"-").join(",")');
await click('.option-card:not(:disabled)');
await click('.hex.target');
let raised = JSON.parse(await evaluate('JSON.stringify({built:CCGame.state.pending && CCGame.state.pending.built,type:CCGame.state.pending && CCGame.state.pending.buildType,used:CCGame.state.pending && CCGame.state.pending.bonusDiscountUsed,inf:CCGame.state.players[0].influence,board:CCGame.state.hexes.map(h=>h.building||"-").join(",")})'));
check('a Raise structure is built immediately and its discount is marked', raised.built === 1 && raised.type === null && raised.used === true && raised.inf === 1 && raised.board !== beforeBuildings, JSON.stringify(Object.assign({}, raised, { board: undefined })));
await click('[data-action="raise-finish"]');
let afterRaise = JSON.parse(await evaluate('JSON.stringify({pending:CCGame.state.pending,inf:CCGame.state.players[0].influence,order:CCGame.state.players[0].orders.raise,done:CCGame.state.roundData.orderDone[0]})'));
check('finishing Raise spends the empowerment Influence and exhausts Raise', afterRaise.pending === null && afterRaise.inf === 0 && afterRaise.order === 'exhausted' && afterRaise.done === true, JSON.stringify(afterRaise));

/* D. Early end after the last Cathedral and the normal end after Season VI. */
await sleep(800);
let early = await evaluate(`(() => { CCGame.createGame({players:4,mode:'solo',house:'vance',name:'Finale'}); const s=CCGame.state,D=CCGame._debug; s.phase='upkeep'; s.round=2; s.roundData.lastCathedralBuilt=true; D.finishRound(); return {phase:s.phase,rounds:s.finalScores.roundsPlayed,rows:s.finalScores.rows.length}; })()`);
check('the last Cathedral ends the game after that season', early.phase === 'gameover' && early.rounds === 2 && early.rows === 4, JSON.stringify(early));
let normal = await evaluate(`(() => { CCGame.createGame({players:4,mode:'solo',house:'vance',name:'Finale'}); const s=CCGame.state,D=CCGame._debug; s.phase='upkeep'; s.round=6; s.roundData.lastCathedralBuilt=false; D.finishRound(); return {phase:s.phase,rounds:s.finalScores.roundsPlayed,rows:s.finalScores.rows.length,winners:s.winnerIds.length}; })()`);
check('after Season VI the game proceeds to final scoring', normal.phase === 'gameover' && normal.rounds === 6 && normal.rows === 4 && normal.winners >= 1, JSON.stringify(normal));

/* E. Save and reload in the middle of a game resumes the same state and pick modal. */
await cdp('Page.reload'); await sleep(800);
let resumed = JSON.parse(await evaluate('JSON.stringify({phase:CCGame.state.phase,round:CCGame.state.round,gameover:CCGame.state.phase==="gameover",modal:!!document.querySelector(".results-card"),winners:CCGame.state.winnerIds})'));
check('reloading a finished game restores final scores and the results dialog', resumed.gameover && resumed.modal && resumed.winners.length >= 1, JSON.stringify(resumed));
await evaluate(`(() => { CCGame.createGame({players:4,mode:'solo',house:'vance',name:'Persistent'}); CCGame._debug.save(); return true; })()`);
await sleep(120);
let savedBefore = await evaluate('JSON.stringify({round:CCGame.state.round,phase:CCGame.state.phase,players:CCGame.state.players.map(p=>p.name),event:CCGame.state.roundData.eventId,deck:CCGame.state.charterDeck.length})');
await cdp('Page.reload'); await sleep(800);
let savedAfter = await evaluate('JSON.stringify({round:CCGame.state.round,phase:CCGame.state.phase,players:CCGame.state.players.map(p=>p.name),event:CCGame.state.roundData.eventId,deck:CCGame.state.charterDeck.length,pick:!!document.querySelector(".pick-modal")})');
check('reloading a saved game in the Decree phase restores the same realm and pick dialog', savedBefore === savedAfter.replace(/,"pick":true/, ''), savedBefore + ' vs ' + savedAfter);
const pickFlag = JSON.parse(savedAfter).pick;
check('the resumed Decree screen displays the Order picker', pickFlag === true, savedAfter);

const failed = results.filter((r) => !r.ok);
console.log('UI edge tests:', results.length - failed.length + '/' + results.length + ' passed');
if (failed.length) process.exitCode = 1;
try { await cdp('Browser.close'); } catch {}
await sleep(200); try { ws.close(); } catch {} chrome.kill(); fs.rmSync(profile, { recursive: true, force: true });
