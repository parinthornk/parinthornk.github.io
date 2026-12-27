import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const port = 10133 + Math.floor(Math.random() * 100);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-desktop-'));
const shots = path.join(root, 'tests', 'shots');
fs.mkdirSync(shots, { recursive: true });
const chrome = spawn('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', [
  '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
  '--remote-debugging-port=' + port, '--user-data-dir=' + profile, 'about:blank'
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 80 && !target; i++) { try { target = (await (await fetch('http://127.0.0.1:' + port + '/json/list')).json()).find((t) => t.type === 'page'); } catch {} if (!target) await sleep(200); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r, j) => { ws.addEventListener('open', r); ws.addEventListener('error', j); });
let id = 1; const pend = new Map();
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { const h = pend.get(m.id); pend.delete(m.id); m.error ? h.reject(new Error(JSON.stringify(m.error))) : h.resolve(m.result); } });
const cdp = (method, params = {}) => new Promise((resolve, reject) => { const i = id++; pend.set(i, { resolve, reject }); ws.send(JSON.stringify({ id: i, method, params })); });
async function ev(expression) { const r = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; }
async function shot(name) { const r = await cdp('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(shots, name), Buffer.from(r.data, 'base64')); console.log('shot', name); }
async function click(sel) { const ok = await ev(`(() => { const e=document.querySelector(${JSON.stringify(sel)}); if(!e||e.disabled) return false; e.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`); if (!ok) throw new Error('missing ' + sel); await sleep(120); }
await cdp('Page.enable'); await cdp('Runtime.enable');
await cdp('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await sleep(700);
await ev('localStorage.clear(); location.reload(); true'); await sleep(700);
await shot('50-desktop-home-1440.png');
await click('[data-action="start-game"]'); await sleep(300);
await shot('51-desktop-pick-1440.png');
await click('.pick-card[data-value="charter"]'); await click('[data-action="pick-confirm"]');
await sleep(800);
await shot('52-desktop-resolve-1440.png');
// Open the Codex while the Charter picker is waiting.
await ev(`(() => { document.querySelector('[data-action="open-codex"]').dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true,view:window})); return true; })()`);
await sleep(220);
await shot('53-codex-rules.png');
await click('[data-action="codex-tab"][data-value="orders"]'); await shot('54-codex-orders.png');
await click('[data-action="codex-tab"][data-value="scoring"]'); await shot('55-codex-scoring.png');
await click('[data-action="close-codex"]'); await sleep(120);
console.log('metrics at 1440:', await ev('JSON.stringify({iw:innerWidth,ih:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight})'));
await cdp('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await sleep(220);
await ev('window.scrollTo(0,0); true');
await shot('56-desktop-resolve-1280.png');
console.log('metrics at 1280:', await ev('JSON.stringify({iw:innerWidth,ih:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight,boardH:document.querySelector(".board-panel").offsetHeight,rightSH:document.querySelector(".right-rail").scrollHeight,rightCH:document.querySelector(".right-rail").clientHeight})'));
try { await cdp('Browser.close'); } catch {} await sleep(180); try { ws.close(); } catch {} chrome.kill(); fs.rmSync(profile, { recursive: true, force: true });
