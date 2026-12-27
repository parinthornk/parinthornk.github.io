import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9433 + Math.floor(Math.random() * 400);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-visual-'));
const shots = path.join(root, 'tests', 'shots');
fs.mkdirSync(shots, { recursive: true });
const chrome = spawn(chromePath, [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profile, '--window-size=1440,900', 'about:blank'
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
let nextId = 1; const pending = new Map(); const listeners = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) { const h = pending.get(msg.id); pending.delete(msg.id); msg.error ? h.reject(new Error(JSON.stringify(msg.error))) : h.resolve(msg.result); }
  else if (msg.method && listeners.has(msg.method)) for (const fn of listeners.get(msg.method)) fn(msg.params);
});
function cdp(method, params = {}) { const id = nextId++; return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }); }
function once(method, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const fn = (p) => { clearTimeout(timer); listeners.get(method).delete(fn); resolve(p); };
    if (!listeners.has(method)) listeners.set(method, new Set()); listeners.get(method).add(fn);
    const timer = setTimeout(() => { listeners.get(method).delete(fn); reject(new Error('timeout ' + method)); }, timeout);
  });
}
async function evaluate(expression) {
  const res = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}
async function shot(name) { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64')); console.log('shot', name); }
async function clickSelector(sel) {
  const ok = await evaluate(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
  if (!ok) throw new Error('missing selector ' + sel);
  await sleep(100);
}
async function waitFor(expr, timeout = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await evaluate(`(() => { try { return !!(${expr}); } catch(e) { return false; } })()`)) return true;
    await sleep(120);
  }
  throw new Error('waitFor timed out: ' + expr + ' state=' + await evaluate('JSON.stringify({phase:CCGame.state?.phase,round:CCGame.state?.round,activeIndex:CCGame.state?.activeIndex,pending:CCGame.state?.pending,skirmish:CCGame.state?.skirmish,upkeepDraft:!!CCGame.state?.upkeepDraft,pick:CCGame.state?.pick})'));
}

await cdp('Page.enable'); await cdp('Runtime.enable');
const loaded = once('Page.loadEventFired');
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await loaded; await sleep(350);
await evaluate(`(() => { localStorage.clear(); return true; })()`);
await cdp('Page.reload'); await sleep(600);
await evaluate(`(() => { const el=document.getElementById('setup-name'); el.value='King Rowan'; el.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-action="start-game"]').click(); return true; })()`);
await sleep(300);
await clickSelector('.pick-card[data-value="trade"]');
await clickSelector('[data-action="pick-confirm"]');
await waitFor("CCGame.state.pending && CCGame.state.pending.type==='trade'", 12000);
await shot('10-trade.png');
console.log('trade buttons:', await evaluate(`JSON.stringify(Array.from(document.querySelectorAll('.modal-card [data-action]')).filter(e=>!e.disabled).map(e=>({a:e.dataset.action,v:e.dataset.value,r:e.dataset.res,text:e.textContent.trim().slice(0,40)})))`));
// Swear a pact with the right neighbour (always a table neighbour) and do one market exchange if possible.
await clickSelector('[data-action="trade-pact"][data-value="1"]');
const bought = await evaluate(`(() => { const b=document.querySelector('[data-action="trade-buy"]:not(:disabled)'); if(b){b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));return true;} return false; })()`);
if (bought) await sleep(120);
await shot('11-trade-pact.png');
await clickSelector('[data-action="trade-confirm"]');
await waitFor("CCGame.state.phase==='upkeep' && CCGame.state.upkeepDraft", 20000);
await shot('12-upkeep.png');
console.log('upkeep state:', await evaluate('JSON.stringify({player:CCGame.state.upkeepDraft.player,event:CCGame.state.roundData.eventId,raider:CCGame.state.upkeepDraft.raiderPending,tax:CCGame.state.upkeepDraft.taxPending,marketButtons:document.querySelectorAll(".market-actions .btn:not(:disabled)").length,recallButtons:document.querySelectorAll("[data-action=upkeep-recall]:not(:disabled)").length})'));
// Use one market exchange or recall if possible, to visualise the post-action modal too.
const extra = await evaluate(`(() => { const b=document.querySelector('[data-action="upkeep-buy"]:not(:disabled)') || document.querySelector('[data-action="upkeep-sell"]:not(:disabled)'); if(b){b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));return b.dataset.action;} return ''; })()`);
if (extra) await sleep(120);
console.log('upkeep extra:', extra);
await shot('13-upkeep-after.png');
const ended = await evaluate(`(() => { const b=document.querySelector('[data-action="upkeep-end"]:not(:disabled)'); if(!b) return false; b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
if (!ended) {
  // Settle an obligation and try ending.
  for (let k = 0; k < 5 && !(await evaluate('!!document.querySelector("[data-action=upkeep-end]:not(:disabled)")')); k++) {
    await evaluate(`(() => { const b=document.querySelector('[data-action="upkeep-raider"]:not(:disabled)') || document.querySelector('[data-action="upkeep-tax-pay"]:not(:disabled)') || document.querySelector('[data-action="upkeep-tax-discard-pick"]:not(:disabled)'); if(b){b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));return true;} return false; })()`);
    await sleep(150);
  }
  await sleep(100);
  await shot('12b-upkeep-settled.png');
  await clickSelector('[data-action="upkeep-end"]:not(:disabled)');
}
await waitFor("CCGame.state.phase==='decree' && CCGame.state.pick && CCGame.state.pick.stage==='pick'", 20000);
await shot('14-round2-pick.png');
console.log('round2 state:', await evaluate('JSON.stringify({round:CCGame.state.round,event:CCGame.state.roundData.eventId,herald:CCGame.state.herald,players:CCGame.state.players.map(p=>({n:p.name,human:p.isHuman,gold:p.resources.gold,inf:p.influence,orders:p.orders,pact:p.pact}))})'));

/* ---- Court in round 2 (Trade is exhausted, so Court has something to recall) ---- */
await clickSelector('.pick-card[data-value="court"]');
await clickSelector('[data-action="pick-confirm"]');
await waitFor("CCGame.state.pending && CCGame.state.pending.type==='court'", 12000);
await shot('15-court.png');
await evaluate(`(() => { const b=document.querySelector('.charter-choice:not(.on)'); if(b) b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(120);
await shot('16-court-selected.png');
await clickSelector('[data-action="court-confirm"]:not(:disabled)');

async function settleUntilPick(targetRound) {
  for (let step = 0; step < 40; step++) {
    await sleep(300);
    const info = JSON.parse(await evaluate('JSON.stringify({phase:CCGame.state.phase,round:CCGame.state.round,pick:!!CCGame.state.pick,pickStage:CCGame.state.pick&&CCGame.state.pick.stage,draft:!!CCGame.state.upkeepDraft,sk:CCGame.state.skirmish&&CCGame.state.skirmish.stage})'));
    if (info.phase === 'decree' && info.pick && info.round === targetRound && info.pickStage === 'pick') return;
    if (info.sk) {
      await evaluate(`(() => { const sk=CCGame.state.skirmish; const a=sk.stage==='defenderPass'?'skirmish-defender-ready':sk.stage==='defenderCommit'?'skirmish-defender':sk.stage==='attackerCommit'?'skirmish-attacker':sk.stage==='retreat'?'skirmish-retreat':'skirmish-continue'; const bs=Array.from(document.querySelectorAll('[data-action="'+a+'"]:not(:disabled)')); if(bs.length){const b=bs[bs.length-1]; b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));} return true; })()`);
      continue;
    }
    if (info.phase === 'upkeep' && info.draft) {
      for (let k = 0; k < 8; k++) {
        const opened = await evaluate(`(() => { const d=CCGame.state.upkeepDraft; const b=document.querySelector('[data-action="upkeep-raider"]:not(:disabled)') || document.querySelector('[data-action="upkeep-tax-pay"]:not(:disabled)') || document.querySelector('[data-action="upkeep-tax-discard-pick"]:not(:disabled)'); if(b){b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));return true;} return false; })()`);
        if (!opened) break;
        await sleep(100);
      }
      const end = await evaluate(`(() => { const b=document.querySelector('[data-action="upkeep-end"]:not(:disabled)'); if(b){b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window}));return true;} return false; })()`);
      if (!end) await shot('debug-upkeep-stuck.png');
      continue;
    }
  }
  throw new Error('did not reach pick for round ' + targetRound);
}
await settleUntilPick(3);
await shot('17-round3-pick.png');

/* ---- Muster in round 3 ---- */
await clickSelector('.pick-card[data-value="muster"]');
await clickSelector('[data-action="pick-confirm"]');
await waitFor("CCGame.state.pending && CCGame.state.pending.type==='muster'", 16000);
await shot('18-muster-recruit.png');
const placed = await evaluate(`(() => { const b=document.querySelector('.hex.target'); if(!b) return false; b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
console.log('muster placed target:', placed);
await sleep(120);
await clickSelector('[data-action="muster-begin-move"]');
await sleep(150);
await shot('19-muster-move.png');
const originClicked = await evaluate(`(() => { const b=document.querySelector('.hex.origin-option'); if(!b) return false; b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(150);
await shot('20-muster-origin.png');
const dangerCount = await evaluate('document.querySelectorAll(".hex.target-danger").length');
const targetCount = await evaluate('document.querySelectorAll(".hex.target").length');
console.log('muster origin:', originClicked, 'danger targets:', dangerCount, 'targets:', targetCount);
if (dangerCount > 0) {
  await clickSelector('.hex.target-danger');
  await sleep(200);
  await shot('21-skirmish-attacker.png');
  await evaluate(`(() => { const bs=Array.from(document.querySelectorAll('[data-action="skirmish-attacker"]:not(:disabled)')); if(bs.length){ const b=bs[bs.length-1]; b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true;} return false; })()`);
  await sleep(450);
  await shot('22-skirmish-result.png');
  if (await evaluate('!!document.querySelector("[data-action=skirmish-continue]")')) await clickSelector('[data-action="skirmish-continue"]');
  await sleep(200);
}
if (await evaluate('!!document.querySelector("[data-action=muster-finish]")')) await clickSelector('[data-action="muster-finish"]');
await shot('23-after-muster.png');
console.log('after muster state:', await evaluate('JSON.stringify({phase:CCGame.state.phase,round:CCGame.state.round,pending:CCGame.state.pending,log:CCGame.state.log.slice(-4)})'));

try { await cdp('Browser.close'); } catch {}
await sleep(200); try { ws.close(); } catch {} chrome.kill(); fs.rmSync(profile, { recursive: true, force: true });
