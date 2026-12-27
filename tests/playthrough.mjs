import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const chromePath = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = 9833 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-play-'));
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
  throw new Error('Chrome target not found');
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
    const h = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? h.reject(new Error(JSON.stringify(msg.error))) : h.resolve(msg.result);
  } else if (msg.method && listeners.has(msg.method)) for (const fn of listeners.get(msg.method)) fn(msg.params);
});
function cdp(method, params = {}) {
  const id = nextId++;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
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
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}
async function shot(name) {
  const res = await cdp('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(shots, name), Buffer.from(res.data, 'base64'));
  console.log('screenshot', name);
}
await cdp('Page.enable');
await cdp('Runtime.enable');
const loaded = once('Page.loadEventFired');
await cdp('Page.navigate', { url: 'file:///' + root.replace(/\\/g, '/') + '/index.html' });
await loaded;
await sleep(350);
await evaluate(`(() => { localStorage.clear(); return true; })()`);
await cdp('Page.reload');
await sleep(600);
const wantPlayers = Number(process.env.PLAYERS || 4);
const wantMode = process.env.MODE || 'solo';
await evaluate(`(() => {
  document.querySelector('[data-action="setup-players"][data-value="${wantPlayers}"]').click();
  document.querySelector('[data-action="setup-mode"][data-value="${wantMode}"]').click();
  const el = document.getElementById('setup-name');
  if (el) { el.value = 'Queen Ada'; el.dispatchEvent(new Event('input', {bubbles:true})); }
  document.querySelector('[data-action="start-game"]').click();
  return true;
})()`);
await sleep(300);

const botSource = `
(async function bot() {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const S = () => CCGame.state;
  const q = (sel) => document.querySelector(sel);
  const fire = (el) => { if (!el) throw new Error('fire: missing element'); el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window })); };
  const A = (name) => document.querySelector('[data-action="' + name + '"]');
  window.__botLog = [];
  const log = (s) => { if (window.__botLog.length < 260) window.__botLog.push(s); };
  let it = 0;
  let lastProgress = '';
  let stuck = 0;
  while (it++ < 7000) {
    const s = S();
    if (!s) break;
    if (s.phase === 'gameover') { log('GAMEOVER round ' + s.round + ' winners ' + JSON.stringify(s.winnerIds)); break; }
    const sig = [s.phase, s.round, s.activeIndex, s.pending && s.pending.type, s.upkeepIndex, s.skirmish && s.skirmish.stage, s.pick && s.pick.stage].join('|');
    if (sig === lastProgress) stuck++; else { stuck = 0; lastProgress = sig; }
    if (stuck > 240) { log('STUCK ' + sig); log('body: ' + document.body.innerText.slice(0, 700)); break; }
    try {
      if (s.skirmish) {
        const sk = s.skirmish;
        if (sk.stage === 'defenderPass') {
          fire(A('skirmish-defender-ready'));
        } else if (sk.stage === 'defenderCommit' || sk.stage === 'attackerCommit') {
          const action = sk.stage === 'defenderCommit' ? 'skirmish-defender' : 'skirmish-attacker';
          const buttons = Array.from(document.querySelectorAll('[data-action="' + action + '"]:not(:disabled)'));
          if (!buttons.length) throw new Error('No enabled commit buttons');
          fire(buttons[buttons.length - 1]);
        } else if (sk.stage === 'retreat') {
          const r = Array.from(document.querySelectorAll('[data-action="skirmish-retreat"]:not(:disabled)'));
          fire(r[0]);
        } else if (sk.stage === 'result') {
          log('skirmish result ' + sk.result.aTotal + '-' + sk.result.dTotal + ' winner=' + (sk.result.attackerWins ? sk.attacker : sk.defender));
          fire(A('skirmish-continue'));
        }
        await sleep(120);
        continue;
      }
      if (s.phase === 'decree' && s.pick) {
        if (s.pick.stage === 'pass') {
          fire(A('pick-ready'));
          log('pick-ready player ' + s.pick.queue[s.pick.idx]);
        } else {
          const cycle = ['charter', 'raise', 'harvest', 'muster', 'trade', 'court'];
          const desired = cycle[(s.round - 1) % 6];
          let card = q('.pick-card[data-value="' + desired + '"]:not(:disabled)');
          if (!card) card = q('.pick-card:not(:disabled)');
          const who = s.pick.queue[s.pick.idx];
          const picked = card.dataset.value;
          fire(card);
          await sleep(40);
          fire(A('pick-confirm'));
          log('pick round ' + s.round + ' player ' + who + ' -> ' + picked);
        }
      } else if (s.pending) {
        const p = s.pending;
        if (p.type === 'charter') {
          const t = q('.hex.target');
          if (t) fire(t); else fire(A('pending-forfeit'));
        } else if (p.type === 'raise') {
          if (p.buildType) {
            const t = q('.hex.target');
            if (t) fire(t); else fire(A('raise-cancel-type'));
          } else {
            const opt = q('.option-card:not(:disabled)');
            if (opt) fire(opt);
            else {
              const fin = q('[data-action="raise-finish"]:not(:disabled)');
              if (fin) fire(fin); else { log('raise has no enabled finish/option'); break; }
            }
          }
        } else if (p.type === 'harvest') {
          const targets = Array.from(document.querySelectorAll('.hex.target:not(.picked)'));
          if (p.selected.length < 3 && targets.length) fire(targets[0]);
          else fire(A('harvest-confirm'));
        } else if (p.type === 'muster') {
          if (p.stage === 'recruit') {
            const t = q('.hex.target');
            if (p.recruited < 1 && t) fire(t); else fire(A('muster-begin-move'));
          } else if (p.stage === 'move') {
            if (p.origin == null) {
              const o = q('.hex.origin-option');
              if (o) fire(o); else fire(A('muster-finish'));
            } else {
              const d = q('.hex.target-danger') || q('.hex.target');
              if (d) fire(d); else fire(A('muster-finish'));
            }
          }
        } else if (p.type === 'trade') {
          const buy = q('[data-action="trade-buy"]:not(:disabled)');
          const sell = q('[data-action="trade-sell"]:not(:disabled)');
          if (buy) fire(buy);
          else if (sell) fire(sell);
          else fire(A('trade-confirm'));
        } else if (p.type === 'court') {
          const solis = q('.solis-choice');
          if (solis && p.solisMode === 'vp') {
            // Solis VP path is already valid.
            fire(A('court-confirm'));
          } else {
            const confirm = q('[data-action="court-confirm"]:not(:disabled)');
            if (confirm) fire(confirm);
            else {
              const pick = q('.charter-choice:not(.on)');
              if (pick) fire(pick); else { log('court cannot select more'); break; }
            }
          }
        }
      } else if (s.phase === 'upkeep' && s.upkeepDraft) {
        const d = s.upkeepDraft;
        if (d.raiderPending) {
          const b = q('[data-action="upkeep-raider"]:not(:disabled)');
          if (b) fire(b);
        } else if (d.taxPending) {
          const pay = q('[data-action="upkeep-tax-pay"]:not(:disabled)');
          if (pay) fire(pay);
          else {
            const pick = q('[data-action="upkeep-tax-discard-pick"]:not(:disabled)');
            if (pick) fire(pick); else { log('tax stuck'); break; }
          }
        } else {
          const buy = q('[data-action="upkeep-buy"]:not(:disabled)');
          const sell = q('[data-action="upkeep-sell"]:not(:disabled)');
          const recall = q('[data-action="upkeep-recall"]:not(:disabled)');
          const end = q('[data-action="upkeep-end"]:not(:disabled)');
          if (buy) fire(buy);
          else if (sell) fire(sell);
          else if (recall) fire(recall);
          else if (end) fire(end);
          else { log('upkeep no available action'); break; }
        }
      } else {
        await sleep(140);
        continue;
      }
      await sleep(95);
    } catch (err) {
      log('ERROR at ' + sig + ': ' + (err && err.stack || err));
      break;
    }
  }
  log('iterations ' + it);
  return { log: window.__botLog, stateSummary: S() ? { phase: S().phase, round: S().round, activeIndex: S().activeIndex, pending: S().pending && S().pending.type, error: window.__lastError || null } : null };
})()
`;

let result;
try {
  result = await evaluate(botSource);
  console.log(JSON.stringify(result, null, 2));
} catch (err) {
  console.error('BOT EXCEPTION:', err.message);
  console.log('STATE:', await evaluate('JSON.stringify({phase:CCGame.state?.phase,round:CCGame.state?.round,pending:CCGame.state?.pending,skirmish:CCGame.state?.skirmish,upkeepDraft:CCGame.state?.upkeepDraft,pick:CCGame.state?.pick,log:CCGame.state?.log.slice(-6)})'));
}
await sleep(500);
await shot('05-after-playthrough.png');
console.log('final state:', await evaluate('JSON.stringify({phase:CCGame.state?.phase,round:CCGame.state?.round,winners:CCGame.state?.winnerIds,scoreCount:CCGame.state?.finalScores?.rows?.length,log:CCGame.state?.log.slice(-8)})'));
try { await cdp('Browser.close'); } catch {}
await sleep(250);
try { ws.close(); } catch {}
chrome.kill();
fs.rmSync(profile, { recursive: true, force: true });
