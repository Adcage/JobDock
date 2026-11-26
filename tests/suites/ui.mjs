/* 简历闪填 · 新版 UI 测试
 * 验证：悬浮球（出现/拖动/记忆位置/点击展开）、只显示字段名、
 *       悬浮才显示内容、左侧模块导航（滚动跳转 + 高亮）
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
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-ui');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9337;
const HTTP_PORT = 8769;

const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));
const RANGE_TXT = (RESUME.education[0] && RESUME.education[0].date_range) || '';
const RANGE_HITS = RANGE_TXT.match(/\d{4}-\d{2}-\d{2}/g) || [];
const RANGE_START = RANGE_HITS[0] || '';
const RANGE_END = RANGE_HITS[1] || '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trunc = (s) => { const t = String(s ?? ''); return t.length > 60 ? t.slice(0, 60) + '…' : t; };

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✅ ${name}`); return true; }
  fail++; failures.push({ name, detail: String(detail) });
  console.log(`  ❌ ${name}   (${trunc(detail)})`);
  return false;
}
function eq(name, actual, expected) {
  const good = String(actual) === String(expected);
  if (good) { pass++; console.log(`  ✅ ${name}  →  ${trunc(actual)}`); }
  else {
    fail++; failures.push({ name, detail: `期望 ${trunc(expected)} / 实际 ${trunc(actual)}` });
    console.log(`  ❌ ${name}\n      期望 ${trunc(expected)}\n      实际 ${trunc(actual)}`);
  }
  return good;
}

const PAGE = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>UI 测试</title>
<style>
body{font:13px/1.7 "Microsoft YaHei",system-ui,sans-serif;margin:0;padding:20px 26px;background:#f6f8fb}
fieldset{background:#fff;border:1px solid #e2e8f0;border-radius:8px;margin:0 0 12px;padding:8px 14px}
.row{display:flex;align-items:center;gap:8px;margin:6px 0}
.row>label{flex:0 0 120px;color:#475569;font-size:12px}
input{font:inherit;padding:3px 7px;border:1px solid #cbd5e1;border-radius:4px;width:260px}
</style></head><body>
<h1 style="font-size:16px">UI 测试页</h1>
<fieldset><legend>目标输入框</legend>
  <div class="row"><label>姓名</label><input id="t-name" /></div>
  <div class="row"><label>电话</label><input id="t-phone" /></div>
  <div class="row"><label>起</label><input id="d-start" /></div>
  <div class="row"><label>止</label><input id="d-end" /></div>
  <div class="row"><label>普通按钮</label><button id="t-btn" type="button">点我</button></div>
  <div class="row"><label>空白区域</label><div id="t-blank" style="width:260px;height:46px;background:#eef2f7;border-radius:6px"></div></div>
</fieldset>
<script>
  window.__btnClicks = 0;
  window.__blankClicks = 0;
  document.getElementById('t-btn').addEventListener('click', function () { window.__btnClicks++; });
  document.getElementById('t-blank').addEventListener('click', function () { window.__blankClicks++; });
</script>
<script>window.__v = (id) => document.getElementById(id).value;</script>
</body></html>`;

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
  console.log('=== 新版 UI 测试 ===\n');
  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await createServer((req, res) => {
    if (req.url.startsWith('/ui')) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGE); }
    else { res.writeHead(404); res.end('nf'); }
  }).listen(HTTP_PORT, '127.0.0.1');

  edgeProc = spawn(EDGE, [
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${DEBUG_PORT}`,
    `--load-extension=${EXT_DIR}`, `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeFirstRunExperience',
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


  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/ui` });
  pageSid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSid);
  await sleep(2000);

  const SR = `document.getElementById('__af_host__').shadowRoot`;
  const ev = (expr) => evalIn(send, pageSid, expr);

  /* -------------------------------------------------- 1. 悬浮球默认出现 */
  console.log('--- 1. 悬浮球 ---');
  const ball0 = await ev(`(() => {
    const host = document.getElementById('__af_host__');
    if (!host) return { host: false };
    const b = host.shadowRoot.querySelector('.af-ball');
    const panel = host.shadowRoot.querySelector('.af-root');
    if (!b) return { host: true, ball: false };
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    return {
      host: true, ball: true,
      right: cs.right, bottom: cs.bottom, display: cs.display,
      w: Math.round(r.width), h: Math.round(r.height),
      text: b.textContent.trim(),
      panelOpen: panel ? panel.classList.contains('is-open') : null,
    };
  })()`);

  ok('页面加载后自动出现悬浮球', ball0.host && ball0.ball, JSON.stringify(ball0));
  eq('悬浮球默认贴在右下角（right 18px）', ball0.right, '18px');
  eq('悬浮球默认贴在右下角（bottom 120px）', ball0.bottom, '120px');
  eq('悬浮球尺寸 40×40', `${ball0.w}×${ball0.h}`, '40×40');
  ok('侧边栏默认是收起的（面板尚未创建）', ball0.panelOpen === null || ball0.panelOpen === false, ball0.panelOpen);

  /* -------------------------------------------------- 2. 拖球（不应展开） */
  console.log('\n--- 2. 拖动悬浮球 ---');
  const dragRes = await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    const r0 = b.getBoundingClientRect();
    const px = r0.left + 20, py = r0.top + 20;
    const mk = (type, x, y) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: x, clientY: y });
    b.dispatchEvent(mk('pointerdown', px, py));
    b.dispatchEvent(mk('pointermove', px - 120, py - 200));
    b.dispatchEvent(mk('pointermove', px - 240, py - 300));
    b.dispatchEvent(mk('pointerup', px - 240, py - 300));
    const r1 = b.getBoundingClientRect();
    return {
      from: [Math.round(r0.left), Math.round(r0.top)],
      to: [Math.round(r1.left), Math.round(r1.top)],
      panelOpen: (() => { const p = ${SR}.querySelector('.af-root'); return !!(p && p.classList.contains('is-open')); })(),
    };
  })()`);
  ok('拖动后球的位置改变了', dragRes.from[0] !== dragRes.to[0] || dragRes.from[1] !== dragRes.to[1], JSON.stringify(dragRes));
  eq('拖动不会误触展开侧边栏', dragRes.panelOpen, false);

  await sleep(300);
  const savedPos = await evalIn(send, swSid, `chrome.storage.local.get(['ballPos'])`);
  ok('拖动后的位置已写入本地存储', savedPos && savedPos.ballPos && Number.isFinite(savedPos.ballPos.x),
    JSON.stringify(savedPos));

  // 拖回右下，方便后续点击
  await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    b.style.left = ''; b.style.top = ''; b.style.right = '18px'; b.style.bottom = '120px';
  })()`);

  /* -------------------------------------------------- 3. 点球展开 */
  console.log('\n--- 3. 点击悬浮球展开侧边栏 ---');
  const opened = await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    const r = b.getBoundingClientRect();
    const mk = (type) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, pointerId: 2, clientX: r.left + 20, clientY: r.top + 20 });
    b.dispatchEvent(mk('pointerdown'));
    b.dispatchEvent(mk('pointerup'));
    return null;
  })()`);
  await sleep(700);
  const afterClick = await ev(`(() => {
    const s = ${SR};
    const panel = s.querySelector('.af-root');
    const ball = s.querySelector('.af-ball');
    return {
      open: panel.classList.contains('is-open'),
      ballHidden: ball.classList.contains('is-hidden') || getComputedStyle(ball).display === 'none',
      items: s.querySelectorAll('.af-item').length,
      navs: s.querySelectorAll('.af-nav-item').length,
    };
  })()`);
  eq('点击悬浮球后侧边栏展开', afterClick.open, true);
  eq('侧边栏展开时悬浮球隐藏', afterClick.ballHidden, true);
  ok('字段列表已渲染（>100 项）', afterClick.items > 100, afterClick.items);
  ok('左侧导航项已渲染', afterClick.navs >= 8, afterClick.navs);

  /* -------------------------------------------------- 4. 只显示字段名 */
  console.log('\n--- 4. 列表只显示字段名，内容隐藏 ---');
  const row = await ev(`(() => {
    const s = ${SR};
    const items = [...s.querySelectorAll('.af-item')];
    const btn = items.find(b => b.querySelector('.af-label').textContent === '姓名');
    const val = btn.querySelector('.af-val');
    const label = btn.querySelector('.af-label');
    const csVal = getComputedStyle(val);
    const csLabel = getComputedStyle(label);
    return {
      labelText: label.textContent,
      valDisplay: csVal.display,
      valText: val.textContent,
      labelVisible: csLabel.display !== 'none' && label.getBoundingClientRect().width > 0,
      rowHeight: Math.round(btn.getBoundingClientRect().height),
      markExists: !!btn.querySelector('.af-mark'),
      markHasValue: btn.querySelector('.af-mark').classList.contains('has-value'),
    };
  })()`);
  eq('行内显示字段名', row.labelText, '姓名');
  eq('字段名可见', row.labelVisible, true);
  eq('行内内容默认不显示（display:none）', row.valDisplay, 'none');
  ok('内容仍在 DOM 中可被读取', row.valText.length > 0, row.valText);
  ok('行高紧凑（<34px）', row.rowHeight < 34, row.rowHeight);
  eq('有值的字段带绿点标记', row.markHasValue, true);

  /* -------------------------------------------------- 4b. 标签换行排版 */
  console.log('\n--- 4b. 标签式换行排版 ---');
  const wrapInfo = await ev(`(() => {
    const s = ${SR};
    const chipsBoxes = s.querySelectorAll('.af-chips');
    const sec = [...s.querySelectorAll('.af-group')].find(x => x.querySelector('.af-gname').textContent === '个人信息');
    const chips = [...sec.querySelectorAll('.af-item')];
    const tops = chips.map(c => Math.round(c.getBoundingClientRect().top));
    const rows = [...new Set(tops)];
    const firstRowCount = tops.filter(t => t === rows[0]).length;
    const h = Math.round(chips[0].getBoundingClientRect().height);
    const lastRowCount = tops.filter(t => t === rows[rows.length - 1]).length;
    return {
      hasChipsBox: chipsBoxes.length > 0,
      chips: chips.length,
      rows: rows.length,
      firstRowCount,
      lastRowCount,
      height: h,
      listWidth: Math.round(s.querySelector('.af-list').getBoundingClientRect().width),
    };
  })()`);

  eq('字段包在 .af-chips 换行容器里', wrapInfo.hasChipsBox, true);
  ok('同一行挤了多个标签（>=2）', wrapInfo.firstRowCount >= 2, JSON.stringify(wrapInfo));
  ok('确实是换行而不是一行一个', wrapInfo.rows < wrapInfo.chips && wrapInfo.rows > 1,
    `${wrapInfo.chips} 个标签占 ${wrapInfo.rows} 行`);
  ok('标签高度紧凑（<=26px）', wrapInfo.height <= 26, `${wrapInfo.height}px`);
  console.log(`      个人信息 ${wrapInfo.chips} 个标签 → ${wrapInfo.rows} 行，首行 ${wrapInfo.firstRowCount} 个，高 ${wrapInfo.height}px`);

  // 与旧版竖排对比：同样宽度下首屏可见数量
  const density = await ev(`(() => {
    const s = ${SR};
    const list = s.querySelector('.af-list');
    const listRect = list.getBoundingClientRect();
    const visible = [...s.querySelectorAll('.af-item')].filter(c => {
      const r = c.getBoundingClientRect();
      return r.top >= listRect.top && r.bottom <= listRect.bottom;
    }).length;
    return { visible, total: s.querySelectorAll('.af-item').length };
  })()`);
  console.log(`      首屏可见 ${density.visible} / ${density.total} 个字段`);
  ok('首屏可见字段数 >= 20（竖排列表大约只有 12~14）', density.visible >= 20, density.visible);

  /* -------------------------------------------------- 5. 悬浮显示内容 */
  console.log('\n--- 5. 鼠标悬浮才显示内容 ---');
  const hover = await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const tip = s.querySelector('.af-tip');
    const cs = tip ? getComputedStyle(tip) : null;
    return {
      hasTip: !!tip,
      shown: tip ? tip.classList.contains('is-show') : false,
      opacity: cs ? cs.opacity : null,
      text: tip ? tip.textContent : '',
      expect: btn.querySelector('.af-val').textContent,
    };
  })()`);
  ok('悬浮时出现内容浮层', hover.shown, JSON.stringify(hover));
  eq('浮层内容 = 该字段的值', hover.text, hover.expect);
  eq('浮层不透明（opacity 1）', hover.opacity, '1');

  const hoverOut = await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    btn.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: null }));
    const tip = s.querySelector('.af-tip');
    return { shown: tip.classList.contains('is-show'), opacity: getComputedStyle(tip).opacity };
  })()`);
  eq('鼠标移开后浮层隐藏', hoverOut.shown, false);

  // 空字段悬浮提示
  const hoverEmpty = await ev(`(() => {
    const s = ${SR};
    s.querySelector('.af-search').value = '';
    s.querySelector('.af-search').dispatchEvent(new Event('input', { bubbles: true }));
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '身份证号');
    if (!btn) return { found: false };
    btn.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    const tip = s.querySelector('.af-tip');
    return { found: true, text: tip.textContent, empty: tip.classList.contains('is-empty') };
  })()`);
  ok('空字段悬浮提示「这项是空的」', hoverEmpty.found && /空/.test(hoverEmpty.text), JSON.stringify(hoverEmpty));

  /* -------------------------------------------------- 6. 左侧导航 */
  console.log('\n--- 6. 左侧模块导航 ---');
  const navInfo = await ev(`(() => {
    const s = ${SR};
    const navs = [...s.querySelectorAll('.af-nav-item')].map(n => n.textContent);
    const groups = [...s.querySelectorAll('.af-gname')].map(n => n.textContent);
    return { navs, groups, match: JSON.stringify(navs) === JSON.stringify(groups) };
  })()`);
  eq('导航项与模块分区一一对应', navInfo.match, true);
  console.log(`      导航：${navInfo.navs.join(' / ')}`);

  const target = navInfo.navs.indexOf('项目经历') >= 0 ? '项目经历' : navInfo.navs[Math.min(3, navInfo.navs.length - 1)];
  await ev(`(() => {
    const s = ${SR};
    const nav = [...s.querySelectorAll('.af-nav-item')].find(n => n.textContent === ${JSON.stringify(target)});
    nav.click();
  })()`);

  // 轮询等平滑滚动停稳（最多 3 秒），顺便记录过程
  let prevTop = -1, stableFor = 0;
  const trace = [];
  for (let i = 0; i < 15; i++) {
    await sleep(200);
    const t = await ev(`${SR}.querySelector('.af-list').scrollTop`);
    trace.push(Math.round(t));
    if (Math.abs(t - prevTop) < 1) {
      stableFor++;
      if (stableFor >= 2) break;
    } else {
      stableFor = 0;
    }
    prevTop = t;
  }
  console.log(`      滚动轨迹: ${trace.join(' → ')}`);

  const afterScroll = await ev(`(() => {
    const s = ${SR};
    const list = s.querySelector('.af-list');
    const sec = list.querySelector('section.af-group[data-group]');
    const all = [...list.querySelectorAll('section.af-group')];
    const target = all.find(x => x.querySelector('.af-gname').textContent === ${JSON.stringify(target)});
    const listTop = list.getBoundingClientRect().top;
    const offset = Math.round(target.getBoundingClientRect().top - listTop);
    const active = s.querySelector('.af-nav-item.is-active');
    return {
      scrollTop: Math.round(list.scrollTop),
      offset,
      activeName: active ? active.textContent : null,
    };
  })()`);
  ok('点击导航后列表发生了滚动', afterScroll.scrollTop > 0, JSON.stringify(afterScroll));
  ok('目标分区已滚动到可视区顶部（偏差 < 40px）', Math.abs(afterScroll.offset) < 40, afterScroll.offset);
  eq('滚动后导航高亮对应模块', afterScroll.activeName, target);

  /* -------------------------------------------------- 7. 搜索时导航同步 */
  console.log('\n--- 7. 搜索与导航联动 ---');
  const beforeSearch = await ev(`${SR}.querySelectorAll('.af-nav-item').length`);
  const afterSearch = await ev(`(() => {
    const s = ${SR};
    const box = s.querySelector('.af-search');
    box.value = '时间';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    return s.querySelectorAll('.af-nav-item').length;
  })()`);
  ok('搜索后导航项跟随筛选减少', afterSearch > 0 && afterSearch < beforeSearch, `${beforeSearch} → ${afterSearch}`);

  await ev(`(() => {
    const s = ${SR};
    const box = s.querySelector('.af-search');
    box.value = '';
    box.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);

  /* -------------------------------------------------- 8. 收起后球回来 */
  console.log('\n--- 8. 收起侧边栏 ---');
  const closed = await ev(`(() => {
    const s = ${SR};
    s.querySelector('.af-close').click();
    const panel = s.querySelector('.af-root');
    const ball = s.querySelector('.af-ball');
    return {
      open: panel.classList.contains('is-open'),
      ballVisible: !ball.classList.contains('is-hidden') && getComputedStyle(ball).display !== 'none',
    };
  })()`);
  eq('点 × 后侧边栏立刻收起', closed.open, false);
  eq('收起后悬浮球重新出现', closed.ballVisible, true);

  /* -------------------------------------------------- 9. 取点仍然可用 */
  console.log('\n--- 9. 新 UI 下取点填写仍正常 ---');
  await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    const r = b.getBoundingClientRect();
    const mk = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 3, clientX: r.left + 20, clientY: r.top + 20 });
    b.dispatchEvent(mk('pointerdown')); b.dispatchEvent(mk('pointerup'));
  })()`);
  await sleep(700);
  await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    btn.click();
    const el = document.getElementById('t-name');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  })()`);
  await sleep(400);
  eq('通过新 UI 取点写入正确', await ev(`window.__v('t-name')`), RESUME.personal.name);

  /* -------------------------------------------------- 10. 拖拽调宽高 */
  console.log('\n--- 10. 拖拽调宽高 ---');

  // 先把面板打开
  await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    if (!b) return;
    const r = b.getBoundingClientRect();
    const mk = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 4, clientX: r.left + 20, clientY: r.top + 20 });
    b.dispatchEvent(mk('pointerdown')); b.dispatchEvent(mk('pointerup'));
  })()`);
  await sleep(700);

  const handles = await ev(`(() => {
    const s = ${SR};
    return {
      r: !!s.querySelector('.af-resize-r'),
      l: !!s.querySelector('.af-resize-l'),
      b: !!s.querySelector('.af-resize-b'),
      br: !!s.querySelector('.af-resize-br'),
      bl: !!s.querySelector('.af-resize-bl'),
    };
  })()`);
  ok('五个拖拽热区都在（右边框/左边框/下边框/右下角/左下角）',
    handles.r && handles.l && handles.b && handles.br && handles.bl, JSON.stringify(handles));

  const sizeBefore = await ev(`(() => {
    const r = ${SR}.querySelector('.af-root').getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  })()`);

  // ① 先拖底部热区往上缩（此时高度已经到了视口上限，只能减不能增）
  const shrunk = await ev(`(() => {
    const s = ${SR};
    const root = s.querySelector('.af-root');
    const grip = s.querySelector('.af-resize-b');
    const r0 = root.getBoundingClientRect();
    const g = grip.getBoundingClientRect();
    const px = g.left + g.width / 2, py = g.top + 3;
    const mk = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 8, clientX: x, clientY: y });
    grip.dispatchEvent(mk('pointerdown', px, py));
    window.dispatchEvent(mk('pointermove', px, py - 160));
    window.dispatchEvent(mk('pointerup', px, py - 160));
    const r1 = root.getBoundingClientRect();
    return { h0: Math.round(r0.height), h1: Math.round(r1.height) };
  })()`);
  ok('拖底部热区往上，高度变小', shrunk.h1 <= shrunk.h0 - 150, JSON.stringify(shrunk));

  // ② 再拖右下角向右下推，宽高同时变大
  const sizeAfter = await ev(`(() => {
    const s = ${SR};
    const root = s.querySelector('.af-root');
    const grip = s.querySelector('.af-resize-br');
    const r0 = root.getBoundingClientRect();
    const g = grip.getBoundingClientRect();
    const px = g.left + 7, py = g.top + 7;
    const mk = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 9, clientX: x, clientY: y });
    grip.dispatchEvent(mk('pointerdown', px, py));
    window.dispatchEvent(mk('pointermove', px + 80, py + 120));
    window.dispatchEvent(mk('pointerup', px + 80, py + 120));
    const r1 = root.getBoundingClientRect();
    return { w0: Math.round(r0.width), h0: Math.round(r0.height), w1: Math.round(r1.width), h1: Math.round(r1.height) };
  })()`);

  ok('拖右下角向右拉了 80px，宽度变大', sizeAfter.w1 >= sizeAfter.w0 + 70, JSON.stringify(sizeAfter));
  ok('拖右下角向下拉了 120px，高度变大', sizeAfter.h1 >= sizeAfter.h0 + 110, JSON.stringify(sizeAfter));
  console.log(`      宽度 ${sizeAfter.w0} → ${sizeAfter.w1}，高度 ${shrunk.h0} → ${shrunk.h1} → ${sizeAfter.h1}`);

  await sleep(300);
  const savedSize = await evalIn(send, swSid, `chrome.storage.local.get(['size'])`);
  ok('尺寸已写入本地存储', savedSize && savedSize.size && savedSize.size.w === sizeAfter.w1,
    JSON.stringify(savedSize));

  // 收起再打开，验证尺寸记住了
  await ev(`${SR}.querySelector('.af-close').click()`);
  await sleep(300);
  await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    const r = b.getBoundingClientRect();
    const mk = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 5, clientX: r.left + 20, clientY: r.top + 20 });
    b.dispatchEvent(mk('pointerdown')); b.dispatchEvent(mk('pointerup'));
  })()`);
  await sleep(800);
  const sizeReopened = await ev(`(() => {
    const r = ${SR}.querySelector('.af-root').getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  })()`);
  eq('重新打开后宽高保持上次设置', `${sizeReopened.w}×${sizeReopened.h}`, `${sizeAfter.w1}×${sizeAfter.h1}`);

  /* ---- 左下角拖拽 ---- */
  const bl = await ev(`(() => {
    const s = ${SR};
    const root = s.querySelector('.af-root');
    const grip = s.querySelector('.af-resize-bl');
    if (!grip) return { exists: false };
    const r0 = root.getBoundingClientRect();
    const g = grip.getBoundingClientRect();
    const px = g.left + 7, py = g.top + 7;
    const mk = (t, x, y) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 21, clientX: x, clientY: y });
    grip.dispatchEvent(mk('pointerdown', px, py));
    window.dispatchEvent(mk('pointermove', px - 70, py + 90));
    window.dispatchEvent(mk('pointerup', px - 70, py + 90));
    const r1 = root.getBoundingClientRect();
    return {
      exists: true,
      w0: Math.round(r0.width), w1: Math.round(r1.width),
      h0: Math.round(r0.height), h1: Math.round(r1.height),
      right0: Math.round(r0.right), right1: Math.round(r1.right),
      left0: Math.round(r0.left), left1: Math.round(r1.left),
      // 视口能容纳的最大高度（高度会被它夹住）
      maxH: Math.round(window.innerHeight - r0.top - 12),
    };
  })()`);
  ok('有左下角拖拽热区', bl.exists, JSON.stringify(bl));
  ok('拖左下角向左 → 宽度变大', bl.w1 >= bl.w0 + 60, JSON.stringify(bl));
  const expectH = Math.min(bl.h0 + 90, bl.maxH);
  ok('拖左下角向下 → 高度变大（到视口上限就停）',
    Math.abs(bl.h1 - expectH) <= 3, `期望约 ${expectH}（上限 ${bl.maxH}），实际 ${bl.h1}`);
  ok('拖左下角时右边缘保持不动（误差 <=2px）', Math.abs(bl.right1 - bl.right0) <= 2, JSON.stringify(bl));
  ok('左边缘跟着向左移动', bl.left1 <= bl.left0 - 60, JSON.stringify(bl));
  console.log(`      左下角拖动: ${bl.w0}×${bl.h0} → ${bl.w1}×${bl.h1}，左 ${bl.left0} → ${bl.left1}，右 ${bl.right0} → ${bl.right1}`);

  await sleep(300);
  const saved2 = await evalIn(send, swSid, `chrome.storage.local.get(['size', 'pos'])`);
  ok('左下角拖完后尺寸和位置都存进 storage',
    saved2 && saved2.size && saved2.pos && saved2.pos.x === bl.left1, JSON.stringify(saved2));

  await ev(`${SR}.querySelector('.af-close').click()`);
  await sleep(300);
  await ev(`(() => {
    const b = ${SR}.querySelector('.af-ball');
    const r = b.getBoundingClientRect();
    const mk = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 22, clientX: r.left + 20, clientY: r.top + 20 });
    b.dispatchEvent(mk('pointerdown')); b.dispatchEvent(mk('pointerup'));
  })()`);
  await sleep(900);
  const reopened2 = await ev(`(() => {
    const r = ${SR}.querySelector('.af-root').getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height), left: Math.round(r.left) };
  })()`);
  eq('重开后左下角调出来的尺寸也记住了', `${reopened2.w}×${reopened2.h}`, `${bl.w1}×${bl.h1}`);
  ok('重开后左侧位置也恢复', Math.abs(reopened2.left - bl.left1) <= 2, `${reopened2.left} vs ${bl.left1}`);

  /* -------------------------------------------------- 11. 右键隐藏悬浮球 */
  console.log('\n--- 11. 右键隐藏悬浮球（按域名）---');

  await ev(`${SR}.querySelector('.af-close').click()`);
  await sleep(400);

  const menu = await ev(`(() => {
    const s = ${SR};
    const b = s.querySelector('.af-ball');
    if (!b) return { ball: false };
    b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window }));
    const m = s.querySelector('.af-ball-menu');
    if (!m) return { ball: true, menu: false };
    return {
      ball: true,
      menu: true,
      title: m.querySelector('.af-ball-menu-title').textContent,
      itemText: m.querySelector('.af-ball-menu-item').textContent,
    };
  })()`);
  ok('右键悬浮球弹出菜单', menu.ball && menu.menu, JSON.stringify(menu));
  eq('菜单显示当前域名', menu.title, '127.0.0.1');
  eq('菜单项文案正确', menu.itemText, '在本站隐藏悬浮球');

  const hidden = await ev(`(() => {
    const s = ${SR};
    s.querySelector('.af-ball-menu-item').click();
    return {
      ballGone: !s.querySelector('.af-ball'),
      menuGone: !s.querySelector('.af-ball-menu'),
    };
  })()`);
  eq('点击后悬浮球从页面移除', hidden.ballGone, true);
  eq('菜单自动关闭', hidden.menuGone, true);

  await sleep(300);
  const savedHosts = await evalIn(send, swSid, `chrome.storage.local.get(['hiddenHosts'])`);
  ok('域名已写入隐藏名单', savedHosts && Array.isArray(savedHosts.hiddenHosts) && savedHosts.hiddenHosts.includes('127.0.0.1'),
    JSON.stringify(savedHosts));

  // 新开一个同域名页面，应该连宿主节点都不创建
  const { targetId: t2 } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/ui?again=1` });
  const sid2 = (await send('Target.attachToTarget', { targetId: t2, flatten: true })).sessionId;
  await send('Runtime.enable', {}, sid2);
  await sleep(2200);
  const second = await evalIn(send, sid2, `({
    host: !!document.getElementById('__af_host__'),
    anyShadow: document.querySelectorAll('*').length > 0,
  })`);
  eq('同域名新页面不再注入悬浮球（连宿主都不建）', second.host, false);

  // 清掉名单后，新页面应恢复
  await evalIn(send, swSid, `chrome.storage.local.set({ hiddenHosts: [] }).then(() => 'ok')`);
  const { targetId: t3 } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/ui?again=2` });
  const sid3 = (await send('Target.attachToTarget', { targetId: t3, flatten: true })).sessionId;
  await send('Runtime.enable', {}, sid3);
  await sleep(2200);
  const third = await evalIn(send, sid3, `(() => {
    const host = document.getElementById('__af_host__');
    return { host: !!host, ball: !!(host && host.shadowRoot && host.shadowRoot.querySelector('.af-ball')) };
  })()`);
  ok('从名单移除后悬浮球恢复', third.host && third.ball, JSON.stringify(third));

  /* -------------------------------------------------- 12. 双击复制不残留选中态 */
  console.log('\n--- 12. 双击复制 ---');
  await evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}/ui') && !t.url.includes('again'));
    if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  })()`);
  await sleep(1000);

  const dblStep1 = await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    if (!btn) return { found: false };
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    return { found: true, armedFirst: s.querySelector('.af-status').classList.contains('is-armed') };
  })()`);
  await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
  })()`);
  await sleep(500);   // 复制是异步的，等它落地再读提示
  const dblStep2 = await ev(`(() => {
    const s = ${SR};
    const toast = s.querySelector('.af-toast');
    return {
      armedSecond: s.querySelector('.af-status').classList.contains('is-armed'),
      toast: toast ? toast.textContent : '',
      armedChips: s.querySelectorAll('.af-item.is-armed').length,
    };
  })()`);
  const dbl = { ...dblStep1, ...dblStep2 };
  ok('能找到「姓名」标签', dbl.found, JSON.stringify(dbl));
  eq('第一下点击：进入选中状态', dbl.armedFirst, true);
  eq('第二下（双击）：选中状态被清除', dbl.armedSecond, false);
  eq('选中高亮也一并清掉', dbl.armedChips, 0);
  ok('双击时提示“已复制”', /复制/.test(dbl.toast), dbl.toast);

  // 双击之后点网页输入框，不应该被误填
  await ev(`(() => {
    const el = document.getElementById('t-name');
    el.value = '';
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  })()`);
  await sleep(400);
  eq('双击后点网页输入框不会被误填', await ev(`window.__v('t-name')`), '');

  /* -------------------------------------------------- 13. 起止时间拆成两个标签 */
  console.log('\n--- 13. 起止时间拆成两个标签 ---');
  const rangeChips = await ev(`(() => {
    const s = ${SR};
    const labels = [...s.querySelectorAll('.af-label')].map(n => n.textContent);
    const start = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '起止时间（开始）');
    const end = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '起止时间（结束）');
    return {
      hasStart: !!start,
      hasEnd: !!end,
      noCombined: !labels.includes('起止时间'),
      startVal: start ? start.querySelector('.af-val').textContent : '',
      endVal: end ? end.querySelector('.af-val').textContent : '',
      startPart: start ? (start.dataset.part || '') : '',
      endPart: end ? (end.dataset.part || '') : '',
    };
  })()`);
  eq('拆出了「起止时间（开始）」', rangeChips.hasStart, true);
  eq('拆出了「起止时间（结束）」', rangeChips.hasEnd, true);
  eq('不再有合并的「起止时间」标签', rangeChips.noCombined, true);
  eq('开始标签的值是单个日期', rangeChips.startVal, RANGE_START);
  eq('结束标签的值是单个日期', rangeChips.endVal, RANGE_END);
  eq('两个标签带 part 标记', `${rangeChips.startPart}/${rangeChips.endPart}`, 'start/end');

  // 点「开始」→ 点第一个输入框，只应该填开始日期
  await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '起止时间（开始）');
    btn.click();
    const el = document.getElementById('d-start');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  })()`);
  await sleep(500);
  eq('点「开始」+ 点输入框 → 只填开始日期', await ev(`window.__v('d-start')`), RANGE_START);
  eq('结束框没有被污染', await ev(`window.__v('d-end')`), '');

  // 点「结束」→ 点第二个输入框
  await ev(`(() => {
    const s = ${SR};
    const btn = [...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '起止时间（结束）');
    btn.click();
    const el = document.getElementById('d-end');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  })()`);
  await sleep(500);
  eq('点「结束」+ 点输入框 → 只填结束日期', await ev(`window.__v('d-end')`), RANGE_END);

  /* -------------------------------------------------- 14. 取点模式不吞页面点击 */
  console.log('\n--- 14. 取点模式下不拦截页面点击 ---');

  const armName = () => ev(`(() => {
    const s = ${SR};
    const sec = [...s.querySelectorAll('.af-group')].find(x => x.querySelector('.af-gname').textContent === '个人信息');
    const btn = [...sec.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    if (!btn) return { ok: false };
    btn.click();
    return { ok: s.querySelector('.af-status').classList.contains('is-armed') };
  })()`);

  const a14 = await armName();
  ok('先进入取点模式', a14.ok, JSON.stringify(a14));

  const btnRes = await ev(`(() => {
    const before = window.__btnClicks;
    const el = document.getElementById('t-btn');
    const notPrevented = el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return { before, after: window.__btnClicks, notPrevented };
  })()`);
  ok('取点模式下点按钮，按钮自身逻辑正常执行', btnRes.after === btnRes.before + 1, JSON.stringify(btnRes));
  eq('按钮点击没有被 preventDefault', btnRes.notPrevented, true);

  eq('点完按钮仍保持取点模式（方案 1a）',
    await ev(`${SR}.querySelector('.af-status').classList.contains('is-armed')`), true);

  const hint = await ev(`(() => { const t = ${SR}.querySelector('.af-toast'); return t ? t.textContent : ''; })()`);
  ok('给出"这里不是输入框"提示', /不是输入框/.test(hint), hint);
  ok('提示里告诉用户按 Esc 取消', /Esc/.test(hint), hint);

  const blankRes = await ev(`(() => {
    const before = window.__blankClicks;
    const el = document.getElementById('t-blank');
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return { before, after: window.__blankClicks };
  })()`);
  ok('点空白区域，页面也能收到点击', blankRes.after === blankRes.before + 1, JSON.stringify(blankRes));

  const inputRes = await ev(`(() => {
    const el = document.getElementById('t-name');
    el.value = '';
    const notPrevented = el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    return { notPrevented };
  })()`);
  await sleep(400);
  eq('点到真输入框时才拦截', inputRes.notPrevented, false);
  eq('并且真的填进去了', await ev(`window.__v('t-name')`), RESUME.personal.name);

  /* -------------------------------------------------- 15. 三种退出方式 */
  console.log('\n--- 15. 退出取点模式的几种方式 ---');

  await armName();
  const cancelBtn = await ev(`(() => {
    const s = ${SR};
    const btn = s.querySelector('.af-status-cancel');
    const visible = !!btn && getComputedStyle(btn).display !== 'none';
    if (btn) btn.click();
    return { visible, armed: s.querySelector('.af-status').classList.contains('is-armed') };
  })()`);
  eq('取点时状态条出现 × 按钮', cancelBtn.visible, true);
  eq('点 × 能取消选中', cancelBtn.armed, false);

  await armName();
  eq('同一标签再点一次 = 取消', await ev(`(() => {
    const s = ${SR};
    const sec = [...s.querySelectorAll('.af-group')].find(x => x.querySelector('.af-gname').textContent === '个人信息');
    const btn = [...sec.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '姓名');
    btn.click();
    return s.querySelector('.af-status').classList.contains('is-armed');
  })()`), false);

  await armName();
  eq('Esc 仍然能取消（保留原有功能）', await ev(`(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return ${SR}.querySelector('.af-status').classList.contains('is-armed');
  })()`), false);

  /* -------------------------------------------------- 16. 闲置自动退出 */
  console.log('\n--- 16. 闲置自动退出 ---');
  await evalIn(send, swSid, `chrome.storage.local.set({ idleMs: 1000 }).then(() => 'ok')`);
  await ev(`${SR}.querySelector('.af-close').click()`);
  await sleep(300);
  // 用后台消息重新打开（前面的隐藏名单测试把悬浮球移除了）
  await evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}') && !t.url.includes('again'));
    if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  })()`);
  await sleep(900);
  await armName();
  ok('（idleMs 已改成 1 秒）进入取点模式',
    await ev(`${SR}.querySelector('.af-status').classList.contains('is-armed')`), true);
  await sleep(2400);
  eq('闲置超时后自动取消', await ev(`${SR}.querySelector('.af-status').classList.contains('is-armed')`), false);
  await evalIn(send, swSid, `chrome.storage.local.remove(['idleMs']).then(() => 'ok')`);

  /* -------------------------------------------------- 17. 侧边栏显示自定义字段 */
  console.log('\n--- 17. 自定义字段在侧边栏里也能看到 ---');

  const CF_KEY = 'c_uitest';
  await evalIn(send, swSid, `(async () => {
    const r = await chrome.storage.local.get(['resume']);
    const resume = r.resume || {};
    const list = Array.isArray(resume.internships) ? resume.internships.slice() : [];
    if (!list.length) list.push({});
    list[0] = Object.assign({}, list[0], { ${JSON.stringify(CF_KEY)}: '' });
    resume.internships = list;
    await chrome.storage.local.set({
      resume,
      customFields: { internships: [{ key: '${CF_KEY}', name: '完整写法', comment: '英文全称', inputType: 'text' }] },
    });
    return 'ok';
  })()`);

  // 关掉再打开：让内容脚本重新读 schema + customFields
  await ev(`${SR}.querySelector('.af-close').click()`);
  await sleep(300);
  await evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}') && !t.url.includes('again'));
    if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  })()`);
  await sleep(1000);

  eq('侧边栏出现了自定义字段', await ev(`(() => {
    const s = ${SR};
    return !!([...s.querySelectorAll('.af-item')].find(b => b.querySelector('.af-label').textContent === '完整写法'));
  })()`), true);

  // 「有值」模式下：内置空字段被隐藏，但自定义字段仍然显示
  await evalIn(send, swSid, `chrome.storage.local.set({ showEmpty: false }).then(() => 'ok')`);
  await ev(`${SR}.querySelector('.af-close').click()`);
  await sleep(300);
  await evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}') && !t.url.includes('again'));
    if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  })()`);
  await sleep(1000);

  const filtered = await ev(`(() => {
    const s = ${SR};
    const labels = [...s.querySelectorAll('.af-label')].map(n => n.textContent);
    return {
      custom: labels.indexOf('完整写法') >= 0,
      builtinEmpty: labels.indexOf('身份证号') >= 0,   // 测试数据里是空的
      modeBtn: (s.querySelector('.af-empty') || {}).textContent || '',
    };
  })()`);
  eq('「有值」模式已生效', filtered.modeBtn, '有值');
  eq('内置的空字段被过滤掉', filtered.builtinEmpty, false);
  eq('自定义字段不受过滤，依然显示', filtered.custom, true);

  await evalIn(send, swSid, `chrome.storage.local.remove(['customFields']).then(() => 'ok')`);
  await evalIn(send, swSid, `chrome.storage.local.set({ showEmpty: true }).then(() => 'ok')`);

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
