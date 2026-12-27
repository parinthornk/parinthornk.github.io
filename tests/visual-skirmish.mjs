import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9733 + Math.floor(Math.random() * 180);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-skir-'));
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
async function shot(name) { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64')); console.log('shot', name); }
await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await sleep(700);
await evaluate(`(() => { CCGame.createGame({players:4, mode:'solo', house:'vance', name:'Queen Ada'}); return true; })()`);
await sleep(200);
const setupInfo = await evaluate(`
(() => {
  const s = CCGame.state;
  const pair = [s.hexes.findIndex(h => h.terrain === 'forest' && h.dist < s.maxDist), -1];
  pair[1] = s.hexes[pair[0]].nb.find(j => j !== s.centerIndex);
  const origin = pair[0], target = pair[1];
  s.hexes.forEach(h => { h.building = null; h.buildingOwner = null; h.banners.fill(0); });
  s.hexes[target].terrain = 'plains';
  s.hexes[origin].banners[0] = 4; s.hexes[target].banners[1] = 2;
  s.phase = 'resolve'; s.pick = null; s.skirmish = null; s.aiMuster = null; s.upkeepDraft = null; s.upkeepIndex = null;
  s.activeIndex = 0; s.roundData.startHerald = 0; s.roundData.eventId = 'bountiful';
  s.roundData.chosenOrders = ['muster', 'harvest', 'harvest', 'harvest'];
  s.roundData.orderDone = [false, false, false, false];
  s.roundData.musterBonus.fill(false); s.roundData.musterBonus[0] = true;
  s.players[0].resources.gold = 2; s.players[1].resources.gold = 2;
  s.players[0].influence = 2;
  s.pending = { type:'muster', player:0, pos:0, stage:'move', empowered:true, bonusCommitted:true, recruited:2, locked:{}, origin:origin, count:3, wasLockedOut:false };
  CCGame._debug.render();
  return {origin, target, targetName:s.hexes[target].terrain, owner:CCGame._debug.controllerOf(s.hexes[target])};
})()
`);
console.log('setup', setupInfo);
await sleep(180);
await shot('30-pre-skirmish.png');
await evaluate('(() => { const s=CCGame.state; const p=s.pending; CCGame._debug.startSkirmish({attacker:0, defender:1, origin:p.origin, target:s.hexes.findIndex((h,i)=>i!==p.origin && h.banners[1]===2), count:3, context:"humanMuster"}); return true; })()');
await sleep(180);
console.log('stage after start:', await evaluate('CCGame.state.skirmish.stage'));
await shot('31-skirmish-commit.png');
await evaluate('CCGame._debug.submitAttackerGold(1)');
await sleep(180);
console.log('stage after commit:', await evaluate('JSON.stringify({stage:CCGame.state.skirmish.stage,result:CCGame.state.skirmish.result&&{w:CCGame.state.skirmish.result.attackerWins,a:CCGame.state.skirmish.result.aTotal,d:CCGame.state.skirmish.result.dTotal}} )'));
await shot('32-skirmish-result.png');
await evaluate(`(() => { const b=document.querySelector('[data-action="skirmish-continue"]'); if(b) b.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(160);
await shot('33-after-skirmish.png');

/* ---- Now let an AI Muster attack the human so the defender commits privately ---- */
await evaluate(`
(() => {
  const s = CCGame.state; const D = CCGame._debug;
  s.skirmish = null; s.pending = null;
  const oldTarget = s.hexes.findIndex(h => h.banners[1] > 0) >= 0 ? s.hexes.findIndex(h => h.banners[1] > 0) : s.hexes.findIndex(h => h.terrain === 'plains');
  // Rebuild a clean two-hex duel: AI attacker at origin, human defender at target.
  s.hexes.forEach(h => { h.building = null; h.buildingOwner = null; h.banners.fill(0); });
  const origin = s.hexes.findIndex(h => h.dist === 2 && h.nb.some(j => s.hexes[j].dist === 1));
  const target = s.hexes[origin].nb.find(j => j !== s.centerIndex);
  s.hexes[origin].banners[1] = 3; s.hexes[target].banners[0] = 1;
  s.players[0].resources.gold = 2; s.players[1].resources.gold = 2;
  s.roundData.musterBonus.fill(false); s.roundData.musterBonus[1] = true;
  s.aiMuster = { p:1, locked:{}, moves:1 };
  D.startSkirmish({attacker:1, defender:0, origin:origin, target:target, count:2, context:'aiMuster', attackerGold:1});
  return {origin, target};
})()
`);
await sleep(180);
console.log('defender stage:', await evaluate('CCGame.state.skirmish.stage'));
await shot('34-skirmish-defend.png');
await evaluate('CCGame._debug.submitDefenderGold(2)');
await sleep(180);
await shot('35-skirmish-defender-result.png');
console.log('final skirmish result:', await evaluate('JSON.stringify(CCGame.state.skirmish && CCGame.state.skirmish.result && {w:CCGame.state.skirmish.result.attackerWins,a:CCGame.state.skirmish.result.aTotal,d:CCGame.state.skirmish.result.dTotal})'));

try { await cdp('Browser.close'); } catch {}
await sleep(200); try { ws.close(); } catch {} chrome.kill(); fs.rmSync(profile, { recursive: true, force: true });
