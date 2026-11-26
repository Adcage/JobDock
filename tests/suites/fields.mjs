/* 简历闪填 · 全量数据驱动测试
 * 把简历里每一个"有值"的字段，逐个走一遍「选字段 → 点目标 → 校验结果」
 * 另外覆盖：控件类型、日期格式变体、追加/覆盖、边界情况、持久化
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
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-all');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9334;
const HTTP_PORT = 8766;

const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));
const SCHEMA = JSON.parse(readFileSync(path.join(EXT_DIR, 'src', 'data/schema.json'), 'utf8'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trunc = (s) => { const t = String(s ?? ''); return t.length > 70 ? t.slice(0, 70) + '…' : t; };

let pass = 0; let fail = 0;
const failures = [];
function check(name, actual, expected) {
  if (String(actual) === String(expected)) { pass++; console.log(`  ✅ ${name}`); return true; }
  fail++; failures.push({ name, actual: String(actual), expected: String(expected) });
  console.log(`  ❌ ${name}
      期望 ${trunc(expected)}
      实际 ${trunc(actual)}`);
  return false;
}
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); return true; }
  fail++; failures.push({ name, actual: String(detail), expected: 'true' });
  console.log(`  ❌ ${name}   (${trunc(detail)})`);
  return false;
}

/* ------------------------------------------------- 构造测试用例 & 页面 */
function splitDateRange(text) {
  const hits = String(text || '').match(/\d{4}\s*[-/.年]\s*\d{1,2}(?:\s*[-/.月]\s*\d{1,2})?/g) || [];
  if (hits.length < 2) return null;
  const clean = (x) => x.replace(/\s+/g, '');
  return [clean(hits[0]), clean(hits[1])];
}

function isRangeField(f) {
  if (!f) return false;
  if (f.inputType === 'readonly') return true;
  if (/date_?range|daterange/i.test(f.key || '')) return true;
  if (/起止|区间|时间段/.test(f.name || '')) return true;
  return false;
}

const CASES = [];
for (const g of SCHEMA.groups) {
  const raw = RESUME[g.key];
  const recs = g.type === 'collection' ? (Array.isArray(raw) ? raw : []) : (raw ? [raw] : []);
  recs.forEach((rec, ri) => {
    for (const f of g.fields) {
      if (f.virtual) continue;
      const v = rec[f.key];
      if (v === null || v === undefined || String(v).trim() === '') continue;
      const value = String(v);
      let kind = 'text';
      if (f.inputType === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value)) kind = 'date';
      else if (f.inputType === 'month' && /^\d{4}-\d{2}$/.test(value)) kind = 'month';
      else if (f.inputType === 'textarea' || value.length > 60 || value.includes('\n')) kind = 'textarea';
      const rangeParts = isRangeField(f) ? splitDateRange(value) : null;
      const variants = rangeParts
        ? [
            { part: 'start', label: f.name + '（开始）', v: rangeParts[0] },
            { part: 'end', label: f.name + '（结束）', v: rangeParts[1] },
          ]
        : [{ part: null, label: f.name, v: value }];

      for (const va of variants) {
        let k = 'text';
        if (f.inputType === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(va.v)) k = 'date';
        else if (f.inputType === 'month' && /^\d{4}-\d{2}$/.test(va.v)) k = 'month';
        else if (f.inputType === 'textarea' || va.v.length > 60 || va.v.includes('\n')) k = 'textarea';
        CASES.push({
          groupKey: g.key, groupName: g.name, groupType: g.type,
          recIdx: ri, recCount: recs.length,
          fieldKey: f.key, fieldName: va.label, inputType: f.inputType || '',
          value: va.v, kind: k, part: va.part,
          elId: `t-${g.key}-${ri}-${f.key}${va.part ? '-' + va.part : ''}`,
        });
      }
    }
  });
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function buildPage() {
  const byGroup = new Map();
  for (const c of CASES) {
    if (!byGroup.has(c.groupKey)) byGroup.set(c.groupKey, []);
    byGroup.get(c.groupKey).push(c);
  }
  let body = '';
  for (const g of SCHEMA.groups) {
    const list = byGroup.get(g.key);
    if (!list) continue;
    body += `<fieldset><legend>${esc(g.name)}（${g.type === 'collection' ? '多条' : '单条'}）</legend>`;
    for (const c of list) {
      const tag = c.kind === 'textarea'
        ? `<textarea id="${c.elId}" data-af-target="${c.elId}"></textarea>`
        : `<input id="${c.elId}" data-af-target="${c.elId}" type="${c.kind === 'date' ? 'date' : c.kind === 'month' ? 'month' : 'text'}" />`;
      body += `<div class="row"><label>${esc(c.fieldName)}${c.recIdx ? ' #' + (c.recIdx + 1) : ''}</label>${tag}</div>`;
    }
    body += '</fieldset>';
  }
  return `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>全量测试</title>
<style>
body{font:13px/1.5 "Microsoft YaHei",system-ui,sans-serif;margin:0;padding:20px 26px;background:#f6f8fb}
fieldset{background:#fff;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 14px;padding:8px 14px}
legend{font-weight:600;color:#334155}
.row{display:flex;align-items:center;gap:8px;margin:5px 0}
.row>label{flex:0 0 150px;color:#475569;font-size:12px}
input,textarea{font:inherit;padding:3px 7px;border:1px solid #cbd5e1;border-radius:4px;width:340px}
textarea{height:46px}
#notfill{width:120px;height:26px;background:#eef2f7;border:1px dashed #94a3b8;border-radius:4px;display:flex;align-items:center;justify-content:center;color:#64748b}
</style></head><body>
<h1 style="font-size:17px;margin:0 0 4px">简历闪填 · 全量测试页（${CASES.length} 个字段）</h1>
<p style="color:#64748b;font-size:12px;margin:0 0 14px">每个盒子对应简历里一个真实字段。脚本会自动逐个填入并校验。</p>
<div class="row"><label>【不可填控件】</label><div id="notfill">我是个 div</div></div>
${body}
<script>
window.__events = {};
document.querySelectorAll('[data-af-target]').forEach(function (el) {
  window.__events[el.id] = { input: 0, change: 0, keydown: 0 };
  el.addEventListener('input', function () { window.__events[el.id].input++; });
  el.addEventListener('change', function () { window.__events[el.id].change++; });
  el.addEventListener('keydown', function () { window.__events[el.id].keydown++; });
});
window.__collect = function () {
  const out = {};
  document.querySelectorAll('[data-af-target]').forEach(el => { out[el.id] = el.value; });
  return out;
};
</script></body></html>`;
}

const PAGE_HTML = buildPage();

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
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); } }, 25000);
  });
  return { ws, send };
}

async function evalIn(send, sid, expression) {
  const r = await send('Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
  if (r.exceptionDetails) {
    throw new Error('页面脚本报错: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result.value;
}

let edgeProc = null; let server = null; let conn = null;
let pageSession = null; let swSession = null; let extId = null;

async function main() {
  console.log('=== 简历闪填 · 全量测试 ===\n');
  console.log(`测试用例：${CASES.length} 个有值字段`);

  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await createServer((req, res) => {
    if (req.url.startsWith('/all')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE_HTML);
    } else { res.writeHead(404); res.end('nf'); }
  }).listen(HTTP_PORT, '127.0.0.1');

  edgeProc = spawn(EDGE, [
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--load-extension=${EXT_DIR}`,
    `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run', '--no-default-browser-check',
    '--disable-features=msEdgeFirstRunExperience',
    '--window-size=1500,1000', 'about:blank',
  ], { stdio: 'ignore' });

  let version = null;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); if (r.ok) { version = await r.json(); break; } } catch (_) {}
    await sleep(250);
  }
  if (!version) throw new Error('调试端口未就绪');
  conn = await connect(version.webSocketDebuggerUrl);
  const send = conn.send;

  // 找我们自己的 service worker
  for (let i = 0; i < 40 && !swSession; i++) {
    const { targetInfos } = await send('Target.getTargets');
    for (const t of targetInfos) {
      if (t.type !== 'service_worker' || !t.url.startsWith('chrome-extension://')) continue;
      try {
        const sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
        await send('Runtime.enable', {}, sid);
        const name = await evalIn(send, sid, 'chrome.runtime.getManifest().name');
        if (name === EXT_NAME) { swSession = sid; extId = new URL(t.url).host; break; }
      } catch (_) {}
    }
    if (!swSession) await sleep(300);
  }
  if (!swSession) throw new Error('找不到扩展 service worker');
  // 测试用简历写入 storage（扩展只从 storage 读简历，仓库里不含真实数据）
  await evalIn(send, swSession,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');

  console.log(`扩展已加载: ${extId}\n`);

  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/all` });
  pageSession = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSession);
  await sleep(1800);

  const toggle = () => evalIn(send, swSession, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}'));
    if (!tab) return 'no-tab';
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
    return 'ok';
  })()`);

  ok('侧边栏可以打开', (await toggle()) === 'ok');
  await sleep(900);

  const SR = `document.getElementById('__af_host__').shadowRoot`;
  ok('侧边栏已展开', await evalIn(send, pageSession, `${SR}.querySelector('.af-root').classList.contains('is-open')`));

  // 切到「覆盖」模式，让每个字段的期望值确定
  await evalIn(send, pageSession, `(() => {
    const b = ${SR}.querySelector('.af-mode');
    if (b.textContent === '追加') b.click();
  })()`);

  /* ============================================================ 全量字段 */
  console.log('--- 1) 全量字段填写（114 项）---');
  const t0 = Date.now();
  const armFailures = [];

  const groupNameOf = (k) => SCHEMA.groups.find((g) => g.key === k).name;

  async function doCase(c) {
    return evalIn(send, pageSession, `(() => {
      const s = ${SR};
      const sec = [...s.querySelectorAll('.af-group')]
        .find(x => x.querySelector('.af-gname').textContent === ${JSON.stringify(c.groupName)});
      if (!sec) return 'no-group';
      const btn = [...sec.querySelectorAll('.af-item')]
        .find(b => b.dataset.record === ${JSON.stringify(String(c.recIdx))}
                && (b.dataset.part || null) === ${JSON.stringify(c.part || null)}
                && b.querySelector('.af-label').textContent === ${JSON.stringify(c.fieldName)});
      if (!btn) return 'no-field';
      btn.click();
      if (!s.querySelector('.af-status').classList.contains('is-armed')) return 'arm-failed';
      const el = document.getElementById(${JSON.stringify(c.elId)});
      if (!el) return 'no-target';
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + 5, clientY: r.top + 5 };
      el.dispatchEvent(new MouseEvent('mousemove', o));
      el.dispatchEvent(new MouseEvent('click', o));
      return 'ok';
    })()`);
  }

  // 按「组 + 记录」顺序执行
  const ordered = [...CASES].sort((a, b) => {
    const ia = SCHEMA.groups.findIndex((g) => g.key === a.groupKey);
    const ib = SCHEMA.groups.findIndex((g) => g.key === b.groupKey);
    return ia - ib || a.recIdx - b.recIdx;
  });

  for (const c of ordered) {
    const r = await doCase(c);
    if (r !== 'ok') armFailures.push(`${c.groupName}/${c.fieldName}: ${r}`);
    await sleep(190);
  }
  await sleep(500);

  // 多条记录的模块应该全部平铺展示（而不是下拉切换）
  const flatInfo = await evalIn(send, pageSession, `(() => {
    const s = ${SR};
    const out = {};
    for (const sec of s.querySelectorAll('.af-group')) {
      const name = sec.querySelector('.af-gname').textContent;
      out[name] = {
        recTitles: sec.querySelectorAll('.af-rec-title').length,
        chips: sec.querySelectorAll('.af-item').length,
        hasSelect: !!sec.querySelector('select.af-rec'),
      };
    }
    return out;
  })()`);
  const multiGroups = Object.entries(flatInfo).filter(([, v]) => v.recTitles > 1);
  ok('多条记录的模块全部平铺展示（无下拉切换）',
    multiGroups.length > 0 && multiGroups.every(([, v]) => !v.hasSelect && v.recTitles > 1),
    JSON.stringify(flatInfo));
  for (const [name, v] of multiGroups) {
    console.log(`      ${name}: ${v.recTitles} 条记录平铺，共 ${v.chips} 个标签，下拉=${v.hasSelect}`);
  }

  const actual = await evalIn(send, pageSession, `window.__collect()`);

  let fieldOk = 0;
  const badFields = [];
  for (const c of ordered) {
    const got = actual[c.elId];
    const exp = c.value;
    if (got === exp) fieldOk++;
    else { fail++; badFields.push({ c, got }); }
  }
  if (!badFields.length) pass += 1;
  // 分组明细
  const stat = new Map();
  for (const c of ordered) {
    const k = c.groupName;
    if (!stat.has(k)) stat.set(k, { ok: 0, total: 0, recs: c.recCount });
    const s0 = stat.get(k);
    s0.total++;
    if (actual[c.elId] === c.value) s0.ok++;
  }
  for (const [name, st] of stat) {
    const mark = st.ok === st.total ? '✅' : '❌';
    console.log(`   ${mark} ${name}${st.recs > 1 ? `（${st.recs} 条记录）` : ''}: ${st.ok}/${st.total} 字段`);
  }
  console.log(`   合计 ${fieldOk}/${ordered.length} 个字段写入正确` +
    (armFailures.length ? `  （${armFailures.length} 个操作异常）` : ''));
  if (badFields.length) {
    console.log('   失败字段：');
    for (const b of badFields.slice(0, 12)) {
      console.log(`     - ${b.c.groupName}/${b.c.fieldName} (${b.c.kind})\n         期望 ${trunc(b.c.value)}\n         实际 ${trunc(b.got)}`);
    }
    if (badFields.length > 12) console.log(`     …还有 ${badFields.length - 12} 个`);
  }
  if (armFailures.length) {
    console.log('   操作异常：');
    for (const a of armFailures.slice(0, 10)) console.log('     - ' + a);
  }
  ok('全量字段填写 100% 正确', badFields.length === 0 && armFailures.length === 0,
    `${badFields.length} 字段错 / ${armFailures.length} 操作异常`);

  // 事件派发检查：React/Vue 受控组件必须靠 input/change 才能感知变化
  const evts = await evalIn(send, pageSession, `window.__events`);
  const noEvt = ordered.filter((c) => {
    const e = evts[c.elId] || {};
    return !(e.input >= 1 && e.change >= 1);
  });
  ok(`${ordered.length} 个目标全部收到 input + change 事件`, noEvt.length === 0,
    noEvt.slice(0, 5).map((c) => `${c.groupName}/${c.fieldName}`).join(', ') + ` 共 ${noEvt.length} 个缺失`);
  console.log(`   耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s\n`);

  /* ============================================================ 控件专项 */
  console.log('--- 2) 控件类型专项 ---');

  async function armLabel(groupName, label) {
    return evalIn(send, pageSession, `(() => {
      const s = ${SR};
      const sec = [...s.querySelectorAll('.af-group')]
        .find(x => x.querySelector('.af-gname').textContent === ${JSON.stringify(groupName)});
      const btn = [...sec.querySelectorAll('.af-item')]
        .find(b => b.querySelector('.af-label').textContent === ${JSON.stringify(label)});
      if (!btn) return 'no-field';
      btn.click();
      const st = s.querySelector('.af-status');
      const toast = s.querySelector('.af-toast');
      return { armed: st.classList.contains('is-armed'), toast: toast ? toast.textContent : '' };
    })()`);
  }

  async function clickById(id) {
    await evalIn(send, pageSession, `(() => {
      const el = document.getElementById(${JSON.stringify(id)});
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + 5, clientY: r.top + 5 };
      el.dispatchEvent(new MouseEvent('mousemove', o));
      el.dispatchEvent(new MouseEvent('click', o));
    })()`);
    await sleep(200);
  }

  const valOf = (id) => evalIn(send, pageSession, `document.getElementById(${JSON.stringify(id)}).value`);

  // 2.1 原生 select
  await evalIn(send, pageSession, `document.body.insertAdjacentHTML('beforeend',
    '<fieldset id="cx"><legend>专项</legend>' +
    '<div class="row"><label>学历</label><select id="c-degree"><option value="">请选择</option><option>博士研究生</option><option>硕士研究生</option><option>本科</option><option>专科</option></select></div>' +
    '<div class="row"><label>入职月份</label><input id="c-month" type="month" /></div>' +
    '<div class="row"><label>日期A</label><input id="c-date1" type="date" /></div>' +
    '<div class="row"><label>日期B</label><input id="c-date2" type="date" /></div>' +
    '<div class="row"><label>追加测试</label><input id="c-append" type="text" value="前缀-" /></div>' +
    '<div class="row"><label>覆盖测试</label><input id="c-over" type="text" value="旧内容" /></div>' +
    '</fieldset>')`);

  let a = await armLabel('教育背景', '学历');
  ok('能选中「学历」字段', a.armed, JSON.stringify(a));
  await clickById('c-degree');
  check('原生 select 选中正确项', await valOf('c-degree'), RESUME.education[0].degree);

  // 2.2 追加 / 覆盖
  await evalIn(send, pageSession, `(() => {
    const b = ${SR}.querySelector('.af-mode');
    if (b.textContent === '覆盖') b.click();
  })()`);
  a = await armLabel('个人信息', '姓名');
  await clickById('c-append');
  check('追加模式：前缀+姓名', await valOf('c-append'), '前缀-' + RESUME.personal.name);

  // 追加幂等：再填一次同样的值，不应该重复
  a = await armLabel('个人信息', '姓名');
  await clickById('c-append');
  check('追加幂等：重复填同一值不叠加', await valOf('c-append'), '前缀-' + RESUME.personal.name);

  await evalIn(send, pageSession, `(() => {
    const b = ${SR}.querySelector('.af-mode');
    if (b.textContent === '追加') b.click();
  })()`);
  a = await armLabel('个人信息', '姓名');
  await clickById('c-over');
  check('覆盖模式：替换原内容', await valOf('c-over'), RESUME.personal.name);

  /* ============================================================ 日期变体 */
  console.log('\n--- 3) 日期格式解析（3 种写法）---');
  const dateVariants = [
    { input: '2019-09-01 - 2021-07-01', expect: '2019-09-01', id: 'c-date1' },
    { input: '2019年9月', expect: '2019-09-01', id: 'c-date2' },
  ];
  for (const v of dateVariants) {
    await evalIn(send, swSession, `(async () => {
      const { resume } = await chrome.storage.local.get(['resume']);
      const base = resume || ${JSON.stringify(JSON.stringify(RESUME))};
      const data = typeof base === 'string' ? JSON.parse(base) : base;
      data.education[0].start_date = ${JSON.stringify(v.input)};
      await chrome.storage.local.set({ resume: data });
      return 'ok';
    })()`);
    await toggle(); await sleep(250); await toggle(); await sleep(800);
    a = await armLabel('教育背景', '入学时间');
    if (!a.armed) { ok(`日期变体「${v.input}」能选中字段`, false, JSON.stringify(a)); continue; }
    await clickById(v.id);
    check(`日期变体「${v.input}」→ ${v.expect}`, await valOf(v.id), v.expect);
  }

  // 纯年份
  await evalIn(send, swSession, `(async () => {
    const { resume } = await chrome.storage.local.get(['resume']);
    const data = resume;
    data.education[0].start_date = '2023';
    await chrome.storage.local.set({ resume: data });
    return 'ok';
  })()`);
  await toggle(); await sleep(250); await toggle(); await sleep(800);
  a = await armLabel('教育背景', '入学时间');
  await clickById('c-date1');
  check('日期变体「纯年份 2023」→ 2023-01-01', await valOf('c-date1'), '2023-01-01');

  // month
  await evalIn(send, swSession, `(async () => {
    const { resume } = await chrome.storage.local.get(['resume']);
    resume.education[0].start_date = '2018-09-01';
    resume.job_intention.availability_date = '2025-06';
    await chrome.storage.local.set({ resume });
    return 'ok';
  })()`);
  await toggle(); await sleep(250); await toggle(); await sleep(800);
  a = await armLabel('求职意向', '预计入职时间');
  if (a.armed) {
    await clickById('c-month');
    check('input[type=month] 写入 YYYY-MM', await valOf('c-month'), '2025-06');
  } else {
    ok('「预计入职时间」字段可选中', false, JSON.stringify(a));
  }

  /* ============================================================ 边界情况 */
  console.log('\n--- 4) 边界情况 ---');

  // 4.1 空字段拒绝
  a = await armLabel('个人信息', '身份证号');
  ok('空字段不会进入取点模式', !a.armed, JSON.stringify(a));
  ok('空字段给出提示', /空/.test(a.toast || ''), a.toast);

  // 4.2 点到不可填控件（div）
  a = await armLabel('个人信息', '姓名');
  await evalIn(send, pageSession, `(() => {
    const el = document.getElementById('notfill');
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + 5, clientY: r.top + 5 };
    el.dispatchEvent(new MouseEvent('click', o));
  })()`);
  await sleep(250);
  const toastNoTarget = await evalIn(send, pageSession,
    `(() => { const t = ${SR}.querySelector('.af-toast'); return t ? t.textContent : ''; })()`);
  ok('点不可填控件时给出提示', /不是输入框/.test(toastNoTarget), toastNoTarget);
  ok('提示里带上退出方式（Esc）', /Esc/.test(toastNoTarget), toastNoTarget);
  const stillArmed = await evalIn(send, pageSession, `${SR}.querySelector('.af-status').classList.contains('is-armed')`);
  ok('点不可填控件后仍保持选中（可继续点正确位置）', stillArmed, stillArmed);

  // 4.3 Esc 取消
  const esc = await evalIn(send, pageSession, `(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return ${SR}.querySelector('.af-status').classList.contains('is-armed');
  })()`);
  ok('Esc 取消选中', !esc, esc);

  // 4.4 搜索
  const search = await evalIn(send, pageSession, `(() => {
    const s = ${SR}; const b = s.querySelector('.af-search');
    const before = s.querySelectorAll('.af-item').length;
    b.value = '学校'; b.dispatchEvent(new Event('input', { bubbles: true }));
    const mid = s.querySelectorAll('.af-item').length;
    b.value = '不存在的字段xyz'; b.dispatchEvent(new Event('input', { bubbles: true }));
    const none = s.querySelectorAll('.af-item').length;
    const emptyBox = !!s.querySelector('.af-nothing');
    b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true }));
    const after = s.querySelectorAll('.af-item').length;
    return { before, mid, none, emptyBox, after };
  })()`);
  ok('搜索能过滤列表', search.mid > 0 && search.mid < search.before, JSON.stringify(search));
  ok('搜索无结果时显示空状态', search.none === 0 && search.emptyBox, JSON.stringify(search));
  ok('清空搜索后恢复全部', search.after === search.before, JSON.stringify(search));

  // 4.5 显隐空字段
  const toggleEmpty = await evalIn(send, pageSession, `(() => {
    const s = ${SR};
    const full = s.querySelectorAll('.af-item').length;
    s.querySelector('.af-empty').click();
    const onlyValued = s.querySelectorAll('.af-item').length;
    s.querySelector('.af-empty').click();
    const back = s.querySelectorAll('.af-item').length;
    return { full, onlyValued, back };
  })()`);
  ok('「有值」模式只显示有内容的字段', toggleEmpty.onlyValued > 0 && toggleEmpty.onlyValued < toggleEmpty.full, JSON.stringify(toggleEmpty));
  ok('切回「全部」恢复完整列表', toggleEmpty.back === toggleEmpty.full, JSON.stringify(toggleEmpty));

  // 4.6 关闭 / 重开
  await evalIn(send, pageSession, `${SR}.querySelector('.af-close').click()`);
  ok('关闭按钮生效', await evalIn(send, pageSession, `${SR}.querySelector('.af-root').classList.contains('is-open')`) === false);
  await toggle(); await sleep(700);
  ok('可重复打开', await evalIn(send, pageSession, `${SR}.querySelector('.af-root').classList.contains('is-open')`));

  /* ============================================================ 数据持久化 */
  console.log('\n--- 5) 数据持久化 ---');
  const MARK = '持久化标记ZZZ';
  await evalIn(send, swSession, `(async () => {
    const { resume } = await chrome.storage.local.get(['resume']);
    resume.personal.name = ${JSON.stringify(MARK)};
    await chrome.storage.local.set({ resume });
    return 'ok';
  })()`);
  await toggle(); await sleep(250); await toggle(); await sleep(800);
  const shown = await evalIn(send, pageSession, `(() => {
    const s = ${SR};
    const sec = [...s.querySelectorAll('.af-group')].find(x => x.querySelector('.af-gname').textContent === '个人信息');
    const btn = [...sec.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    return btn.querySelector('.af-val').textContent;
  })()`);
  check('storage 里的数据改动后侧边栏立即读到', shown, MARK);

  await evalIn(send, swSession, `chrome.storage.local.remove(['resume']).then(() => 'ok')`);
  await toggle(); await sleep(250); await toggle(); await sleep(800);
  const cleared = await evalIn(send, pageSession, `(() => {
    const s = ${SR};
    return {
      chips: s.querySelectorAll('.af-item').length,
      emptyHint: !!s.querySelector('.af-nothing'),
    };
  })()`);
  // 新设计：仓库里不再放真实简历，清掉 storage 后侧边栏应该是空的
  ok('清掉 storage 后侧边栏变空（仓库里不含真实数据）',
    cleared.chips === 0 && cleared.emptyHint, JSON.stringify(cleared));

  // 重新种子，后面的选项页/持久化测试还要用
  await evalIn(send, swSession,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');
  await toggle(); await sleep(250); await toggle(); await sleep(800);

  /* ============================================================ 选项页 */
  console.log('\n--- 6) 选项页 ---');
  const { targetId: optTarget } = await send('Target.createTarget', { url: `chrome-extension://${extId}/src/settings/index.html` });
  const optSid = (await send('Target.attachToTarget', { targetId: optTarget, flatten: true })).sessionId;
  await send('Runtime.enable', {}, optSid);
  await sleep(1400);
  const opt = await evalIn(send, optSid, `(() => {
    const ta = document.getElementById('editor');
    const rows = document.querySelectorAll('#schemaTable tr').length;
    return { len: ta ? ta.value.length : 0, rows, overview: document.getElementById('overview').textContent.length };
  })()`);
  ok('选项页载入简历 JSON', opt.len > 5000, JSON.stringify(opt));
  ok('选项页渲染 16 个模块对照表', opt.rows >= 17, opt.rows);

  // 保存非法 JSON 应被拦住
  const badSave = await evalIn(send, optSid, `(() => {
    const ta = document.getElementById('editor');
    ta.value = '{ 这不是合法JSON';
    document.getElementById('save').click();
    return document.getElementById('msg').textContent;
  })()`);
  ok('非法 JSON 被拦住并提示', /JSON 格式有误/.test(badSave), badSave);

  /* ============================================================ 汇总 */
  console.log('\n' + '='.repeat(58));
  console.log(`  通过 ${pass}    失败 ${fail}`);
  console.log('='.repeat(58));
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
catch (e) { console.error('\n异常终止：', e && e.stack ? e.stack : e); rc = 1; }
finally { await cleanup(); process.exit(rc); }
