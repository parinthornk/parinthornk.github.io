import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9333 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-cdp-'));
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
      const target = list.find((t) => t.type === 'page');
      if (target) return target;
    } catch {}
    await sleep(200);
  }
  throw new Error('Chrome DevTools target never appeared');
}

const target = await pollTarget();
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve); ws.addEventListener('error', reject); });
let nextId = 1;
const pending = new Map();
const listeners = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  } else if (msg.method && listeners.has(msg.method)) {
    for (const fn of listeners.get(msg.method)) fn(msg.params);
  }
});
function cdp(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
function once(method, timeout = 10000) {
  return new Promise((resolve, reject) => {
    const fn = (params) => { clearTimeout(timer); listeners.get(method).delete(fn); resolve(params); };
    if (!listeners.has(method)) listeners.set(method, new Set());
    listeners.get(method).add(fn);
    const timer = setTimeout(() => { listeners.get(method).delete(fn); reject(new Error('timeout ' + method)); }, timeout);
  });
}
async function evaluate(expression) {
  const res = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (res.exceptionDetails) {
    throw new Error('Page exception: ' + (res.exceptionDetails.exception?.description || res.exceptionDetails.text));
  }
  return res.result.value;
}
async function shot(name) {
  const res = await cdp('Page.captureScreenshot', { format: 'png' });
  const file = path.join(shots, name);
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  console.log('screenshot', file);
}
async function click(selector) {
  const ok = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, view:window})); return true; })()`);
  if (!ok) throw new Error('Selector not found: ' + selector);
  await sleep(80);
}
async function clickAction(action, value) {
  const ok = await evaluate(`(() => { const sel = ${JSON.stringify('[data-action="' + action + '"]')}; let nodes = Array.from(document.querySelectorAll(sel)); if (${JSON.stringify(value !== undefined)}) nodes = nodes.filter(n => n.dataset.value === ${JSON.stringify(value == null ? '' : String(value))}); const el = nodes[0]; if (!el) return false; el.dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, view:window})); return true; })()`);
  if (!ok) throw new Error('Action not found: ' + action + ' ' + value);
  await sleep(80);
}

await cdp('Page.enable');
await cdp('Runtime.enable');
const loaded = once('Page.loadEventFired');
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await loaded;
await sleep(400);

console.log('page title:', await evaluate('document.title'));
console.log('home title:', await evaluate('document.querySelector(".home-title")?.textContent.trim()'));
await shot('01-home.png');

// Start a 4-player solo game with the default house.
await evaluate(`(() => { const el = document.getElementById('setup-name'); el.value = 'Queen Ada'; el.dispatchEvent(new Event('input', {bubbles:true})); return true; })()`);
await clickAction('start-game');
await sleep(250);
await shot('02-pick.png');
console.log('after start:', await evaluate('JSON.stringify({phase:CCGame.state.phase, round:CCGame.state.round, players:CCGame.state.players.map(p=>p.name), event:CCGame.state.roundData.eventId, pick:!!CCGame.state.pick, picks:CCGame.state.pick})'));

// Choose Charter as first order, then inspect whatever screen follows.
await clickAction('pick-select', 'charter');
await shot('03-pick-selected.png');
await clickAction('pick-confirm');
await sleep(900);
await shot('04-resolve-start.png');
console.log('after confirm:', await evaluate('JSON.stringify({phase:CCGame.state.phase, activeIndex:CCGame.state.activeIndex, pending:CCGame.state.pending, skirmish:CCGame.state.skirmish, aiMuster:CCGame.state.aiMuster, log:CCGame.state.log.slice(-5)})'));

// Close everything down.
try { await cdp('Browser.close'); } catch {}
await sleep(250);
try { ws.close(); } catch {}
chrome.kill();
fs.rmSync(profile, { recursive: true, force: true });
