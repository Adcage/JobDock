/* 简历闪填 · 进阶测试：日期面板导航 / 日期区间 / 省市区级联
 *
 * 这里的 mock 严格照 Element UI 2.x 和 Ant Design 4.x 的真实 DOM 结构写，
 * 并且面板初始停在"当前月份"，用来验证能不能自动拨回简历里的年份。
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
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-adv');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9336;
const HTTP_PORT = 8768;

const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));
const D = RESUME.education[0].start_date;               // 2018-09-01
const RANGE = RESUME.education[0].date_range;           // 2019-09-01 - 2021-07-01
const Y = D.slice(0, 4), M = Number(D.slice(5, 7)), DAY = Number(D.slice(8, 10));
const RY2 = RANGE.slice(13, 17), RM2 = Number(RANGE.slice(18, 20)), RD2 = Number(RANGE.slice(21, 23));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad = (n) => String(n).padStart(2, '0');
let pass = 0, fail = 0;
const failures = [];
function check(name, actual, expected) {
  if (String(actual).includes(String(expected)) && String(expected)) {
    pass++; console.log(`  ✅ ${name}  →  ${actual}`); return true;
  }
  fail++; failures.push({ name, actual: String(actual), expected: String(expected) });
  console.log(`  ❌ ${name}\n      期望包含 ${expected}\n      实际     ${actual || '(空)'}`);
  return false;
}

/* ------------------------------------------------------------------ 页面 */
const NOW = new Date();
const NOW_Y = NOW.getFullYear();
const NOW_M = NOW.getMonth() + 1;

const PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>进阶测试</title>
<style>
body{font:13px/1.6 "Microsoft YaHei",system-ui,sans-serif;margin:0;padding:16px 24px;background:#f6f8fb}
fieldset{background:#fff;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 12px;padding:8px 14px}
legend{font-weight:600;color:#334155;font-size:12.5px}
.row{display:flex;align-items:flex-start;gap:8px;margin:8px 0}
.row>label{flex:0 0 190px;color:#475569;font-size:12px;padding-top:4px}
input{font:inherit;padding:3px 7px;border:1px solid #cbd5e1;border-radius:4px;width:190px}
.wrap{position:relative;display:inline-block}
.panel{position:absolute;z-index:9;top:30px;left:0;background:#fff;border:1px solid #dcdfe6;
  border-radius:4px;box-shadow:0 4px 14px rgba(0,0,0,.15);padding:6px;font-size:12px}
table{border-collapse:collapse}
td{padding:3px 7px;cursor:pointer;text-align:center;min-width:26px}
td.on{background:#eef6ff}
.hdr{display:flex;align-items:center;gap:6px;justify-content:space-between;padding:2px 0 6px}
.hdr button{border:none;background:none;cursor:pointer;font-size:13px;color:#409eff}
.el-date-picker__header-label{font-weight:600;color:#303133;cursor:pointer}
.ant-picker-year-btn,.ant-picker-month-btn{border:none;background:none;font-weight:600;cursor:pointer}
.el-range-editor{display:inline-flex;gap:2px;border:1px solid #dcdfe6;border-radius:4px;padding:2px}
.el-range-input{width:110px;border:none;outline:none}
.cas{display:inline-block;border:1px solid #dcdfe6;border-radius:4px}
.cas .col{display:inline-block;vertical-align:top;min-width:110px;border-right:1px solid #eee;padding:4px}
.cas .col:last-child{border-right:none}
.cas .node{padding:4px 8px;cursor:pointer;list-style:none}
.cas .node:hover{background:#f5f7fa}
.ant-cascader-menu{display:inline-block;vertical-align:top;min-width:110px;border-right:1px solid #eee;padding:4px}
</style></head><body>
<h1 style="font-size:16px;margin:0 0 2px">日期面板导航 / 区间 / 级联</h1>
<p style="color:#64748b;font-size:12px;margin:0 0 10px">
简历：入学时间 <b>${D}</b>，起止时间 <b>${RANGE}</b>；面板默认停在 <b>${NOW_Y} 年 ${NOW_M} 月</b>（要拨回 ${Y} 年 ${M} 月）
</p>

<fieldset><legend>1. Element UI 月份控件（只读 + 面板）</legend>
  <div class="row"><label>el DatePicker type=month</label>
    <div class="wrap el-date-editor" id="em-wrap"><input id="p-em" readonly placeholder="选择月份" /></div>
    <div class="panel el-picker-panel" id="em-panel" style="display:none"></div>
  </div>
</fieldset>

<fieldset><legend>2. Element UI 日期控件（只读 + 面板）</legend>
  <div class="row"><label>el DatePicker type=date</label>
    <div class="wrap el-date-editor" id="ed-wrap"><input id="p-ed" readonly placeholder="选择日期" /></div>
    <div class="panel el-picker-panel" id="ed-panel" style="display:none"></div>
  </div>
</fieldset>

<fieldset><legend>3. Ant Design 月份控件（只读 + 面板）</legend>
  <div class="row"><label>ant DatePicker picker=month</label>
    <div class="wrap ant-picker" id="am-wrap"><input id="p-am" readonly placeholder="选择月份" /></div>
    <div class="panel ant-picker-dropdown" id="am-panel" style="display:none"></div>
  </div>
</fieldset>

<fieldset><legend>4. Ant Design 日期控件（只读 + 面板）</legend>
  <div class="row"><label>ant DatePicker</label>
    <div class="wrap ant-picker" id="ad-wrap"><input id="p-ad" readonly placeholder="选择日期" /></div>
    <div class="panel ant-picker-dropdown" id="ad-panel" style="display:none"></div>
  </div>
</fieldset>

<fieldset><legend>5. Element UI 日期区间（只读 + 双面板）</legend>
  <div class="row"><label>el DatePicker type=daterange</label>
    <div class="wrap el-range-editor el-date-editor--daterange" id="er-wrap">
      <input class="el-range-input" id="p-er-s" readonly placeholder="开始日期" />
      <span>至</span>
      <input class="el-range-input" id="p-er-e" readonly placeholder="结束日期" />
    </div>
    <div class="panel el-picker-panel" id="er-panel" style="display:none"></div>
  </div>
</fieldset>

<fieldset><legend>6. Element UI 级联（省/市/区）</legend>
  <div class="row"><label>el Cascader</label>
    <div class="wrap el-cascader" id="ec-wrap"><input id="p-ec" readonly placeholder="请选择" /></div>
    <div class="panel el-cascader__dropdown" id="ec-panel" style="display:none"></div>
  </div>
</fieldset>

<fieldset><legend>7. Ant Design 级联（省/市/区）</legend>
  <div class="row"><label>ant Cascader</label>
    <div class="wrap ant-cascader" id="ac-wrap"><input id="p-ac" readonly placeholder="请选择" /></div>
    <div class="panel ant-cascader__dropdown" id="ac-panel" style="display:none"></div>
  </div>
</fieldset>

<script>
const $ = (s) => document.querySelector(s);
const pad = (n) => String(n).padStart(2, '0');
const daysIn = (y, m) => new Date(y, m, 0).getDate();

/* ---------------- 通用：Element 风格日期面板渲染 ---------------- */
function renderElPanel(state, mode) {
  const { y, m, view, base } = state;
  let hdr = '<div class="hdr">' +
    '<button class="el-date-picker__prev-btn">‹</button>' +
    '<span class="el-date-picker__header-label" data-nav="year">' + y + ' 年</span>' +
    (mode === 'date' ? '<span class="el-date-picker__header-label" data-nav="month">' + m + ' 月</span>' : '') +
    '<button class="el-date-picker__next-btn">›</button></div>';

  let body = '';
  if (view === 'year') {
    body = '<table class="el-year-table"><tr>' +
      Array.from({length: 10}, (_, i) => '<td data-y="' + (base + i) + '">' + (base + i) + '</td>').join('') +
      '</tr></table>';
  } else if (view === 'month') {
    body = '<table class="el-month-table"><tr>' +
      Array.from({length: 12}, (_, i) => '<td data-m="' + (i + 1) + '">' + (i + 1) + '月</td>').join('') +
      '</tr></table>';
  } else {
    const n = daysIn(y, m);
    body = '<table class="el-date-table"><tr>' + ['日','一','二','三','四','五','六'].map(d => '<td class="hd">' + d + '</td>').join('') + '</tr><tr>';
    for (let d = 1; d <= n; d++) {
      body += '<td class="available" data-d="' + d + '"><span>' + d + '</span></td>';
      if ((d + new Date(y, m - 1, 1).getDay()) % 7 === 0 && d < n) body += '</tr><tr>';
    }
    body += '</tr></table>';
  }
  return hdr + body;
}

function makeElPicker({ wrapId, panelId, inputId, mode, initial }) {
  const wrap = $('#' + wrapId), panel = $('#' + panelId), input = $('#' + inputId);
  const st = { y: initial.y, m: initial.m, view: mode === 'month' ? 'month' : 'day', base: Math.floor(initial.y / 10) * 10 };
  let open = false;

  function paint() { panel.innerHTML = renderElPanel(st, mode); }
  function show(v) { open = v; panel.style.display = v ? 'block' : 'none'; if (v) paint(); }

  wrap.addEventListener('click', () => show(!open));
  panel.addEventListener('click', (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav) { st.view = nav.dataset.nav === 'year' ? 'year' : 'month'; if (st.view === 'year') st.base = Math.floor(st.y / 10) * 10; paint(); return; }
    if (e.target.closest('.el-date-picker__prev-btn')) { st.view === 'year' ? (st.base -= 10) : stepMonth(-1); paint(); return; }
    if (e.target.closest('.el-date-picker__next-btn')) { st.view === 'year' ? (st.base += 10) : stepMonth(1); paint(); return; }

    const td = e.target.closest('td'); if (!td) return;
    if (td.dataset.y) { st.y = Number(td.dataset.y); st.view = 'month'; paint(); return; }
    if (td.dataset.m) {
      st.m = Number(td.dataset.m);
      if (mode === 'month') { commit(st.y + '-' + pad(st.m)); return; }
      st.view = 'day'; paint(); return;
    }
    if (td.dataset.d && td.classList.contains('available')) {
      commit(st.y + '-' + pad(st.m) + '-' + pad(Number(td.dataset.d)));
    }
  });

  function stepMonth(delta) {
    st.m += delta;
    if (st.m < 1) { st.m = 12; st.y--; }
    if (st.m > 12) { st.m = 1; st.y++; }
  }
  function commit(v) {
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    show(false);
  }
  return { show };
}

/* ---------------- 通用：Ant 风格日期面板 ---------------- */
function renderAntPanel(state, mode) {
  const { y, m, view } = state;
  let hdr = '<div class="ant-picker-header">' +
    '<button class="ant-picker-header-super-prev-btn">«</button>' +
    '<button class="ant-picker-header-prev-btn">‹</button>' +
    '<button class="ant-picker-year-btn" type="button">' + y + '年</button>' +
    (mode === 'date' ? '<button class="ant-picker-month-btn" type="button">' + m + '月</button>' : '') +
    '<button class="ant-picker-header-next-btn">›</button>' +
    '<button class="ant-picker-header-super-next-btn">»</button></div>';

  let body = '';
  if (view === 'year') {
    body = '<div class="ant-picker-year-panel"><table><tbody><tr>' +
      Array.from({length: 10}, (_, i) => '<td data-y="' + (state.base + i) + '"><div class="ant-picker-cell-inner">' + (state.base + i) + '</div></td>').join('') +
      '</tr></tbody></table></div>';
  } else if (view === 'month') {
    body = '<div class="ant-picker-month-panel"><table><tbody><tr>' +
      Array.from({length: 12}, (_, i) => '<td data-m="' + (i + 1) + '"><div class="ant-picker-cell-inner">' + (i + 1) + '月</div></td>').join('') +
      '</tr></tbody></table></div>';
  } else {
    const n = daysIn(y, m);
    body = '<div class="ant-picker-date-panel"><table><tbody><tr>';
    for (let d = 1; d <= n; d++) {
      body += '<td class="ant-picker-cell ant-picker-cell-in-view" data-d="' + d + '"><div class="ant-picker-cell-inner">' + d + '</div></td>';
    }
    body += '</tr></tbody></table></div>';
  }
  return hdr + body;
}

function makeAntPicker({ wrapId, panelId, inputId, mode, initial }) {
  const wrap = $('#' + wrapId), panel = $('#' + panelId), input = $('#' + inputId);
  const st = { y: initial.y, m: initial.m, view: mode === 'month' ? 'month' : 'day', base: Math.floor(initial.y / 10) * 10 };
  let open = false;
  const paint = () => { panel.innerHTML = renderAntPanel(st, mode); };
  const show = (v) => { open = v; panel.style.display = v ? 'block' : 'none'; if (v) paint(); };

  wrap.addEventListener('click', () => show(!open));
  panel.addEventListener('click', (e) => {
    if (e.target.closest('.ant-picker-year-btn')) { st.view = 'year'; st.base = Math.floor(st.y / 10) * 10; paint(); return; }
    if (e.target.closest('.ant-picker-month-btn')) { st.view = 'month'; paint(); return; }
    if (e.target.closest('.ant-picker-header-super-prev-btn')) { st.base -= 10; paint(); return; }
    if (e.target.closest('.ant-picker-header-super-next-btn')) { st.base += 10; paint(); return; }
    if (e.target.closest('.ant-picker-header-prev-btn')) { step(-1); paint(); return; }
    if (e.target.closest('.ant-picker-header-next-btn')) { step(1); paint(); return; }

    const td = e.target.closest('td'); if (!td) return;
    if (td.dataset.y) { st.y = Number(td.dataset.y); st.view = 'month'; paint(); return; }
    if (td.dataset.m) {
      st.m = Number(td.dataset.m);
      if (mode === 'month') { commit(st.y + '-' + pad(st.m)); return; }
      st.view = 'day'; paint(); return;
    }
    if (td.dataset.d) commit(st.y + '-' + pad(st.m) + '-' + pad(Number(td.dataset.d)));
  });
  function step(delta) { st.m += delta; if (st.m < 1) { st.m = 12; st.y--; } if (st.m > 12) { st.m = 1; st.y++; } }
  function commit(v) {
    input.value = v;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    show(false);
  }
  return { show };
}

/* ---------------- Element 日期区间（双面板，无年月入口） ---------------- */
(function makeRange() {
  const wrap = $('#er-wrap'), panel = $('#er-panel');
  const right0 = { y: ${NOW_Y}, m: ${NOW_M} + 1 > 12 ? 1 : ${NOW_M} + 1 };
  const st = {
    left: { y: ${NOW_Y}, m: ${NOW_M}, view: 'day', base: ${NOW_Y} - (${NOW_Y} % 10) },
    right: { y: right0.y, m: right0.m, view: 'day', base: ${NOW_Y} - (${NOW_Y} % 10) },
  };
  let open = false, picking = 'left';

  function side(stt, key) {
    const n = daysIn(stt.y, stt.m);
    let h = '<div class="hdr"><button class="el-date-picker__prev-btn" data-side="' + key + '">‹</button>' +
      '<span>' + stt.y + ' 年 ' + stt.m + ' 月</span>' +
      '<button class="el-date-picker__next-btn" data-side="' + key + '">›</button></div>';
    h += '<table class="el-date-table"><tr>';
    for (let d = 1; d <= n; d++) h += '<td class="available" data-side="' + key + '" data-d="' + d + '"><span>' + d + '</span></td>';
    h += '</tr></table>';
    return h;
  }
  function paint() {
    panel.innerHTML =
      '<div class="el-date-range-picker__content" data-scope="left">' + side(st.left, 'left') + '</div>' +
      '<div class="el-date-range-picker__content" data-scope="right">' + side(st.right, 'right') + '</div>';
  }
  const show = (v) => { open = v; panel.style.display = v ? 'block' : 'none'; if (v) paint(); };

  wrap.addEventListener('click', () => show(!open));
  panel.addEventListener('click', (e) => {
    const prev = e.target.closest('.el-date-picker__prev-btn');
    const next = e.target.closest('.el-date-picker__next-btn');
    if (prev || next) {
      const k = (prev || next).dataset.side; const s = st[k];
      const delta = prev ? -1 : 1;
      s.m += delta; if (s.m < 1) { s.m = 12; s.y--; } if (s.m > 12) { s.m = 1; s.y++; }
      paint(); return;
    }
    const td = e.target.closest('td.available'); if (!td) return;
    const k = td.dataset.side, s = st[k];
    const val = s.y + '-' + pad(s.m) + '-' + pad(Number(td.dataset.d));
    const inp = k === 'left' ? $('#p-er-s') : $('#p-er-e');
    inp.value = val;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    if (k === 'left') { picking = 'right'; paint(); }
    else show(false);
  });
})();

/* ---------------- 级联（省/市/区） ---------------- */
const REGION = {
  '广东省': { '深圳市': { '南山区': null, '福田区': null, '宝安区': null }, '广州市': { '天河区': null, '越秀区': null } },
  '北京市': { '北京市': { '朝阳区': null, '海淀区': null } },
  '江苏省': { '南京市': { '鼓楼区': null, '玄武区': null } },
};

function makeCascader({ wrapId, panelId, inputId, menuCls, nodeCls }) {
  const wrap = $('#' + wrapId), panel = $('#' + panelId), input = $('#' + inputId);
  let path = [], open = false;

  function paint() {
    let level = REGION; const cols = [];
    for (let i = 0; i < path.length; i++) {
      cols.push(level);
      level = level[path[i]] || {};
    }
    cols.push(level);
    panel.style.display = 'block';
    panel.innerHTML = cols.map((lv, i) => {
      const kids = Object.keys(lv || {});
      if (!kids.length) return '';
      return '<div class="' + menuCls + '">' +
        kids.map((k) => '<li class="' + nodeCls + '" data-k="' + k + '">' + k + '</li>').join('') +
        '</div>';
    }).join('');
  }

  wrap.addEventListener('click', () => { open = !open; if (open) { path = []; paint(); } else panel.style.display = 'none'; });
  panel.addEventListener('click', (e) => {
    const li = e.target.closest('li'); if (!li) return;
    const k = li.dataset.k;
    let level = REGION;
    for (const p of path) level = level[p] || {};
    path.push(k);
    const next = level[k];
    if (next && typeof next === 'object') { paint(); }
    else {
      input.value = path.join(' / ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      open = false; panel.style.display = 'none';
    }
  });
}

makeElPicker({ wrapId: 'em-wrap', panelId: 'em-panel', inputId: 'p-em', mode: 'month', initial: { y: ${NOW_Y}, m: ${NOW_M} } });
makeElPicker({ wrapId: 'ed-wrap', panelId: 'ed-panel', inputId: 'p-ed', mode: 'date', initial: { y: ${NOW_Y}, m: ${NOW_M} } });
makeAntPicker({ wrapId: 'am-wrap', panelId: 'am-panel', inputId: 'p-am', mode: 'month', initial: { y: ${NOW_Y}, m: ${NOW_M} } });
makeAntPicker({ wrapId: 'ad-wrap', panelId: 'ad-panel', inputId: 'p-ad', mode: 'date', initial: { y: ${NOW_Y}, m: ${NOW_M} } });
makeCascader({ wrapId: 'ec-wrap', panelId: 'ec-panel', inputId: 'p-ec', menuCls: 'el-cascader-menu', nodeCls: 'el-cascader-node' });
makeCascader({ wrapId: 'ac-wrap', panelId: 'ac-panel', inputId: 'p-ac', menuCls: 'ant-cascader-menu', nodeCls: 'ant-cascader-menu-item' });

window.__now = { y: ${NOW_Y}, m: ${NOW_M} };
</script></body></html>`;

/* ------------------------------------------------------------------ CDP */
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
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); } }, 30000);
  });
  return { ws, send };
}
async function evalIn(send, sid, expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
  if (r.exceptionDetails) throw new Error('页面报错: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

let edgeProc = null, server = null, conn = null, pageSid = null, swSid = null, extId = null;

async function main() {
  console.log('=== 日期面板导航 / 区间 / 级联  进阶测试 ===\n');
  console.log(`本机当前：${NOW_Y}-${pad(NOW_M)}   简历入学时间：${D}   起止：${RANGE}\n`);

  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await createServer((req, res) => {
    if (req.url.startsWith('/adv')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGE); }
    else { res.writeHead(404); res.end('nf'); }
  }).listen(HTTP_PORT, '127.0.0.1');

  edgeProc = spawn(EDGE, [
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${DEBUG_PORT}`,
    `--load-extension=${EXT_DIR}`, `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeFirstRunExperience',
    '--window-size=1500,1100', 'about:blank',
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
        if ((await evalIn(send, sid, 'chrome.runtime.getManifest().name')) === EXT_NAME) { swSid = sid; extId = new URL(t.url).host; break; }
      } catch (_) {}
    }
    if (!swSid) await sleep(300);
  }
  if (!swSid) throw new Error('找不到扩展 service worker');
  // 测试用简历写入 storage（扩展只从 storage 读简历，仓库里不含真实数据）
  await evalIn(send, swSid,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');


  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/adv` });
  pageSid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSid);
  await sleep(1600);

  const toggle = () => evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}'));
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
    return 'ok';
  })()`);

  // 给籍贯塞一个三级地区，用于级联测试
  await evalIn(send, swSid, `(async () => {
    const base = ${JSON.stringify(JSON.stringify(RESUME))};
    const d = JSON.parse(base);
    d.personal.native_place = '广东省 深圳市 南山区';
    await chrome.storage.local.set({ resume: d });
    return 'ok';
  })()`);

  await toggle(); await sleep(1000);

  const SR = `document.getElementById('__af_host__').shadowRoot`;
  async function arm(group, label) {
    return evalIn(send, pageSid, `(() => {
      const s = ${SR};
      const sec = [...s.querySelectorAll('.af-group')].find(x => x.querySelector('.af-gname').textContent === ${JSON.stringify(group)});
      if (!sec) return { ok: false, why: 'no-group' };
      const btn = [...sec.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === ${JSON.stringify(label)});
      if (!btn) return { ok: false, why: 'no-field' };
      btn.click();
      return { ok: s.querySelector('.af-status').classList.contains('is-armed') };
    })()`);
  }
  async function clickId(id) {
    await evalIn(send, pageSid, `(() => {
      const el = document.getElementById(${JSON.stringify(id)});
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + 4, clientY: r.top + 4 };
      el.dispatchEvent(new MouseEvent('mousemove', o));
      el.dispatchEvent(new MouseEvent('mousedown', o));
      el.dispatchEvent(new MouseEvent('mouseup', o));
      el.dispatchEvent(new MouseEvent('click', o));
    })()`);
  }
  const val = (id) => evalIn(send, pageSid, `document.getElementById(${JSON.stringify(id)}).value`);

  async function runCase(title, group, label, id, expect, wait) {
    const a = await arm(group, label);
    if (!a.ok) { fail++; failures.push({ name: title, actual: 'arm-failed', expected: expect }); console.log(`  ❌ ${title}（选不中字段 ${JSON.stringify(a)}）`); return; }
    await clickId(id);
    await sleep(wait || 1500);
    check(title, await val(id), expect);
  }

  console.log('--- 面板初始年份与本机一致，需要自动拨回 2023 ---');
  const nowInfo = await evalIn(send, pageSid, 'window.__now');
  console.log(`  （mock 面板初始停在 ${nowInfo.y}-${pad(nowInfo.m)}）\n`);

  console.log('--- 1~4. 自定义日期/月份控件（只读 + 面板导航）---');
  await runCase('Element 月份控件  → ' + Y + '-' + pad(M), '教育背景', '入学时间', 'p-em', `${Y}-${pad(M)}`, 2500);
  await runCase('Element 日期控件  → ' + D, '教育背景', '入学时间', 'p-ed', D, 3000);
  await runCase('Ant 月份控件      → ' + Y + '-' + pad(M), '教育背景', '入学时间', 'p-am', `${Y}-${pad(M)}`, 2500);
  await runCase('Ant 日期控件      → ' + D, '教育背景', '入学时间', 'p-ad', D, 3000);

  console.log('\n--- 5. 日期区间（双面板，无年月入口，只能一格格翻）---');
  {
    const a = await arm('教育背景', '起止时间（开始）');
    if (!a.ok) { fail++; console.log(`  ❌ 选不中「起止时间」 ${JSON.stringify(a)}`); }
    else {
      await clickId('p-er-s');
      await sleep(16000);
      const s = await val('p-er-s');
      const e = await val('p-er-e');
      check('区间-开始日期 → ' + Y + '-' + pad(M) + '-' + pad(DAY), s, `${Y}-${pad(M)}-${pad(DAY)}`);
      check('区间-结束日期 → ' + RY2 + '-' + pad(RM2) + '-' + pad(RD2), e, `${RY2}-${pad(RM2)}-${pad(RD2)}`);
    }
  }

  console.log('\n--- 6~7. 省市区级联 ---');
  await runCase('Element 级联 → 广东省 / 深圳市 / 南山区', '个人信息', '籍贯', 'p-ec', '南山区', 2500);
  await runCase('Ant 级联     → 广东省 / 深圳市 / 南山区', '个人信息', '籍贯', 'p-ac', '南山区', 2500);

  await evalIn(send, swSid, `chrome.storage.local.remove(['resume']).then(()=>'ok')`);

  console.log('\n' + '='.repeat(58));
  console.log(`  通过 ${pass}    失败 ${fail}`);
  console.log('='.repeat(58));
  if (fail) {
    console.log('\n失败明细：');
    for (const f of failures) console.log(`- ${f.name}\n    期望 ${f.expected}\n    实际 ${f.actual || '(空)'}`);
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
