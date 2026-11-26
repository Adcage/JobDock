// @ts-check
/* 简历编辑页：可视化表单（骨架版）
 *
 * 结构：
 *   页头（tab） → 进度条 → [左侧模块导航 | 右侧表单] → 底部操作
 *
 * 数据流：
 *   表单控件 oninput → 改 state.resume → 防抖 500ms 写 storage → 刷新进度/导航统计
 */

import { h, clear, debounce, toast, clock } from '../shared/lib/dom.js';
import { TABS, renderPageHeader } from '../shared/lib/page.js';
import { loadSchema, editableFields, invalidateSchema } from '../shared/lib/schema.js';
import * as R from '../shared/lib/resume.js';
import { saveResume } from '../shared/lib/store.js';
import {
  addCustomField,
  removeCustomField,
  purgeFieldValues,
  seedFieldValues,
} from '../shared/lib/custom-fields.js';
import { renderNav, setNavActive } from '../shared/ui/nav.js';
import { makeRecordCard } from '../shared/ui/record-card.js';
import { openModal } from '../shared/ui/modal.js';

const state = {
  /** @type {import('../shared/lib/schema.js').Schema|null} */
  schema: null,
  /** @type {any} */
  resume: null,
  /** @type {string|null} */
  activeKey: null,
  /** 折叠状态：'groupKey#index' */
  collapsed: new Set(),
};

/** 程序化滚动（点导航/上下步）期间，滚动监听不要抢高亮 */
let spyLockUntil = 0;

/** @type {Record<string, HTMLElement>} */
const el = {};

async function main() {
  try {
    state.schema = await loadSchema();
    state.resume = await R.loadResume(state.schema);
  } catch (e) {
    document.getElementById('app').textContent = '加载失败：' + (e && e.message ? e.message : e);
    return;
  }

  state.activeKey = state.schema.groups[0] ? state.schema.groups[0].key : null;
  mount();
  paintNav();
  paintAllSections();
  paintProgress();
  bindScrollSpy();
}

/* ---------------------------------------------------------------- 骨架 */

function mount() {
  const app = document.getElementById('app');
  clear(app);

  el.header = renderPageHeader({
    tabs: [TABS.editor, TABS.settings],
    active: 'editor',
    right: [h('span', { class: 'ed-saved', text: '尚未修改' })],
  });

  el.saved = el.header.querySelector('.ed-saved');

  el.progressText = h('span', { class: 'ed-progress__text' });
  el.progressFill = h('div', { class: 'ui-progress__fill', style: { width: '0%' } });
  el.progressPct = h('span', { class: 'ed-progress__pct', text: '0%' });

  const progress = h(
    'div',
    { class: 'ed-progress' },
    el.progressText,
    h('div', { class: 'ui-progress__bar' }, el.progressFill),
    el.progressPct
  );

  el.main = h('main', { class: 'ed-main' });
  el.body = h('div', { class: 'ed-body' }, el.main);

  el.footPos = h('span', { class: 'ed-foot__pos' });
  const foot = h(
    'footer',
    { class: 'ed-foot' },
    h('span', { class: 'ed-saved', text: '改动会自动保存' }),
    el.footPos,
    h('span', { class: 'ed-foot__spacer' }),
    h('button', {
      type: 'button',
      class: 'ui-btn',
      text: '上一步',
      onclick: () => step(-1),
    }),
    h('button', {
      type: 'button',
      class: 'ui-btn ui-btn--primary',
      text: '下一步',
      onclick: () => step(1),
    })
  );

  app.appendChild(el.header);
  app.appendChild(progress);
  app.appendChild(el.body);
  app.appendChild(foot);
}

/* ---------------------------------------------------------------- 导航 */

function paintNav() {
  if (!el.body) return;

  const stats = {};
  for (const g of state.schema.groups) {
    const st = R.groupStat(g, state.resume);
    if (st.total > 0) stats[g.key] = st;
  }

  const nav = renderNav({
    groups: state.schema.groups,
    stats,
    activeKey: state.activeKey || '',
    onSelect: (key) => scrollToGroup(key),
  });

  if (el.nav) el.nav.replaceWith(nav);
  else el.body.insertBefore(nav, el.body.firstChild);
  el.nav = nav;
}

function scrollToGroup(key) {
  const sec = el.main.querySelector('.ed-section[data-group="' + key + '"]');
  if (!sec) return;
  state.activeKey = key;
  setNavActive(el.nav, key);
  spyLockUntil = Date.now() + 900;   // 平滑滚动期间别被中间的模块抢走高亮
  sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
  paintPos();
}

function bindScrollSpy() {
  el.main.addEventListener(
    'scroll',
    () => {
      if (Date.now() < spyLockUntil) return;
      const mainTop = el.main.getBoundingClientRect().top;
      let active = null;
      for (const sec of el.main.querySelectorAll('.ed-section')) {
        const top = sec.getBoundingClientRect().top - mainTop;
        if (top <= 24) active = /** @type {HTMLElement} */ (sec).dataset.group;
      }
      if (!active) {
        const first = el.main.querySelector('.ed-section');
        active = first ? /** @type {HTMLElement} */ (first).dataset.group : null;
      }
      if (active && active !== state.activeKey) {
        state.activeKey = active;
        setNavActive(el.nav, active);
        paintPos();
      }
    },
    { passive: true }
  );
}

/* ---------------------------------------------------------------- 表单 */

function paintAllSections() {
  clear(el.main);
  for (const g of state.schema.groups) {
    el.main.appendChild(buildSection(g));
  }
  paintPos();
}

function buildSection(group) {
  const sec = h('section', {
    class: 'ed-section' + (group.type === 'single' ? ' ed-single' : ''),
    dataset: { group: group.key },
  });

  const isCollection = group.type === 'collection';
  const count = R.recordsOf(state.resume, group).length;

  sec.appendChild(
    h(
      'div',
      { class: 'ed-section__head' },
      h('h2', { class: 'ed-section__title', text: group.name }),
      h('span', {
        class: 'ui-badge',
        text: isCollection ? count + ' 条' : editableFields(group).length + ' 项',
      }),
      h(
        'div',
        { class: 'ed-section__actions' },
        h('button', {
          type: 'button',
          class: 'ui-btn ui-btn--sm ed-addfield',
          text: '+ 字段',
          title: '在「' + group.name + '」里加一个自定义字段',
          onclick: () => openAddFieldDialog(group),
        }),
        isCollection
          ? h('button', {
              type: 'button',
              class: 'ui-btn ui-btn--sm ui-btn--primary',
              text: '+ 添加一条',
              onclick: () => addRecord(group),
            })
          : null
      )
    )
  );

  const list = h('div', { class: 'ed-records', dataset: { list: group.key } });
  sec.appendChild(list);
  paintRecords(group, list);
  return sec;
}

function paintRecords(group, list) {
  clear(list);
  const records = R.recordsOf(state.resume, group);
  const isCollection = group.type === 'collection';

  if (!records.length) {
    list.appendChild(
      h('div', { class: 'ui-empty' }, '还没有记录，点右上角「+ 添加一条」')
    );
    return;
  }

  records.forEach((rec, i) => {
    const key = group.key + '#' + i;
    const card = makeRecordCard({
      group,
      record: rec,
      index: i,
      total: records.length,
      title: R.recordTitle(group, rec, i),
      collapsed: state.collapsed.has(key),
      showHeader: isCollection,
      onFieldChange: (fieldKey, value) => onFieldChange(group, i, card, fieldKey, value),
      onDeleteField: (key) => deleteCustomField(group, key),
      onToggle: isCollection ? () => toggleCollapse(group, i, key, list) : undefined,
      onDelete: isCollection ? () => delRecord(group, i) : undefined,
      onDuplicate: isCollection ? () => dupRecord(group, i) : undefined,
      onMove: isCollection ? (d) => moveRecord(group, i, d) : undefined,
    });
    list.appendChild(card);
  });
}

/** 某个模块重新渲染（增删/移动记录后） */
function repaintGroup(group) {
  const sec = el.main.querySelector('.ed-section[data-group="' + group.key + '"]');
  if (!sec) return;
  const list = sec.querySelector('[data-list="' + group.key + '"]');
  if (list) paintRecords(group, /** @type {HTMLElement} */ (list));
  paintNav();
  paintProgress();
}

/* ---------------------------------------------------------------- 交互 */

function onFieldChange(group, recIndex, card, fieldKey, value) {
  const list = R.recordsOf(state.resume, group).slice();
  const rec = { ...(list[recIndex] || {}) };
  rec[fieldKey] = value;
  list[recIndex] = rec;

  if (group.type === 'collection') state.resume[group.key] = list;
  else state.resume[group.key] = rec;

  updateFieldDot(card, fieldKey, value);
  scheduleSave();
}

function updateFieldDot(card, fieldKey, value) {
  const fieldEl = card.querySelector('.ui-field[data-field="' + CSS.escape(fieldKey) + '"]');
  if (!fieldEl) return;
  const label = fieldEl.querySelector('.ui-field__label');
  if (!label) return;

  const dot = label.querySelector('.ui-field__dot');
  const filled = R.isFilled(value);
  if (filled && !dot) label.prepend(h('span', { class: 'ui-field__dot', title: '已填写' }));
  if (!filled && dot) dot.remove();
}

function toggleCollapse(group, index, key, list) {
  if (state.collapsed.has(key)) state.collapsed.delete(key);
  else state.collapsed.add(key);
  paintRecords(group, list);
}

function addRecord(group) {
  R.addRecord(state.resume, group);
  repaintGroup(group);
  scheduleSave();
  toast('已添加一条' + group.name, 'ok');
}

function delRecord(group, index) {
  if (!window.confirm('确定删除这条「' + group.name + '」记录？')) return;
  R.removeRecord(state.resume, group, index);
  state.collapsed.clear();
  repaintGroup(group);
  scheduleSave();
  toast('已删除', 'ok');
}

function dupRecord(group, index) {
  R.duplicateRecord(state.resume, group, index);
  state.collapsed.clear();
  repaintGroup(group);
  scheduleSave();
  toast('已复制一份', 'ok');
}

function moveRecord(group, index, delta) {
  R.moveRecord(state.resume, group, index, delta);
  state.collapsed.clear();
  repaintGroup(group);
  scheduleSave();
}

/* ---------------------------------------------------------------- 自定义字段 */

/** 弹窗：给这个模块加一个字段 */
function openAddFieldDialog(group) {
  const nameInput = h('input', { class: 'ui-input', placeholder: '例如：完整写法' });
  const commentInput = h('input', { class: 'ui-input', placeholder: '可选，会显示在字段下方' });
  const typeSel = h(
    'select',
    { class: 'ui-select' },
    h('option', { value: 'text', text: '单行文本' }),
    h('option', { value: 'textarea', text: '多行文本' }),
    h('option', { value: 'date', text: '日期' }),
    h('option', { value: 'number', text: '数字' }),
    h('option', { value: 'select', text: '下拉选择' })
  );

  const optsArea = h('textarea', { class: 'ui-textarea', rows: 4, placeholder: '每行一个选项' });
  const optsWrap = h(
    'div',
    { class: 'ui-field', style: { display: 'none' } },
    h('label', { class: 'ui-field__label' }, h('span', { text: '下拉选项（每行一个）' })),
    optsArea
  );

  typeSel.addEventListener('change', () => {
    optsWrap.style.display = typeSel.value === 'select' ? '' : 'none';
  });

  openModal({
    title: '在「' + group.name + '」里添加自定义字段',
    okText: '添加',
    body: [
      h(
        'div',
        { class: 'ui-field' },
        h('label', { class: 'ui-field__label' }, h('span', { text: '字段名称' })),
        nameInput
      ),
      h(
        'div',
        { class: 'ui-field' },
        h('label', { class: 'ui-field__label' }, h('span', { text: '字段说明' })),
        commentInput
      ),
      h(
        'div',
        { class: 'ui-field' },
        h('label', { class: 'ui-field__label' }, h('span', { text: '类型' })),
        typeSel
      ),
      optsWrap,
    ],
    onOk: () => {
      const name = nameInput.value.trim();
      if (!name) return '请填写字段名称';

      const options = typeSel.value === 'select'
        ? optsArea.value.split('\n').map((x) => x.trim()).filter(Boolean)
        : [];
      if (typeSel.value === 'select' && !options.length) return '下拉选择至少要有一个选项';

      doAddField(group, {
        name,
        comment: commentInput.value,
        inputType: typeSel.value,
        options,
      });
      return true;
    },
  });
}

async function doAddField(group, def) {
  try {
    const field = await addCustomField(group.key, def);
    seedFieldValues(state.resume, group.key, field, group.type);
    state.collapsed.clear();
    await saveResume(state.resume);
    await refreshSchemaAndRepaint();
    toast('已添加字段「' + field.name + '」· 网页侧边栏重新打开即可看到', 'ok');
  } catch (e) {
    toast('添加失败：' + (e && e.message ? e.message : e), 'err');
  }
}

async function deleteCustomField(group, key) {
  const field = group.fields.find((f) => f.key === key);
  if (!field) return;
  const yes = window.confirm(
    '删除自定义字段「' + field.name + '」？\n\n会同时清除所有记录里这一项的内容，无法撤销。'
  );
  if (!yes) return;

  try {
    await removeCustomField(group.key, key);
    purgeFieldValues(state.resume, group.key, key);
    state.collapsed.clear();
    await saveResume(state.resume);
    await refreshSchemaAndRepaint();
    toast('已删除字段「' + field.name + '」', 'ok');
  } catch (e) {
    toast('删除失败：' + (e && e.message ? e.message : e), 'err');
  }
}

/** 字段定义变了（增/删自定义字段）→ 重新加载 schema 并整体重绘 */
async function refreshSchemaAndRepaint() {
  invalidateSchema();
  state.schema = await loadSchema({ force: true });
  paintAllSections();
  paintNav();
  paintProgress();
  if (el.saved) el.saved.textContent = '已自动保存 ' + clock();
}

/* ---------------------------------------------------------------- 保存 */

const scheduleSave = debounce(async () => {
  try {
    await saveResume(state.resume);
    if (el.saved) el.saved.textContent = '已自动保存 ' + clock();
    paintProgress();
    paintNav();
  } catch (e) {
    toast('保存失败：' + (e && e.message ? e.message : e), 'err');
  }
}, 500);

/* ---------------------------------------------------------------- 进度 / 位置 */

function paintProgress() {
  const c = R.completion(state.schema, state.resume);
  if (el.progressText) el.progressText.textContent = '已填 ' + c.filled + ' / ' + c.total + ' 项';
  if (el.progressFill) el.progressFill.style.width = c.percent + '%';
  if (el.progressPct) el.progressPct.textContent = c.percent + '%';
}

function paintPos() {
  const groups = state.schema.groups;
  const i = groups.findIndex((g) => g.key === state.activeKey);
  if (el.footPos) {
    el.footPos.textContent = i >= 0 ? '第 ' + (i + 1) + ' / ' + groups.length + ' 个模块' : '';
  }
}

function step(delta) {
  const groups = state.schema.groups;
  const i = groups.findIndex((g) => g.key === state.activeKey);
  const next = Math.min(Math.max(0, (i < 0 ? 0 : i) + delta), groups.length - 1);
  scrollToGroup(groups[next].key);
}

main();
