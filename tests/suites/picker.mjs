/* 简历闪填 · 日期/月份/下拉 专项测试
 * 关键场景：简历里存的是 YYYY-MM-DD，目标是 YYYY-MM 的月份控件，能不能自动截断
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
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-picker');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9335;
const HTTP_PORT = 8767;

const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));
const D = RESUME.education[0].start_date;   // 期望形如 2018-09-01
const Y = D.slice(0, 4), M = D.slice(5, 7), DAY = D.slice(8, 10);
const DEGREE = RESUME.education[0].degree;
const MAJOR = RESUME.education[0].major;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trunc = (s) => { const t = String(s ?? ''); return t.length > 60 ? t.slice(0, 60) + '…' : t; };

let pass = 0, fail = 0;
const failures = [];
function check(name, actual, expected) {
  if (String(actual) === String(expected)) { pass++; console.log(`  ✅ ${name}  →  ${trunc(actual)}`); return true; }
  fail++; failures.push({ name, actual: String(actual), expected: String(expected) });
  console.log(`  ❌ ${name}\n      期望 ${trunc(expected)}\n      实际 ${trunc(actual)}`);
  return false;
}

/* ---------------------------------------------------------- 测试页面 */
const PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>日期/下拉专项</title>
<style>
body{font:13px/1.6 "Microsoft YaHei",system-ui,sans-serif;margin:0;padding:18px 26px;background:#f6f8fb}
fieldset{background:#fff;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 12px;padding:8px 14px}
legend{font-weight:600;color:#334155}
.row{display:flex;align-items:center;gap:8px;margin:6px 0}
.row>label{flex:0 0 165px;color:#475569;font-size:12px}
input,select{font:inherit;padding:3px 7px;border:1px solid #cbd5e1;border-radius:4px;width:250px}
.panel{position:absolute;z-index:9;background:#fff;border:1px solid #dcdfe6;border-radius:4px;box-shadow:0 4px 12px rgba(0,0,0,.15)}
.el-date-editor,.ant-picker,.el-select,.ant-select,.ivu-select{position:relative;display:inline-block;width:250px}
.el-date-editor input,.ant-picker input,.el-select input,.ant-select input{width:100%;box-sizing:border-box}
.el-picker-panel td,.ant-picker-month-panel td,.el-select-dropdown__item,.ant-select-item-option,.ivu-select-item,li.option{padding:5px 9px;cursor:pointer;list-style:none}
td.on,.el-select-dropdown__item:hover,.ant-select-item-option:hover{background:#eef6ff}
table{border-collapse:collapse}
</style></head><body>
<h1 style="font-size:16px;margin:0 0 4px">日期 / 月份 / 下拉 专项测试</h1>
<p style="color:#64748b;font-size:12px;margin:0 0 12px">简历数据：入学时间 = <b>${D}</b>（YYYY-MM-DD 格式）</p>

<fieldset><legend>A. 原生输入框</legend>
  <div class="row"><label>input[type=month]</label><input id="p-month" type="month" /></div>
  <div class="row"><label>input[type=date]</label><input id="p-date" type="date" /></div>
  <div class="row"><label>文本框 placeholder=YYYY-MM</label><input id="p-ym" type="text" placeholder="YYYY-MM" /></div>
  <div class="row"><label>文本框 placeholder=YYYY-MM-DD</label><input id="p-ymd" type="text" placeholder="YYYY-MM-DD" /></div>
  <div class="row"><label>文本框 placeholder=YYYY/MM/DD</label><input id="p-slash" type="text" placeholder="YYYY/MM/DD" /></div>
  <div class="row"><label>文本框 placeholder=YYYY年MM月</label><input id="p-cn" type="text" placeholder="YYYY年MM月" /></div>
</fieldset>

<fieldset><legend>B. Element UI 月份选择器（可输入）</legend>
  <div class="row"><label>el-date-editor</label>
    <div class="el-date-editor" id="el-input-wrap"><input id="p-el-input" class="el-input__inner" placeholder="选择月份" /></div>
  </div>
</fieldset>

<fieldset><legend>C. Element UI 月份选择器（只读 + 面板点选）</legend>
  <div class="row"><label>el-date-editor readonly</label>
    <div class="el-date-editor" id="el-month-wrap"><input id="p-el-month" class="el-input__inner" readonly placeholder="选择月份" /></div>
  </div>
  <div class="panel" id="el-month-panel" style="display:none">
    <div class="el-date-picker__header"><span>${Y} 年</span></div>
    <table class="el-month-table"><tr>
      ${Array.from({ length: 12 }, (_, i) => `<td data-m="${i + 1}"><div>${i + 1}月</div></td>`).join('')}
    </tr></table>
  </div>
</fieldset>

<fieldset><legend>D. Ant Design 月份选择器（只读 + 面板点选）</legend>
  <div class="row"><label>ant-picker readonly</label>
    <div class="ant-picker" id="ant-wrap"><input id="p-ant" readonly placeholder="请选择月份" /></div>
  </div>
  <div class="panel" id="ant-panel" style="display:none">
    <div class="ant-picker-header"><button type="button">${Y}年</button></div>
    <table class="ant-picker-month-panel"><tr>
      ${Array.from({ length: 12 }, (_, i) => `<td data-m="${i + 1}"><div class="ant-picker-cell-inner">${i + 1}月</div></td>`).join('')}
    </tr></table>
  </div>
</fieldset>

<fieldset><legend>E. 原生 select 的三种匹配</legend>
  <div class="row"><label>精确文本匹配</label><select id="s-exact"><option value="">请选择</option><option>博士</option><option>硕士研究生</option><option>本科</option></select></div>
  <div class="row"><label>需要包含匹配</label><select id="s-contains"><option value="">请选择</option><option>本科（统招）</option><option>专科</option></select></div>
  <div class="row"><label>只能靠 value 匹配</label><select id="s-value"><option value="">请选择</option><option value="${DEGREE}">选项甲</option><option value="xx">选项乙</option></select></div>
</fieldset>

<fieldset><legend>F. 四种自定义下拉结构</legend>
  <div class="row"><label>el-select</label>
    <div class="el-select" id="el-sel-wrap"><input id="p-el-sel" readonly placeholder="请选择" /></div>
  </div>
  <div class="row"><label>ant-select</label>
    <div class="ant-select" id="ant-sel-wrap"><input id="p-ant-sel" readonly placeholder="请选择" /></div>
  </div>
  <div class="row"><label>role=option</label>
    <div class="el-select" id="role-sel-wrap"><input id="p-role-sel" readonly placeholder="请选择" /></div>
  </div>
  <div class="row"><label>li.option</label>
    <div class="el-select" id="li-sel-wrap"><input id="p-li-sel" readonly placeholder="请选择" /></div>
  </div>
</fieldset>

<script>
const $ = (s) => document.querySelector(s);
function mkDropdown(wrapSel, inputSel, items, cls, itemTag) {
  const wrap = $(wrapSel), input = $(inputSel);
  const box = document.createElement('div');
  box.className = cls;
  box.style.display = 'none';
  box.style.position = 'absolute';
  box.style.top = '30px';
  box.style.left = '0';
  box.style.width = '250px';
  box.style.background = '#fff';
  box.style.border = '1px solid #dcdfe6';
  box.style.borderRadius = '4px';
  box.style.zIndex = '9';
  const ul = document.createElement('ul');
  ul.style.margin = '0'; ul.style.padding = '0';
  items.forEach((t) => {
    const li = document.createElement(itemTag || 'li');
    li.className = cls.indexOf('ant') >= 0 ? 'ant-select-item-option' : 'el-select-dropdown__item';
    if (cls.indexOf('role') >= 0) li.setAttribute('role', 'option');
    li.textContent = t;
    ul.appendChild(li);
  });
  box.appendChild(ul);
  wrap.appendChild(box);
  wrap.addEventListener('click', (e) => {
    const it = e.target.closest('li');
    if (it) { input.value = it.textContent.trim(); input.dispatchEvent(new Event('input', {bubbles:true})); input.dispatchEvent(new Event('change', {bubbles:true})); box.style.display = 'none'; return; }
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
  });
  return box;
}
const MAJOR = ${JSON.stringify(MAJOR)};
mkDropdown('#el-sel-wrap', '#p-el-sel', [MAJOR, '示例专业乙', '示例专业丁'], 'el-select-dropdown');
mkDropdown('#ant-sel-wrap', '#p-ant-sel', [MAJOR, '示例专业乙', '示例专业丁'], 'ant-select-dropdown');
mkDropdown('#role-sel-wrap', '#p-role-sel', [MAJOR, '示例专业乙', '示例专业丁'], 'role-list');
mkDropdown('#li-sel-wrap', '#p-li-sel', [MAJOR, '示例专业乙', '示例专业丁'], 'li-list');

// B. Element 可输入月份控件：Enter/change 时把输入规范成 YYYY-MM
const elInput = $('#p-el-input');
function normalizeElInput() {
  const m = (elInput.value || '').match(/(\\d{4})\\s*[-/.年]\\s*(\\d{1,2})/);
  if (m) elInput.value = m[1] + '-' + String(m[2]).padStart(2, '0');
}
elInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') normalizeElInput(); });
elInput.addEventListener('change', normalizeElInput);
elInput.addEventListener('blur', normalizeElInput);

// C. Element 只读月份面板
const elMonthWrap = $('#el-month-wrap'), elMonth = $('#p-el-month'), elPanel = $('#el-month-panel');
elMonthWrap.addEventListener('click', (e) => {
  if (e.target.closest('td')) { const td = e.target.closest('td'); elMonth.value = '${Y}-' + String(td.dataset.m).padStart(2, '0'); elMonth.dispatchEvent(new Event('input', {bubbles:true})); elMonth.dispatchEvent(new Event('change', {bubbles:true})); elPanel.style.display = 'none'; return; }
  elPanel.style.display = elPanel.style.display === 'none' ? 'block' : 'none';
});
elPanel.addEventListener('click', (e) => {
  const td = e.target.closest('td'); if (!td) return;
  elMonth.value = '${Y}-' + String(td.dataset.m).padStart(2, '0');
  elMonth.dispatchEvent(new Event('input', {bubbles:true}));
  elMonth.dispatchEvent(new Event('change', {bubbles:true}));
  elPanel.style.display = 'none';
});

// D. Ant 只读月份面板
const antWrap = $('#ant-wrap'), antInput = $('#p-ant'), antPanel = $('#ant-panel');
antWrap.addEventListener('click', () => { antPanel.style.display = antPanel.style.display === 'none' ? 'block' : 'none'; });
antPanel.addEventListener('click', (e) => {
  const td = e.target.closest('td'); if (!td) return;
  antInput.value = '${Y}-' + String(td.dataset.m).padStart(2, '0');
  antInput.dispatchEvent(new Event('input', {bubbles:true}));
  antInput.dispatchEvent(new Event('change', {bubbles:true}));
  antPanel.style.display = 'none';
});

window.__v = (id) => document.getElementById(id).value;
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
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); } }, 20000);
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
  console.log('=== 日期 / 月份 / 下拉 专项测试 ===\n');
  console.log(`简历里的入学时间: ${D}   →  期望能配合 YYYY-MM 控件\n`);

  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await createServer((req, res) => {
    if (req.url.startsWith('/picker')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGE); }
    else { res.writeHead(404); res.end('nf'); }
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
        if ((await evalIn(send, sid, 'chrome.runtime.getManifest().name')) === EXT_NAME) { swSid = sid; extId = new URL(t.url).host; break; }
      } catch (_) {}
    }
    if (!swSid) await sleep(300);
  }
  if (!swSid) throw new Error('找不到扩展 service worker');
  // 测试用简历写入 storage（扩展只从 storage 读简历，仓库里不含真实数据）
  await evalIn(send, swSid,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');


  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/picker` });
  pageSid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSid);
  await sleep(1600);

  const toggle = () => evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}'));
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
    return 'ok';
  })()`);
  await toggle(); await sleep(900);

  const SR = `document.getElementById('__af_host__').shadowRoot`;
  await evalIn(send, pageSid, `(() => {
    const b = ${SR}.querySelector('.af-mode');
    if (b.textContent === '追加') b.click();   // 用覆盖模式，结果确定
  })()`);

  async function arm(groupName, label) {
    return evalIn(send, pageSid, `(() => {
      const s = ${SR};
      const sec = [...s.querySelectorAll('.af-group')].find(x => x.querySelector('.af-gname').textContent === ${JSON.stringify(groupName)});
      if (!sec) return { ok: false, why: 'no-group' };
      const btn = [...sec.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === ${JSON.stringify(label)});
      if (!btn) return { ok: false, why: 'no-field' };
      btn.click();
      const toast = s.querySelector('.af-toast');
      return { ok: s.querySelector('.af-status').classList.contains('is-armed'), toast: toast ? toast.textContent : '' };
    })()`);
  }
  async function clickId(id) {
    await evalIn(send, pageSid, `(() => {
      const el = document.getElementById(${JSON.stringify(id)});
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + 5, clientY: r.top + 5 };
      el.dispatchEvent(new MouseEvent('mousemove', o));
      el.dispatchEvent(new MouseEvent('mousedown', o));
      el.dispatchEvent(new MouseEvent('mouseup', o));
      el.dispatchEvent(new MouseEvent('click', o));
    })()`);
    await sleep(600);
  }
  const val = (id) => evalIn(send, pageSid, `document.getElementById(${JSON.stringify(id)}).value`);

  async function caseFill(label, group, targetId, expect, name, beforeFirst) {
    if (beforeFirst) await beforeFirst();
    const a = await arm(group, label);
    if (!a.ok) { fail++; failures.push({ name, actual: 'arm-failed:' + JSON.stringify(a), expected: expect }); console.log(`  ❌ ${name}（无法选中字段）`); return; }
    await clickId(targetId);
    check(name, await val(targetId), expect);
  }

  /* ---------------------------------------------------- A. 原生输入框 */
  console.log('--- A. 原生输入框（数据 YYYY-MM-DD → 各格式目标）---');
  await caseFill('入学时间', '教育背景', 'p-month', `${Y}-${M}`, 'input[type=month]  应截断成 YYYY-MM');
  await caseFill('入学时间', '教育背景', 'p-date', D, 'input[type=date]   应为 YYYY-MM-DD');
  await caseFill('入学时间', '教育背景', 'p-ym', `${Y}-${M}`, 'placeholder=YYYY-MM  应为 YYYY-MM');
  await caseFill('入学时间', '教育背景', 'p-ymd', D, 'placeholder=YYYY-MM-DD 应为 YYYY-MM-DD');
  await caseFill('入学时间', '教育背景', 'p-slash', `${Y}/${M}/${DAY}`, 'placeholder=YYYY/MM/DD 应为 YYYY/MM/DD');
  await caseFill('入学时间', '教育背景', 'p-cn', `${Y}年${M}月`, 'placeholder=YYYY年MM月 应为 YYYY年MM月');

  /* ---------------------------------------------------- B/C/D 自定义日期 */
  console.log('\n--- B. Element 可输入月份控件 ---');
  async function resetElInput() {
    await evalIn(send, pageSid, `(() => {
      const i = document.getElementById('p-el-input');
      i.value = '';
      document.getElementById('el-month-panel').style.display = 'none';
    })()`);
  }
  await caseFill('入学时间', '教育背景', 'p-el-input', `${Y}-${M}`,
    'Element 可输入月份控件 → YYYY-MM', resetElInput);

  console.log('\n--- C. Element 只读月份控件（面板点选）---');
  async function resetElMonth() {
    await evalIn(send, pageSid, `(() => {
      document.getElementById('p-el-month').value = '';
      document.getElementById('el-month-panel').style.display = 'none';
    })()`);
  }
  await caseFill('入学时间', '教育背景', 'p-el-month', `${Y}-${M}`,
    'Element 只读 + 面板 → 点中对应月份', resetElMonth);

  console.log('\n--- D. Ant Design 只读月份控件（面板点选）---');
  async function resetAnt() {
    await evalIn(send, pageSid, `(() => {
      document.getElementById('p-ant').value = '';
      document.getElementById('ant-panel').style.display = 'none';
    })()`);
  }
  await caseFill('入学时间', '教育背景', 'p-ant', `${Y}-${M}`,
    'Ant 只读 + 面板 → 点中对应月份', resetAnt);

  /* ---------------------------------------------------- E. 原生 select */
  console.log('\n--- E. 原生 select 三种匹配 ---');
  await caseFill('学历', '教育背景', 's-exact', DEGREE, 'select 精确文本匹配');
  await evalIn(send, swSid, `(async () => {
    const { resume } = await chrome.storage.local.get(['resume']);
    const r = resume || ${JSON.stringify(JSON.stringify(RESUME))};
    const d = typeof r === 'string' ? JSON.parse(r) : r;
    d.education[0].degree = '本科';
    await chrome.storage.local.set({ resume: d });
  })()`);
  await toggle(); await sleep(250); await toggle(); await sleep(800);
  await caseFill('学历', '教育背景', 's-contains', '本科（统招）', 'select 包含匹配（本科 → 本科（统招））');
  await evalIn(send, swSid, `(async () => {
    const { resume } = await chrome.storage.local.get(['resume']);
    resume.education[0].degree = ${JSON.stringify(DEGREE)};
    await chrome.storage.local.set({ resume });
  })()`);
  await toggle(); await sleep(250); await toggle(); await sleep(800);
  await caseFill('学历', '教育背景', 's-value', DEGREE, 'select 只能靠 value 匹配');

  /* ---------------------------------------------------- F. 自定义下拉 */
  console.log('\n--- F. 四种自定义下拉结构 ---');
  await caseFill('专业', '教育背景', 'p-el-sel', MAJOR, 'el-select-dropdown__item');
  await caseFill('专业', '教育背景', 'p-ant-sel', MAJOR, 'ant-select-item-option');
  await caseFill('专业', '教育背景', 'p-role-sel', MAJOR, '[role=option]');
  await caseFill('专业', '教育背景', 'p-li-sel', MAJOR, 'li.option');

  await evalIn(send, swSid, `chrome.storage.local.remove(['resume']).then(()=>'ok')`);

  console.log('\n' + '='.repeat(56));
  console.log(`  通过 ${pass}    失败 ${fail}`);
  console.log('='.repeat(56));
  if (fail) {
    console.log('\n失败明细：');
    for (const f of failures) console.log(`- ${f.name}\n    期望 ${trunc(f.expected)}\n    实际 ${trunc(f.actual)}`);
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
