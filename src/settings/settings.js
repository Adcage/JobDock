// @ts-check
/* 设置页：数据概况 / JSON 编辑 / 导入导出 / 隐藏站点 / 字段对照表 */

import { h, clear, toast } from '../shared/lib/dom.js';
import { TABS, renderPageHeader } from '../shared/lib/page.js';
import { ASSETS, fetchAsset, get, set, remove } from '../shared/lib/store.js';

const el = {
  head: document.getElementById('head'),
  overview: document.getElementById('overview'),
  editor: /** @type {HTMLTextAreaElement} */ (document.getElementById('editor')),
  msg: document.getElementById('msg'),
  save: document.getElementById('save'),
  reload: document.getElementById('reload'),
  exportBtn: document.getElementById('export'),
  importBtn: document.getElementById('import'),
  fileInput: /** @type {HTMLInputElement} */ (document.getElementById('fileInput')),
  reset: document.getElementById('reset'),
  schemaTable: document.getElementById('schemaTable'),
  hostList: document.getElementById('hostList'),
  hostMsg: document.getElementById('hostMsg'),
  restoreAll: document.getElementById('restoreAll'),
};

/** @type {any} */
let bundled = null;
/** @type {any} */
let schema = null;

function setMsg(text, kind = '') {
  el.msg.textContent = text || '';
  el.msg.className = 'st-msg' + (kind ? ' ' + kind : '');
}

function setHostMsg(text, kind = '') {
  el.hostMsg.textContent = text || '';
  el.hostMsg.className = 'st-msg' + (kind ? ' ' + kind : '');
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ---------------------------------------------------------------- 数据 */

async function loadBundled() {
  if (!bundled) bundled = await fetchAsset(ASSETS.RESUME_TEMPLATE);
  return bundled;
}

async function loadSchemaFile() {
  if (!schema) schema = await fetchAsset(ASSETS.SCHEMA);
  return schema;
}

async function currentResume() {
  const local = await get(['resume']);
  if (local.resume) return { resume: local.resume, from: 'storage' };
  return { resume: await loadBundled(), from: 'bundled' };
}

async function currentCustomFields() {
  const local = await get(['customFields']);
  return local.customFields && typeof local.customFields === 'object' ? local.customFields : {};
}

/* ---------------------------------------------------------------- 渲染 */

async function render() {
  const { resume, from } = await currentResume();
  el.editor.value = JSON.stringify(resume, null, 2);

  const sch = await loadSchemaFile();
  let html = '<table class="st-table"><tr><th>模块</th><th>类型</th><th>记录数</th><th>有值字段</th></tr>';
  let grandFilled = 0;
  let grandTotal = 0;

  for (const g of sch.groups) {
    const raw = resume[g.key];
    const isColl = g.type === 'collection';
    const recs = isColl ? (Array.isArray(raw) ? raw : []) : raw ? [raw] : [];
    const usable = g.fields.filter((/** @type {any} */ f) => !f.virtual);
    let filled = 0;
    for (const r of recs) {
      for (const f of usable) {
        const v = r[f.key];
        if (v !== null && v !== undefined && String(v).trim() !== '') filled += 1;
      }
    }
    grandFilled += filled;
    grandTotal += usable.length * recs.length;
    html +=
      '<tr><td>' + esc(g.name) + '</td>' +
      '<td>' + (isColl ? '多条' : '单条') + '</td>' +
      '<td class="num">' + recs.length + '</td>' +
      '<td class="num">' + filled + ' / ' + usable.length * recs.length + '</td></tr>';
  }
  html += '</table>';
  el.schemaTable.innerHTML = html +
    '<div class="st-hint st-hint--mt">合计有值字段：' + grandFilled + ' / ' + grandTotal + '</div>';

  el.overview.innerHTML =
    '<div><b>数据来源：</b>' +
    (from === 'storage' ? '本地已保存（chrome.storage.local）' : '空模板（还没录入过简历）') +
    '</div>' +
    '<div><b>简历名称：</b>' + esc(resume.resumeName || '(未命名)') + '</div>' +
    '<div><b>顶层模块数：</b>' + Object.keys(resume).length + '</div>' +
    '<div><b>JSON 字节数：</b>' + new Blob([JSON.stringify(resume)]).size + '</div>';
}

/* ---------------------------------------------------------------- 编辑 */

el.save.addEventListener('click', async () => {
  let data;
  try {
    data = JSON.parse(el.editor.value);
  } catch (e) {
    setMsg('JSON 格式有误：' + (e && e.message ? e.message : e), 'err');
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    setMsg('顶层必须是对象 {}', 'err');
    return;
  }
  await set({ resume: data });
  setMsg('已保存，侧边栏重新打开即生效', 'ok');
  render();
});

el.reload.addEventListener('click', () => {
  setMsg('');
  render();
});

el.reset.addEventListener('click', async () => {
  if (!window.confirm('确定清空当前的简历数据，回到空模板？（建议先导出备份）')) return;
  await remove(['resume']);
  setMsg('已清空，回到空模板', 'ok');
  render();
});

/* ---------------------------------------------------------------- 导入 / 导出 */

el.exportBtn.addEventListener('click', async () => {
  const { resume } = await currentResume();
  const customFields = await currentCustomFields();

  // 同时备份简历数据 + 自定义字段定义（否则自定义字段会变成"孤儿数据"）
  const payload = {
    format: 'jobdock-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    resume,
    customFields,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: 'resume-' + new Date().toISOString().slice(0, 10) + '.json' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
  setMsg('已导出（建议存到项目目录之外）', 'ok');
});

el.importBtn.addEventListener('click', () => el.fileInput.click());

el.fileInput.addEventListener('change', async () => {
  const file = el.fileInput.files && el.fileInput.files[0];
  if (!file) return;

  let data;
  try {
    data = JSON.parse(await file.text());
  } catch (e) {
    setMsg('文件不是合法 JSON：' + (e && e.message ? e.message : e), 'err');
    el.fileInput.value = '';
    return;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    setMsg('顶层必须是对象 {}', 'err');
    el.fileInput.value = '';
    return;
  }

  // 新格式：{ format, resume, customFields }；旧格式：直接是简历对象（裸简历）
  const isBackup = data.format === 'jobdock-backup' && data.resume && typeof data.resume === 'object';
  const resume = isBackup ? data.resume : data;
  const customFields = isBackup && data.customFields && typeof data.customFields === 'object'
    ? data.customFields
    : null;

  await set(customFields ? { resume, customFields } : { resume });
  el.editor.value = JSON.stringify(resume, null, 2);
  setMsg(
    '已导入 ' + file.name + (customFields ? '（含自定义字段定义）' : '') + '，侧边栏重新打开即生效',
    'ok'
  );
  render();
  el.fileInput.value = '';
});

/* ---------------------------------------------------------------- 隐藏站点 */

async function getHiddenHosts() {
  const r = await get(['hiddenHosts']);
  return Array.isArray(r.hiddenHosts) ? r.hiddenHosts : [];
}

/** @param {string[]} list */
async function saveHiddenHosts(list) {
  await set({ hiddenHosts: list });
}

async function renderHosts() {
  const hosts = await getHiddenHosts();
  clear(el.hostList);

  if (!hosts.length) {
    el.hostList.textContent = '没有隐藏任何网站，悬浮球在所有站点都会显示。';
    /** @type {HTMLButtonElement} */ (el.restoreAll).disabled = true;
    return;
  }

  /** @type {HTMLButtonElement} */ (el.restoreAll).disabled = false;

  const wrap = h('div', { class: 'host-list' });
  for (const name of hosts) {
    wrap.appendChild(
      h(
        'div',
        { class: 'host-row' },
        h('span', { class: 'host-name', text: name }),
        h('button', {
          type: 'button',
          class: 'ui-btn ui-btn--sm',
          text: '恢复显示',
          onclick: async () => {
            const next = (await getHiddenHosts()).filter((x) => x !== name);
            await saveHiddenHosts(next);
            setHostMsg('已恢复：' + name, 'ok');
            renderHosts();
          },
        })
      )
    );
  }
  el.hostList.appendChild(wrap);
}

el.restoreAll.addEventListener('click', async () => {
  await saveHiddenHosts([]);
  setHostMsg('已全部恢复', 'ok');
  renderHosts();
});

/* ---------------------------------------------------------------- 启动 */

el.head.appendChild(renderPageHeader({ tabs: [TABS.editor, TABS.settings], active: 'settings' }));

render().catch((e) => setMsg('读取失败：' + (e && e.message ? e.message : e), 'err'));
renderHosts().catch((e) => setHostMsg('读取失败：' + (e && e.message ? e.message : e), 'err'));
