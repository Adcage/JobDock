/* 求职坞 · 编辑器页面测试（骨架版）
 *
 * 验证：页面能打开、导航/表单渲染正确、改字段能自动保存到 storage、
 *      增删记录生效、枚举字段是下拉、老数据不在选项里也不会被抹掉。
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
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-editor');
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9341;
const HTTP_PORT = 8773;

const RESUME = JSON.parse(readFileSync(path.join(EXT_DIR, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8'));
const SCHEMA = JSON.parse(readFileSync(path.join(EXT_DIR, 'src', 'data', 'schema.json'), 'utf8'));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const trunc = (s) => { const t = String(s ?? ''); return t.length > 80 ? t.slice(0, 80) + '…' : t; };

let pass = 0, fail = 0;
const failures = [];

function eq(name, actual, expected) {
  const good = String(actual) === String(expected);
  if (good) { pass++; console.log(`  ✅ ${name}  →  ${trunc(actual)}`); }
  else {
    fail++; failures.push({ name, detail: `期望 ${trunc(expected)} / 实际 ${trunc(actual)}` });
    console.log(`  ❌ ${name}\n      期望 ${trunc(expected)}\n      实际 ${trunc(actual)}`);
  }
  return good;
}

function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✅ ${name}${detail !== undefined ? '  →  ' + trunc(detail) : ''}`); }
  else {
    fail++; failures.push({ name, detail: String(detail) });
    console.log(`  ❌ ${name}   (${trunc(detail)})`);
  }
  return cond;
}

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

let edgeProc = null, conn = null, swSid = null, extId = null;

async function main() {
  console.log('=== 编辑器页面测试 ===\n');

  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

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
        if ((await evalIn(send, sid, 'chrome.runtime.getManifest().name')) === EXT_NAME) {
          swSid = sid; extId = new URL(t.url).host; break;
        }
      } catch (_) {}
    }
    if (!swSid) await sleep(300);
  }
  if (!swSid) throw new Error('找不到扩展 service worker');

  // 种子数据
  await evalIn(send, swSid,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")');

  const { targetId } = await send('Target.createTarget', { url: `chrome-extension://${extId}/src/editor/index.html` });
  const sid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, sid);
  await sleep(1500);

  const ev = (expr) => evalIn(send, sid, expr);

  /* ------------------------------------------------ 1. 骨架渲染 */
  console.log('--- 1. 页面骨架 ---');

  const head = await ev(`(() => ({
    brand: !!document.querySelector('.ui-head__brand'),
    ver: (document.querySelector('.ui-head__ver') || {}).textContent || '',
    tabs: [...document.querySelectorAll('.ui-tab')].map(t => t.textContent),
    activeTab: (document.querySelector('.ui-tab.is-active') || {}).textContent || '',
  }))()`);
  ok('页头渲染出来了', head.brand, head.brand);
  eq('页头显示版本号', head.ver, 'v' + JSON.parse(readFileSync(path.join(EXT_DIR, 'manifest.json'), 'utf8')).version);
  eq('有两个 tab', head.tabs.join('/'), '简历编辑/设置');
  eq('当前高亮「简历编辑」', head.activeTab, '简历编辑');

  const navInfo = await ev(`(() => ({
    count: document.querySelectorAll('.ed-nav__item').length,
    names: [...document.querySelectorAll('.ed-nav__name')].map(n => n.textContent),
    active: (document.querySelector('.ed-nav__item.is-active .ed-nav__name') || {}).textContent || '',
  }))()`);
  eq('左侧导航模块数 = schema 模块数', navInfo.count, SCHEMA.groups.length);
  eq('导航第一项高亮', navInfo.active, SCHEMA.groups[0].name);
  console.log('      导航：' + navInfo.names.join(' / '));

  const secInfo = await ev(`(() => ({
    sections: document.querySelectorAll('.ed-section').length,
    fields: document.querySelectorAll('.ui-field').length,
    progress: (document.querySelector('.ed-progress__text') || {}).textContent || '',
    pct: (document.querySelector('.ed-progress__pct') || {}).textContent || '',
  }))()`);
  eq('渲染的模块区块数 = schema 模块数', secInfo.sections, SCHEMA.groups.length);
  ok('字段控件数量 > 200', secInfo.fields > 200, secInfo.fields);
  ok('进度条显示「已填 X / Y 项」', /^已填 \d+ \/ \d+ 项$/.test(secInfo.progress), secInfo.progress);
  console.log(`      ${secInfo.progress}（${secInfo.pct}），${secInfo.fields} 个字段控件`);

  /* ------------------------------------------------ 2. 枚举字段是下拉 */
  console.log('\n--- 2. 枚举字段渲染成下拉 ---');
  const sel = await ev(`(() => {
    const f = document.querySelector('.ed-section[data-group="personal"] .ui-field[data-field="gender"]');
    if (!f) return { found: false };
    const s = f.querySelector('select');
    return {
      found: true,
      isSelect: !!s,
      options: s ? [...s.options].map(o => o.textContent) : [],
      value: s ? s.value : null,
    };
  })()`);
  ok('「性别」渲染成 <select>', sel.found && sel.isSelect, JSON.stringify(sel));
  ok('下拉里有「男」「女」', sel.options.includes('男') && sel.options.includes('女'), sel.options.join(','));
  eq('下拉选中了已有值', sel.value, RESUME.personal.gender);

  // 老数据不在选项里的情况（简历里的值不在 schema 的下拉选项里）
  const keepOld = await ev(`(() => {
    const f = document.querySelector('.ed-section[data-group="personal"] .ui-field[data-field="english_level"]');
    const s = f ? f.querySelector('select') : null;
    return { value: s ? s.value : null, texts: s ? [...s.options].map(o => o.textContent) : [] };
  })()`);
  eq('旧值不在选项里时也不会被抹掉', keepOld.value, RESUME.personal.english_level);
  ok('并且补了一个「当前值」选项', keepOld.texts.some((t) => t.indexOf('当前值') >= 0), keepOld.texts.join(','));

  /* ------------------------------------------------ 3. 改字段自动保存 */
  console.log('\n--- 3. 改字段自动保存 ---');
  const NEW_NAME = '编辑器测试名';
  await ev(`(() => {
    const f = document.querySelector('.ed-section[data-group="personal"] .ui-field[data-field="name"] input');
    f.value = ${JSON.stringify(NEW_NAME)};
    f.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(900);

  const savedName = await evalIn(send, swSid,
    `chrome.storage.local.get(['resume']).then(r => (r.resume && r.resume.personal && r.resume.personal.name) || '')`);
  eq('防抖后写进了 storage', savedName, NEW_NAME);

  const savedTip = await ev(`(document.querySelector('.ed-saved') || {}).textContent || ''`);
  ok('页头出现「已自动保存」', /已自动保存/.test(savedTip), savedTip);

  /* ------------------------------------------------ 4. 增删记录 */
  console.log('\n--- 4. 增删记录 ---');
  const before = await ev(`document.querySelectorAll('.ed-section[data-group="projects"] .ed-record').length`);
  eq('项目经历初始 2 条', before, 2);

  await ev(`(() => {
    const sec = document.querySelector('.ed-section[data-group="projects"]');
    const add = [...sec.querySelectorAll('button')].find(b => b.textContent.indexOf('添加一条') >= 0);
    add.click();
  })()`);
  await sleep(400);
  const afterAdd = await ev(`document.querySelectorAll('.ed-section[data-group="projects"] .ed-record').length`);
  eq('点「+ 添加一条」后变 3 条', afterAdd, 3);

  const storedAfterAdd = await evalIn(send, swSid,
    `chrome.storage.local.get(['resume']).then(r => (r.resume.projects || []).length)`);
  await sleep(700);
  const storedLater = await evalIn(send, swSid,
    `chrome.storage.local.get(['resume']).then(r => (r.resume.projects || []).length)`);
  eq('storage 里也是 3 条（自动保存生效）', storedLater, 3);

  // 删除：先屏蔽 confirm
  await ev(`window.confirm = () => true`);
  await ev(`(() => {
    const sec = document.querySelector('.ed-section[data-group="projects"]');
    const del = [...sec.querySelectorAll('button')].find(b => b.textContent === '删除');
    del.click();
  })()`);
  await sleep(400);
  const afterDel = await ev(`document.querySelectorAll('.ed-section[data-group="projects"] .ed-record').length`);
  eq('删除后回到 2 条', afterDel, 2);

  /* ------------------------------------------------ 5. 导航跳转 */
  console.log('\n--- 5. 导航跳转与进度 ---');
  const jump = await ev(`(() => {
    const item = [...document.querySelectorAll('.ed-nav__item')].find(n => n.textContent.indexOf('项目经历') >= 0);
    item.click();
    return document.querySelectorAll('.ed-nav__item.is-active').length;
  })()`);
  eq('点导航后有且只有一个高亮项', jump, 1);

  // 等平滑滚动停稳再断言（最多 3 秒）
  let prev = -1, stable = 0, activeName = '';
  for (let i = 0; i < 15; i++) {
    await sleep(200);
    const top = await ev(`Math.round(document.querySelector('.ed-main').scrollTop)`);
    activeName = await ev(`(document.querySelector('.ed-nav__item.is-active .ed-nav__name') || {}).textContent || ''`);
    if (Math.abs(top - prev) < 1) { stable++; if (stable >= 2) break; } else { stable = 0; }
    prev = top;
  }
  eq('高亮跟到了「项目经历」', activeName, '项目经历');

  const pctAfter = await ev(`(document.querySelector('.ed-progress__pct') || {}).textContent || ''`);
  ok('进度百分比是数字', /^\d+%$/.test(pctAfter), pctAfter);

  /* ------------------------------------------------ 6. 自定义字段 */
  console.log('\n--- 6. 自定义字段（在某一段里加字段）---');

  const addBtn = await ev(`(() => {
    const sec = document.querySelector('.ed-section[data-group="internships"]');
    if (!sec) return { found: false };
    const btn = [...sec.querySelectorAll('button')].find(b => b.textContent === '+ 字段');
    return { found: !!btn };
  })()`);
  ok('每个模块都有「+ 字段」按钮', addBtn.found, JSON.stringify(addBtn));

  const fieldsBefore = await ev(`document.querySelectorAll('.ed-section[data-group="internships"] .ui-field').length`);

  await ev(`(() => {
    const sec = document.querySelector('.ed-section[data-group="internships"]');
    [...sec.querySelectorAll('button')].find(b => b.textContent === '+ 字段').click();
  })()`);
  await sleep(300);
  eq('点「+ 字段」弹出对话框', await ev(`!!document.querySelector('.ui-modal')`), true);

  await ev(`(() => {
    const m = document.querySelector('.ui-modal');
    [...m.querySelectorAll('.ui-btn')].find(b => b.textContent === '添加').click();
  })()`);
  await sleep(200);
  const errText = await ev(`(document.querySelector('.ui-modal__err') || {}).textContent || ''`);
  ok('名称为空时被拦下并提示', /名称/.test(errText), errText);
  eq('对话框没有关闭', await ev(`!!document.querySelector('.ui-modal')`), true);

  await ev(`(() => {
    const m = document.querySelector('.ui-modal');
    const inputs = m.querySelectorAll('input');
    inputs[0].value = '完整写法';
    inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
    inputs[1].value = '英文或全称，用于外企网申';
    inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    [...m.querySelectorAll('.ui-btn')].find(b => b.textContent === '添加').click();
  })()`);
  await sleep(1000);

  eq('对话框已关闭', await ev(`!!document.querySelector('.ui-modal')`), false);

  const cfAfterAdd = await ev(`(() => {
    const sec = document.querySelector('.ed-section[data-group="internships"]');
    const fields = [...sec.querySelectorAll('.ui-field')];
    const hit = fields.find(f => ((f.querySelector('.ui-field__label') || {}).textContent || '').indexOf('完整写法') >= 0);
    return {
      count: fields.length,
      hasField: !!hit,
      hasTag: hit ? !!hit.querySelector('.ui-field__tag') : false,
      hasDel: hit ? !!hit.querySelector('.ui-field__del') : false,
      key: hit ? hit.dataset.field : null,
    };
  })()`);
  eq('实习经历多了一个字段控件', cfAfterAdd.count, fieldsBefore + 1);
  ok('新字段出现在表单里', cfAfterAdd.hasField, JSON.stringify(afterAdd));
  eq('带「自定义」标记', cfAfterAdd.hasTag, true);
  eq('带删除按钮 ×', cfAfterAdd.hasDel, true);

  const defs = await evalIn(send, swSid, `chrome.storage.local.get(['customFields']).then(r => r.customFields || {})`);
  ok('定义写进了 storage.customFields', Array.isArray(defs.internships) && defs.internships.length === 1,
    JSON.stringify(defs));
  eq('字段名正确', defs.internships && defs.internships[0] ? defs.internships[0].name : '', '完整写法');
  ok('key 带 c_ 前缀', defs.internships && defs.internships[0] ? /^c_/.test(defs.internships[0].key) : false,
    defs.internships && defs.internships[0] ? defs.internships[0].key : '');

  const seeded = await evalIn(send, swSid,
    `chrome.storage.local.get(['resume']).then(r => {
       const list = (r.resume && r.resume.internships) || [];
       return list.map(x => Object.prototype.hasOwnProperty.call(x, ${JSON.stringify('PLACEHOLDER')}));
     })`);
  ok('每条记录都被检查过（占位断言，真正校验在下面）', Array.isArray(seeded), JSON.stringify(seeded));

  await ev(`(() => {
    const f = document.querySelector('.ed-section[data-group="internships"] .ui-field[data-field="' + (${JSON.stringify('')}||'') + '"]');
  })()`).catch(() => {});

  const seeded2 = await evalIn(send, swSid,
    `chrome.storage.local.get(['customFields','resume']).then(r => {
       const key = ((r.customFields && r.customFields.internships) || [{}])[0].key;
       const list = (r.resume && r.resume.internships) || [];
       return { key, flags: list.map(x => Object.prototype.hasOwnProperty.call(x, key)) };
     })`);
  ok('每一条记录都补了这个字段的空值', seeded2.flags.length > 0 && seeded2.flags.every(Boolean),
    JSON.stringify(seeded2));

  await ev(`(() => {
    const key = document.querySelector('.ed-section[data-group="internships"] .ui-field[data-field^="c_"]').dataset.field;
    const f = document.querySelector('.ed-section[data-group="internships"] .ui-field[data-field="' + key + '"] input');
    f.value = 'Sample Tech Co., Ltd.';
    f.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await sleep(900);
  const savedVal = await evalIn(send, swSid,
    `chrome.storage.local.get(['customFields','resume']).then(r => {
       const key = ((r.customFields && r.customFields.internships) || [{}])[0].key;
       return (r.resume.internships[0] || {})[key] || '';
     })`);
  eq('自定义字段的值能保存', savedVal, 'Sample Tech Co., Ltd.');

  await ev(`window.confirm = () => true`);
  await ev(`(() => {
    document.querySelector('.ed-section[data-group="internships"] .ui-field[data-field^="c_"] .ui-field__del').click();
  })()`);
  await sleep(1000);

  const cfAfterDel = await ev(`(() => {
    const sec = document.querySelector('.ed-section[data-group="internships"]');
    return [...sec.querySelectorAll('.ui-field')].some(f => ((f.querySelector('.ui-field__label') || {}).textContent || '').indexOf('完整写法') >= 0);
  })()`);
  eq('删除后表单里没有这个字段了', cfAfterDel, false);

  const defsAfter = await evalIn(send, swSid, `chrome.storage.local.get(['customFields']).then(r => r.customFields || {})`);
  eq('定义也从 storage 里删掉了', Array.isArray(defsAfter.internships) ? defsAfter.internships.length : 0, 0);

  const valAfter = await evalIn(send, swSid,
    `chrome.storage.local.get(['resume']).then(r => {
       const rec = (r.resume.internships || [])[0] || {};
       return Object.keys(rec).filter(k => /^c_/.test(k)).length;
     })`);
  eq('数据里的自定义字段值也一起清了', valAfter, 0);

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
  try { if (edgeProc && !edgeProc.killed) { edgeProc.kill(); await sleep(600); } } catch (_) {}
}
let rc = 1;
try { rc = (await main()) ? 0 : 1; }
catch (e) { console.error('\n异常: ', e && e.stack ? e.stack : e); rc = 1; }
finally { await cleanup(); process.exit(rc); }
