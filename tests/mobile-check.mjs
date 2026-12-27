import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const port = 9933 + Math.floor(Math.random() * 100);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-mobile-'));
const shots = path.join(root, 'tests', 'shots');
fs.mkdirSync(shots, { recursive: true });
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 80 && !target; i++) {
  try { target = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page'); } catch {}
  if (!target) await sleep(200);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
let id = 1; const pend = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const h = pend.get(m.id); pend.delete(m.id); m.error ? h.reject(new Error(JSON.stringify(m.error))) : h.resolve(m.result); } });
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const i = id++; pend.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
async function evalPage(expression) { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
async function shot(name) { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64')); console.log('shot', name); }
await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await sleep(800);
await evalPage('localStorage.clear(); location.reload(); true');
await sleep(800);
console.log('home metrics:', await evalPage('JSON.stringify({iw:innerWidth,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight})'));
await shot('40-mobile-home.png');
await evalPage(`(() => { const e=document.getElementById('setup-name'); e.value='Mobile Monarch'; e.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('[data-action="start-game"]').click(); return true; })()`);
await sleep(350);
console.log('pick metrics:', await evalPage('JSON.stringify({iw:innerWidth,sw:document.documentElement.scrollWidth,mh:document.querySelector(".modal-card").offsetHeight,wh:innerHeight})'));
await shot('41-mobile-pick.png');
await evalPage(`(() => { document.querySelector('.pick-card[data-value="charter"]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(100);
await evalPage(`(() => { document.querySelector('[data-action="pick-confirm"]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(160);
await evalPage(`(() => { const t=document.querySelector('.hex.target'); if(t) t.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(1000);
await evalPage('CCGame.state.pending=null; CCGame.state.aiMuster=null; CCGame._debug.render(); window.scrollTo(0,0); true');
await sleep(150);
console.log('game metrics:', await evalPage('JSON.stringify({iw:innerWidth,sw:document.documentElement.scrollWidth,bodyW:document.body.scrollWidth,bw:document.querySelector(".board-panel").offsetWidth,svgW:document.querySelector("#realm-svg").getBoundingClientRect().width})'));
await shot('42-mobile-game.png');
try { await cdp('Browser.close'); } catch {} await sleep(180); try { ws.close(); } catch {} chrome.kill(); fs.rmSync(profile, { recursive: true, force: true });
