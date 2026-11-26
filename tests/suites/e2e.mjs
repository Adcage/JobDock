/* 简历闪填 · 端到端测试 v2
 * 真实 Edge + 真实扩展 + 真实页面 DOM。
 * 只使用临时 user-data-dir，不触碰用户正在使用的 Edge 配置。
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
const TEST_DIR = path.join(ROOT, 'tests', 'pages');
const PROFILE = path.join(HERE, '..', '.tmp', '.profile');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9333;
const HTTP_PORT = 8765;
const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trunc = (s) => {
  const t = String(s ?? '');
  return t.length > 100 ? t.slice(0, 100) + '…' : t;
};

/* ------------------------------------------------------------------ 断言 */
let pass = 0;
let fail = 0;
const failures = [];

function check(name, actual, expected) {
  if (String(actual) === String(expected)) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    failures.push({ name, actual: String(actual), expected: String(expected) });
    console.log(`  ❌ ${name}\n      期望: ${trunc(expected)}\n      实际: ${trunc(actual)}`);
  }
}

function checkTrue(name, cond, detail) {
  if (cond) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    failures.push({ name, actual: String(detail), expected: 'true' });
    console.log(`  ❌ ${name}   (${trunc(detail)})`);
  }
}

/* ------------------------------------------------------------------ CDP */
async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let seq = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (!msg.id || !pending.has(msg.id)) return;
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error)));
    else resolve(msg.result);
  });

  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('CDP 超时: ' + method));
        }
      }, 20000);
    });

  return { ws, send };
}

async function evalIn(send, sessionId, expression) {
  const r = await send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true, userGesture: true },
    sessionId
  );
  if (r.exceptionDetails) {
    throw new Error('页面脚本报错: ' +
      (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result.value;
}

/* ------------------------------------------------------- 静态文件服务器 */
function startServer() {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
  const server = createServer((req, res) => {
    const url = req.url.split('?')[0];
    const file = path.join(TEST_DIR, url === '/' ? 'form.html' : decodeURIComponent(url));
    if (!file.startsWith(TEST_DIR) || !existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain; charset=utf-8' });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(HTTP_PORT, '127.0.0.1', () => resolve(server)));
}

/* ------------------------------------------------------------------ 主流程 */
let edgeProc = null;
let server = null;
let conn = null;
let pageSession = null;
let swSession = null;
let extId = null;

/** 在所有 service worker 目标里找到我们自己的那个扩展 */
async function findOurServiceWorker(send) {
  const { targetInfos } = await send('Target.getTargets');
  const sws = targetInfos.filter(
    (t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension://')
  );
  for (const t of sws) {
    let sid;
    try {
      sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
      await send('Runtime.enable', {}, sid);
      const name = await evalIn(send, sid, `chrome.runtime.getManifest().name`);
      if (name === EXT_NAME) {
        return { target: t, sessionId: sid, id: new URL(t.url).host };
      }
    } catch (_) {
      /* 某些内置扩展不允许求值，跳过 */
    }
  }
  return null;
}

async function main() {
  console.log('=== 简历闪填 · 端到端测试 ===\n');

  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await startServer();
  console.log(`[1/7] 测试页服务 http://127.0.0.1:${HTTP_PORT}/form.html`);

  edgeProc = spawn(EDGE, [
    `--user-data-dir=${PROFILE}`,
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--load-extension=${EXT_DIR}`,
    `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-features=msEdgeFirstRunExperience',
    '--window-size=1400,900',
    'about:blank',
  ], { stdio: 'ignore' });

  let version = null;
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (r.ok) { version = await r.json(); break; }
    } catch (_) { /* 等待 */ }
    await sleep(300);
  }
  if (!version) throw new Error('调试端口未就绪');
  console.log(`[2/7] 浏览器 ${version.Browser}`);

  conn = await connect(version.webSocketDebuggerUrl);
  const send = conn.send;

  const found = await (async () => {
    for (let i = 0; i < 40; i++) {
      const r = await findOurServiceWorker(send);
      if (r) return r;
      await sleep(300);
    }
    return null;
  })();
  if (!found) throw new Error('没有找到扩展的 service worker（扩展可能未加载）');
  extId = found.id;
  swSession = found.sessionId;
  // 测试用简历写入 storage（扩展只从 storage 读简历，仓库里不含真实数据）
  await evalIn(send, swSession,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');

  check('扩展已加载且能被识别', true, true);
  console.log(`      扩展 ID: ${extId}`);

  const { targetId: pageTarget } = await send('Target.createTarget', {
    url: `http://127.0.0.1:${HTTP_PORT}/form.html`,
  });
  pageSession = (await send('Target.attachToTarget', { targetId: pageTarget, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSession);
  console.log('[3/7] 测试页已打开');
  await sleep(1800);

  /* --------------------------------------------------------- 触发侧边栏 */
  const toggle = () => evalIn(send, swSession, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}'));
    if (!tab) return 'no-tab';
    try { await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' }); return 'ok'; }
    catch (e) { return 'err:' + (e && e.message); }
  })()`);

  check('后台向页面发送 AF_TOGGLE', await toggle(), 'ok');
  await sleep(900);

  const sr = `document.getElementById('__af_host__').shadowRoot`;

  check('侧边栏宿主已注入', await evalIn(send, pageSession,
    `!!document.getElementById('__af_host__')`), true);
  check('侧边栏已展开', await evalIn(send, pageSession,
    `${sr}.querySelector('.af-root').classList.contains('is-open')`), true);

  const info = await evalIn(send, pageSession, `(() => {
    const s = ${sr};
    return {
      items: s.querySelectorAll('.af-item').length,
      groups: [...s.querySelectorAll('.af-gname')].map(n => n.textContent),
      countText: s.querySelector('.af-count').textContent,
    };
  })()`);
  checkTrue('字段条目数 > 100', info.items > 100, info.items);
  console.log(`[4/7] 侧边栏渲染完成：${info.items} 项 / ${info.groups.length} 个分组`);
  console.log(`      分组：${info.groups.join('、')}`);

  /* ---------------------------------------------------------- 操作辅助 */
  async function arm(groupName, label) {
    return evalIn(send, pageSession, `(() => {
      const s = ${sr};
      const g = ${JSON.stringify(groupName)};
      let scope = s;
      if (g) {
        scope = [...s.querySelectorAll('.af-group')]
          .find(x => x.querySelector('.af-gname').textContent === g) || null;
        if (!scope) return { ok: false, why: 'no-group' };
      }
      const btn = [...scope.querySelectorAll('.af-item')]
        .find(b => b.querySelector('.af-label').textContent === ${JSON.stringify(label)});
      if (!btn) return { ok: false, why: 'no-field' };
      btn.click();
      const st = s.querySelector('.af-status');
      const toast = s.querySelector('.af-toast');
      return {
        ok: st.classList.contains('is-armed'),
        status: st.textContent,
        toast: toast ? toast.textContent : '',
        value: btn.querySelector('.af-val').textContent.slice(0, 20),
      };
    })()`);
  }

  async function clickEl(js) {
    return evalIn(send, pageSession, `(() => {
      const el = ${js};
      if (!el) return 'no-el';
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window,
                  clientX: r.left + 5, clientY: r.top + 5 };
      el.dispatchEvent(new MouseEvent('mousemove', o));
      el.dispatchEvent(new MouseEvent('mousedown', o));
      el.dispatchEvent(new MouseEvent('mouseup', o));
      el.dispatchEvent(new MouseEvent('click', o));
      return 'clicked';
    })()`);
  }

  async function fill(groupName, label, selectorJs) {
    const a = await arm(groupName, label);
    if (!a.ok) return { step: 'arm', ...a };
    const c = await clickEl(selectorJs);
    if (c !== 'clicked') return { step: 'click', clicked: c };
    await sleep(450);
    const toast = await evalIn(send, pageSession,
      `(() => { const t = ${sr}.querySelector('.af-toast'); return t ? t.textContent : ''; })()`);
    return { step: 'done', toast };
  }

  const readState = () => evalIn(send, pageSession, `window.__readState()`);

  const P = RESUME.personal;
  const E = (RESUME.education || [])[0] || {};
  const PJ = RESUME.projects || [];

  /* ------------------------------------------------------------- 用例 */
  console.log('\n[5/7] 逐项验证\n');

  /* --- 搜索过滤 --- */
  await evalIn(send, pageSession, `(() => {
    const s = ${sr}; const b = s.querySelector('.af-search');
    b.value = '电话'; b.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  const nFiltered = await evalIn(send, pageSession, `${sr}.querySelectorAll('.af-item').length`);
  checkTrue('搜索「电话」可过滤列表', nFiltered > 0 && nFiltered < info.items, nFiltered);
  await evalIn(send, pageSession, `(() => {
    const s = ${sr}; const b = s.querySelector('.af-search');
    b.value = ''; b.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(150);

  /* --- 1. 文本框 --- */
  let r = await fill('个人信息', '姓名', `document.getElementById('t-name')`);
  check('文本框：取点流程完成', r.step === 'done' ? 'done' : JSON.stringify(r), 'done');
  let st = await readState();
  check('文本框：姓名写入正确', st.name, P.name);

  /* --- 2. tel --- */
  r = await fill('个人信息', '电话', `document.getElementById('t-phone')`);
  st = await readState();
  check('tel 输入框：手机号写入正确', st.phone, P.phone);

  /* --- 3. textarea --- */
  r = await fill('个人信息', '自我介绍（自我评价）', `document.getElementById('t-intro')`);
  st = await readState();
  check('textarea：写入结果', r.step === 'done' ? 'done' : JSON.stringify(r), 'done');
  checkTrue('textarea：内容非空且长度一致',
    st.intro.length === String(P.self_introduction).length,
    `实际 ${st.intro.length} / 期望 ${String(P.self_introduction).length}；toast=${trunc(r.toast)}`);

  /* --- 4. contenteditable --- */
  r = await fill('个人信息', '个人优势', `document.getElementById('t-adv')`);
  st = await readState();
  check('contenteditable：内容写入正确', st.adv, P.personal_advantages);

  /* --- 5. 追加模式 --- */
  r = await fill('个人信息', '姓名', `document.getElementById('t-prefilled')`);
  st = await readState();
  check('追加模式：保留原内容并追加', st.prefilled, '已有内容' + P.name);

  /* --- 6. 覆盖模式 --- */
  const modeTxt = await evalIn(send, pageSession,
    `(() => { const b = ${sr}.querySelector('.af-mode'); b.click(); return b.textContent; })()`);
  check('模式切换按钮显示「覆盖」', modeTxt, '覆盖');
  r = await fill('个人信息', '姓名', `document.getElementById('t-prefilled')`);
  st = await readState();
  check('覆盖模式：替换原内容', st.prefilled, P.name);
  await evalIn(send, pageSession, `${sr}.querySelector('.af-mode').click()`);

  /* --- 7. 原生 select --- */
  r = await fill('教育背景', '学历', `document.getElementById('t-degree')`);
  st = await readState();
  check('原生 select：选中正确选项', st.degree, E.degree);

  /* --- 8. date --- */
  r = await fill('教育背景', '入学时间', `document.getElementById('t-start')`);
  st = await readState();
  check('input[type=date]：日期写入正确', st.start, E.start_date);

  /* --- 9. 自定义下拉（先往假下拉里补一个与简历值完全一致的选项） --- */
  const majorValue = E.major || E.major_category || '';
  console.log(`      自定义下拉测试值：${majorValue}`);
  await evalIn(send, pageSession, `(() => {
    const ul = document.querySelector('#t-major .el-select-dropdown ul');
    const li = document.createElement('li');
    li.className = 'el-select-dropdown__item';
    li.textContent = ${JSON.stringify(majorValue)};
    ul.appendChild(li);
  })()`);
  r = await fill('教育背景', '专业', `document.querySelector('#t-major input')`);
  st = await readState();
  check('自定义下拉：选中候选并回填', st.major, majorValue);

  /* --- 10. 多条记录平铺（原下拉切换已取消）--- */
  const rec = await evalIn(send, pageSession, `(() => {
    const s = ${sr};
    const sec = [...s.querySelectorAll('.af-group')]
      .find(x => x.querySelector('.af-gname').textContent === '项目经历');
    if (!sec) return { ok: false, why: 'no-group' };
    const titles = [...sec.querySelectorAll('.af-rec-title')].map(n => n.textContent);
    const recs = new Set([...sec.querySelectorAll('.af-item')].map(b => b.dataset.record));
    return {
      ok: true,
      titles,
      recordCount: recs.size,
      hasSelect: !!sec.querySelector('select.af-rec'),
      chips: sec.querySelectorAll('.af-item').length,
    };
  })()`);
  checkTrue('项目经历两条记录全部平铺展示', rec.ok && rec.recordCount === 2 && rec.titles.length === 2, JSON.stringify(rec));
  checkTrue('不再使用下拉切换记录', rec.hasSelect === false, JSON.stringify(rec.hasSelect));
  if (rec.ok && rec.recordCount === 2) {
    // 直接点第 2 条记录的「项目名称」，不需要先切换
    r = await evalIn(send, pageSession, `(() => {
      const s = ${sr};
      const sec = [...s.querySelectorAll('.af-group')]
        .find(x => x.querySelector('.af-gname').textContent === '项目经历');
      const btn = [...sec.querySelectorAll('.af-item')]
        .find(b => b.dataset.record === '1' && b.querySelector('.af-label').textContent === '项目名称');
      if (!btn) return 'no-chip';
      btn.click();
      const el = document.getElementById('t-proj');
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
      return 'ok';
    })()`);
    await sleep(400);
    st = await readState();
    check('直接点第 2 条记录的字段，填入的是第 2 个项目', st.proj, PJ[1] ? PJ[1].name : '');
  }

  /* --- 11. Esc 取消 --- */
  const esc = await evalIn(send, pageSession, `(() => {
    const s = ${sr};
    [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名').click();
    const before = s.querySelector('.af-status').classList.contains('is-armed');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    const after = s.querySelector('.af-status').classList.contains('is-armed');
    return { before, after };
  })()`);
  checkTrue('Esc 能取消选中', esc.before && !esc.after, JSON.stringify(esc));

  /* --- 12. 关闭 / 重开 --- */
  const closed = await evalIn(send, pageSession,
    `(() => { ${sr}.querySelector('.af-close').click(); return ${sr}.querySelector('.af-root').classList.contains('is-open'); })()`);
  check('关闭按钮生效', closed, false);

  check('再次打开侧边栏', await toggle(), 'ok');
  await sleep(700);
  const reopened = await evalIn(send, pageSession, `(() => {
    const s = ${sr};
    return { open: s.querySelector('.af-root').classList.contains('is-open'),
             items: s.querySelectorAll('.af-item').length };
  })()`);
  check('重开后侧边栏是展开状态', reopened.open, true);
  checkTrue('重开后字段列表完整', reopened.items > 100, reopened.items);

  /* --- 13. 选项页 --- */
  const { targetId: optTarget } = await send('Target.createTarget', {
    url: `chrome-extension://${extId}/src/settings/index.html`,
  });
  const optSession = (await send('Target.attachToTarget', { targetId: optTarget, flatten: true })).sessionId;
  await send('Runtime.enable', {}, optSession);
  await sleep(1500);
  const opt = await evalIn(send, optSession, `(() => {
    const ta = document.getElementById('editor');
    return {
      hasEditor: !!ta,
      len: ta ? ta.value.length : 0,
      overview: document.getElementById('overview').textContent.slice(0, 30),
      rows: document.querySelectorAll('#schemaTable tr').length,
    };
  })()`);
  checkTrue('选项页载入简历数据', opt.hasEditor && opt.len > 1000, JSON.stringify(opt));
  checkTrue('选项页渲染字段对照表', opt.rows > 10, opt.rows);

  /* --- 14. 数据保存后侧边栏能读到（改一个值再验证） --- */
  const newName = '测试改名ABC';
  await evalIn(send, optSession, `(async () => {
    const data = JSON.parse(document.getElementById('editor').value);
    data.personal.name = ${JSON.stringify(newName)};
    await chrome.storage.local.set({ resume: data });
    return 'saved';
  })()`);
  await sleep(200);
  await toggle();          // 关闭
  await sleep(200);
  await toggle();          // 重新打开 → 触发 refreshData
  await sleep(800);
  const afterSave = await evalIn(send, pageSession, `(() => {
    const s = ${sr};
    const sec = [...s.querySelectorAll('.af-group')]
      .find(x => x.querySelector('.af-gname').textContent === '个人信息');
    const btn = [...sec.querySelectorAll('.af-item')]
      .find(b => b.querySelector('.af-label').textContent === '姓名');
    return btn ? btn.querySelector('.af-val').textContent : '(未找到)';
  })()`);
  check('选项页保存的数据侧边栏能读到', afterSave, newName);

  // 复原
  await evalIn(send, optSession, `chrome.storage.local.remove(['resume']).then(() => 'ok')`);
  await sleep(200);

  /* ------------------------------------------------------------- 汇总 */
  console.log('\n[6/7] 测试结束\n');
  console.log('='.repeat(54));
  console.log(`  通过 ${pass}    失败 ${fail}`);
  console.log('='.repeat(54));
  if (fail) {
    console.log('\n失败明细：');
    for (const f of failures) {
      console.log(`- ${f.name}\n    期望 ${trunc(f.expected)}\n    实际 ${trunc(f.actual)}`);
    }
  }
  return fail === 0;
}

async function cleanup() {
  try { if (conn?.ws) conn.ws.close(); } catch (_) {}
  try { if (server) server.close(); } catch (_) {}
  try {
    if (edgeProc && !edgeProc.killed) {
      edgeProc.kill();
      await sleep(600);
    }
  } catch (_) {}
}

let rc = 1;
try {
  rc = (await main()) ? 0 : 1;
} catch (e) {
  console.error('\n测试异常终止：', e && e.stack ? e.stack : e);
  rc = 1;
} finally {
  await cleanup();
  process.exit(rc);
}
