/* 简历闪填 · iframe / TinyMCE 编辑器测试
 * 场景：牛客等站点用 TinyMCE，编辑区在一个同源 iframe 里（mce_0_ifr）。
 * iframe 内部的事件不冒泡到主文档，验证扩展能不能照样填进去。
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE } from '../lib/edge.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const EXT_DIR = process.env.AF_EXT || ROOT;
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-frame');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9339;
const HTTP_PORT = 8771;

const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));
const SELF_INTRO = RESUME.personal.self_introduction || '';
const NAME = RESUME.personal.name || '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nows = (s) => String(s || '').replace(/\s+/g, '');
const trunc = (s) => { const t = String(s ?? ''); return t.length > 70 ? t.slice(0, 70) + '…' : t; };

let pass = 0, fail = 0;
const failures = [];
function eq(name, actual, expected) {
  const good = String(actual) === String(expected);
  if (good) { pass++; console.log(`  ✅ ${name}  →  ${trunc(actual)}`); return true; }
  fail++; failures.push({ name, detail: `期望 ${expected} / 实际 ${actual}` });
  console.log(`  ❌ ${name}
      期望 ${trunc(expected)}
      实际 ${trunc(actual)}`);
  return false;
}
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); return true; }
  fail++; failures.push({ name, detail: String(detail) });
  console.log(`  ❌ ${name}   (${trunc(detail)})`);
  return false;
}

const PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>iframe 测试</title>
<style>
body{font:13px/1.7 "Microsoft YaHei",system-ui,sans-serif;margin:0;padding:16px 22px;background:#f6f8fb}
fieldset{background:#fff;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 12px;padding:8px 14px}
.toolbar{display:flex;gap:6px;padding:4px 0}
.toolbar b,.toolbar i,.toolbar u{display:inline-block;width:20px;text-align:center;border:1px solid #dbe3ec;border-radius:4px;background:#fff}
iframe{border:1px solid #cbd5e1;border-radius:6px;width:420px;height:110px;background:#fff}
</style></head><body>
<h1 style="font-size:16px;margin:0 0 8px">iframe / TinyMCE 测试</h1>

<fieldset><legend>1. 模拟 TinyMCE（mce_0_ifr）</legend>
  <div class="toolbar"><b>B</b><i>I</i><u>U</u><b>≡</b></div>
  <iframe id="mce_0_ifr"></iframe>
</fieldset>

<fieldset><legend>2. 普通 iframe 里的 textarea</legend>
  <iframe id="plain_ifr"></iframe>
</fieldset>

<script>
// ---- 1) 模拟 TinyMCE：同源 iframe + 一个 editors API ----
var f1 = document.getElementById('mce_0_ifr');
f1.srcdoc = '<!DOCTYPE html><html><body id="tinymce" contenteditable="true" ' +
  'style="margin:8px;font:13px sans-serif;min-height:60px"></body></html>';

var tinymceEditor = {
  iframeElement: f1,
  _html: '',
  setContent: function (html) { this._html = html; f1.contentDocument.body.innerHTML = html; },
  getContent: function (opts) {
    return opts && opts.format === 'text'
      ? (f1.contentDocument.body.textContent || '')
      : this._html;
  },
  getDoc: function () { return f1.contentDocument; },
  save: function () {}, fire: function () {}, nodeChanged: function () {},
  mode: { get: function () { return 'design'; }, set: function () {} },
};

// ---- 2) 普通 iframe，里面放一个 textarea ----
var f2 = document.getElementById('plain_ifr');
f2.srcdoc = '<!DOCTYPE html><html><body style="margin:8px;font:13px sans-serif">' +
  '<textarea id="inner-ta" style="width:380px;height:50px"></textarea>' +
  '<div><button id="inner-btn" type="button">iframe 里的按钮</button></div>' +
  '</body></html>';

// 等两个 iframe 加载完再挂 tinymce（模拟真实初始化时机）
var loaded = 0;
function onLoad() {
  loaded++;
  if (loaded >= 2) {
    window.tinymce = { editors: [tinymceEditor] };
    window.__ready = true;
  }
}
f1.addEventListener('load', onLoad);
f2.addEventListener('load', onLoad);

window.__read = function () {
  return {
    tinymceText: f1.contentDocument.body.textContent || '',
    tinymceHtml: f1.contentDocument.body.innerHTML || '',
    innerTa: (f2.contentDocument.getElementById('inner-ta') || {}).value || '',
  };
};
</script></body></html>`;

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (!m.id || !pending.has(m.id)) return;
    const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); } }, 20000);
  });
  return { ws, send };
}
async function evalIn(send, sid, expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
  if (r.exceptionDetails) throw new Error('页面报错: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

let edgeProc = null, server = null, conn = null, pageSid = null, swSid = null;

async function main() {
  console.log('=== iframe / TinyMCE 测试 ===\n');

  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  }).listen(HTTP_PORT, '127.0.0.1');

  edgeProc = spawn(EDGE, [
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${DEBUG_PORT}`,
    `--load-extension=${EXT_DIR}`, `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeFirstRunExperience',
    '--window-size=1400,1000', 'about:blank',
  ], { stdio: 'ignore' });

  let version = null;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); if (r.ok) { version = await r.json(); break; } } catch (_) {}
    await sleep(250);
  }
  if (!version) throw new Error('调试端口未就绪');
  conn = await connect(version.webSocketDebuggerUrl);
  const send = conn.send;

  for (let i = 0; i < 40 && !swSid; i++) {
    const { targetInfos } = await send('Target.getTargets');
    for (const t of targetInfos) {
      if (t.type !== 'service_worker' || !t.url.startsWith('chrome-extension://')) continue;
      try {
        const sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
        await send('Runtime.enable', {}, sid);
        if ((await evalIn(send, sid, 'chrome.runtime.getManifest().name')) === EXT_NAME) { swSid = sid; break; }
      } catch (_) {}
    }
    if (!swSid) await sleep(300);
  }
  if (!swSid) throw new Error('找不到扩展 service worker');
  // 测试用简历写入 storage（扩展只从 storage 读简历，仓库里不含真实数据）
  await evalIn(send, swSid,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');


  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/frame` });
  pageSid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSid);
  await sleep(2000);

  const ev = (expr) => evalIn(send, pageSid, expr);

  const ready = await ev(`!!window.__ready`);
  ok('两个 iframe 已就绪、tinymce API 已挂上', ready, ready);
  if (!ready) throw new Error('测试页没准备好');

  const SR = `document.getElementById('__af_host__').shadowRoot`;

  await evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}'));
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  })()`);
  await sleep(1000);

  await ev(`(() => {
    const b = ${SR}.querySelector('.af-mode');
    if (b.textContent === '追加') b.click();
  })()`);

  const arm = (group, label) => ev(`(() => {
    const s = ${SR};
    const sec = [...s.querySelectorAll('.af-group')]
      .find(x => x.querySelector('.af-gname').textContent === ${JSON.stringify(group)});
    if (!sec) return { ok: false, why: 'no-group' };
    const btn = [...sec.querySelectorAll('.af-item')]
      .find(b => b.querySelector('.af-label').textContent === ${JSON.stringify(label)});
    if (!btn) return { ok: false, why: 'no-field' };
    btn.click();
    return { ok: s.querySelector('.af-status').classList.contains('is-armed') };
  })()`);

  /* ---------------------------------------- 1. TinyMCE iframe 填写 */
  console.log('--- 1. TinyMCE（同源 iframe）---');
  const a1 = await arm('个人信息', '自我介绍（自我评价）');
  ok('能选中「自我介绍（自我评价）」', a1.ok, JSON.stringify(a1));

  const clicked = await ev(`(() => {
    const doc = document.getElementById('mce_0_ifr').contentDocument;
    const body = doc.body;
    const r = body.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: doc.defaultView, clientX: r.left + 10, clientY: r.top + 10 };
    body.dispatchEvent(new doc.defaultView.MouseEvent('mousedown', o));
    body.dispatchEvent(new doc.defaultView.MouseEvent('mouseup', o));
    body.dispatchEvent(new doc.defaultView.MouseEvent('click', o));
    return 'clicked';
  })()`);
  ok('在 iframe 内部派发点击成功', clicked === 'clicked', clicked);
  await sleep(800);

  const st1 = await ev(`window.__read()`);
  ok('TinyMCE 编辑器内容已写入（与简历一致）', nows(st1.tinymceText) === nows(SELF_INTRO),
    `长度 ${nows(st1.tinymceText).length} vs 期望 ${nows(SELF_INTRO).length}`);
  ok('写入的是纯文本而不是转义后的 HTML', !st1.tinymceText.includes('&lt;'), trunc(st1.tinymceText));

  const toast1 = await ev(`(() => { const t = ${SR}.querySelector('.af-toast'); return t ? t.textContent : ''; })()`);
  ok('提示条显示已填入', /已填入/.test(toast1), toast1);

  /* ---------------------------------------- 2. 普通 iframe 里的 textarea */
  console.log('\n--- 2. 普通 iframe 里的 textarea ---');
  const a2 = await arm('个人信息', '姓名');
  ok('能选中「姓名」', a2.ok, JSON.stringify(a2));

  await ev(`(() => {
    const doc = document.getElementById('plain_ifr').contentDocument;
    const ta = doc.getElementById('inner-ta');
    const r = ta.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: doc.defaultView, clientX: r.left + 5, clientY: r.top + 5 };
    ta.dispatchEvent(new doc.defaultView.MouseEvent('click', o));
  })()`);
  await sleep(700);

  const st2 = await ev(`window.__read()`);
  ok('普通 iframe 里的 textarea 已写入姓名', st2.innerTa === NAME, `${trunc(st2.innerTa)} vs ${NAME}`);

  /* ---------------------------------------- 3. 没选中时点 iframe 不应乱填 */
  console.log('\n--- 3. 未选中时点 iframe 不干扰 ---');
  await ev(`(() => {
    const doc = document.getElementById('mce_0_ifr').contentDocument;
    doc.body.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
  })()`);
  await sleep(400);
  const st3 = await ev(`window.__read()`);
  ok('未选中状态下点击 iframe 不会改内容', nows(st3.tinymceText) === nows(SELF_INTRO),
    trunc(st3.tinymceText));

  /* ---------------------------------------- 4. Esc 退出后 iframe 监听也撤掉 */
  console.log('\n--- 4. Esc 退出时解除 iframe 监听 ---');
  await arm('个人信息', '姓名');
  const escRes = await ev(`(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const doc = document.getElementById('mce_0_ifr').contentDocument;
    doc.body.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
    return 'done';
  })()`);
  await sleep(600);
  const st4 = await ev(`window.__read()`);
  ok('Esc 之后点 iframe 不会写入', nows(st4.tinymceText) === nows(SELF_INTRO), trunc(st4.tinymceText));

  /* ---------------------------------------- 5. iframe 里点按钮不被吞 */
  console.log('\n--- 5. iframe 里的按钮不被拦截 ---');
  await ev(`(() => {
    const doc = document.getElementById('plain_ifr').contentDocument;
    window.__innerBtn = 0;
    doc.getElementById('inner-btn').addEventListener('click', function () { window.__innerBtn++; });
  })()`);

  await arm('个人信息', '姓名');
  const frameBtn = await ev(`(() => {
    const doc = document.getElementById('plain_ifr').contentDocument;
    const btn = doc.getElementById('inner-btn');
    const before = window.__innerBtn;
    const notPrevented = btn.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, view: doc.defaultView }));
    return { before, after: window.__innerBtn, notPrevented };
  })()`);
  ok('iframe 里点按钮，按钮逻辑正常执行', frameBtn.after === frameBtn.before + 1, JSON.stringify(frameBtn));
  eq('iframe 里的按钮点击没有被 preventDefault', frameBtn.notPrevented, true);
  eq('点完仍保持取点模式', await ev(`${SR}.querySelector('.af-status').classList.contains('is-armed')`), true);

  await ev(`(() => {
    const doc = document.getElementById('plain_ifr').contentDocument;
    const ta = doc.getElementById('inner-ta');
    ta.value = '';
    const r = ta.getBoundingClientRect();
    ta.dispatchEvent(new doc.defaultView.MouseEvent('click', { bubbles: true, cancelable: true, view: doc.defaultView, clientX: r.left + 5, clientY: r.top + 5 }));
  })()`);
  await sleep(700);
  const st5 = await ev(`window.__read()`);
  ok('iframe 里的 textarea 依然能填入', st5.innerTa === NAME, `${trunc(st5.innerTa)} vs ${NAME}`);

  console.log('\n' + '='.repeat(56));
  console.log(`  通过 ${pass}    失败 ${fail}`);
  console.log('='.repeat(56));
  if (fail) {
    console.log('\n失败明细：');
    for (const f of failures) console.log(`- ${f.name}   ${trunc(f.detail)}`);
  }
  return fail === 0;
}

async function cleanup() {
  try { if (conn?.ws) conn.ws.close(); } catch (_) {}
  try { if (server) server.close(); } catch (_) {}
  try { if (edgeProc && !edgeProc.killed) { edgeProc.kill(); await sleep(600); } } catch (_) {}
}
let rc = 1;
try { rc = (await main()) ? 0 : 1; }
catch (e) { console.error('\n异常: ', e && e.stack ? e.stack : e); rc = 1; }
finally { await cleanup(); process.exit(rc); }
