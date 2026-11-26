// @ts-check
/* 字段 → 表单控件。这是整个编辑器最核心的复用点：
 * 261 个字段全部靠它按 inputType 自动选控件，页面里不写死任何字段。 */

import { h } from '../lib/dom.js';
import { isCustomKey } from '../lib/custom-fields.js';

/**
 * @typedef {import('../lib/schema.js').Field} Field
 */

const FULL_DATE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_MONTH = /^\d{4}-\d{2}$/;

/** 这些类型用一个宽格子 */
function isWide(field, type) {
  return type === 'textarea' || (field.comment || '').length > 24;
}

/**
 * 造一个字段控件。
 * @param {{
 *   field: Field,
 *   value: any,
 *   onChange: (v:any) => void,
 *   onDeleteField?: (key:string) => void,
 * } } opts
 * @returns {HTMLElement}
 */
export function makeFieldControl(opts) {
  const { field, onChange } = opts;
  const custom = isCustomKey(field.key);
  const type = (field.inputType || '').toLowerCase();
  const raw = opts.value;
  const text = raw === null || raw === undefined ? '' : String(raw);
  const filled = text.trim() !== '';
  const wide = isWide(field, type);

  /** @type {HTMLElement} */
  let control;

  if (type === 'textarea') {
    control = h('textarea', {
      class: 'ui-textarea',
      rows: 3,
      placeholder: field.comment || '',
      oninput: (e) => onChange(/** @type {HTMLTextAreaElement} */ (e.target).value),
    });
    /** @type {HTMLTextAreaElement} */ (control).value = text;
  } else if (type === 'date') {
    control = makeDateControl(field, text, onChange);
  } else if (Array.isArray(field.options) && field.options.length) {
    control = makeSelectControl(field, text, onChange);
  } else if (isBoolean(raw, type)) {
    control = makeBooleanControl(text, onChange);
  } else {
    const inputType =
      type === 'number' ? 'number' : type === 'tel' ? 'tel' : type === 'email' ? 'email' : 'text';
    control = h('input', {
      class: 'ui-input',
      type: inputType,
      placeholder: field.comment || '',
      oninput: (e) => onChange(/** @type {HTMLInputElement} */ (e.target).value),
    });
    /** @type {HTMLInputElement} */ (control).value = text;
  }

  return h(
    'div',
    { class: 'ui-field' + (wide ? ' ui-field--wide' : ''), dataset: { field: field.key } },
    h(
      'label',
      { class: 'ui-field__label' },
      filled ? h('span', { class: 'ui-field__dot', title: '已填写' }) : null,
      h('span', { text: field.name || field.key }),
      custom ? h('span', { class: 'ui-field__tag', text: '自定义' }) : null,
      custom && opts.onDeleteField
        ? h('button', {
            type: 'button',
            class: 'ui-field__del',
            title: '删除这个自定义字段',
            text: '×',
            onclick: (e) => {
              e.preventDefault();
              e.stopPropagation();
              opts.onDeleteField(field.key);
            },
          })
        : null
    ),
    control,
    field.comment && type !== 'textarea'
      ? h('span', { class: 'ui-field__hint', text: field.comment })
      : null
  );
}

/** 日期：完整日期用日历，只有年月用月份控件，其它当文本 */
function makeDateControl(field, text, onChange) {
  if (!text || FULL_DATE.test(text)) {
    return h('input', {
      class: 'ui-input',
      type: 'date',
      value: text,
      onchange: (e) => onChange(/** @type {HTMLInputElement} */ (e.target).value),
    });
  }
  if (YEAR_MONTH.test(text)) {
    return h('input', {
      class: 'ui-input',
      type: 'month',
      value: text,
      onchange: (e) => onChange(/** @type {HTMLInputElement} */ (e.target).value),
    });
  }
  return h('input', {
    class: 'ui-input',
    type: 'text',
    value: text,
    placeholder: field.comment || '如 2018-09-01',
    oninput: (e) => onChange(/** @type {HTMLInputElement} */ (e.target).value),
  });
}

/** 枚举：下拉（第一项是"不填"） */
function makeSelectControl(field, text, onChange) {
  const sel = h('select', {
    class: 'ui-select',
    onchange: (e) => onChange(/** @type {HTMLSelectElement} */ (e.target).value),
  });

  sel.appendChild(h('option', { value: '', text: '（不填）' }));

  /** @type {Set<string>} */
  const values = new Set();
  for (const o of field.options || []) {
    const v = typeof o === 'string' ? o : o.value != null ? o.value : o.label;
    const label = typeof o === 'string' ? o : o.label != null ? o.label : o.value;
    values.add(String(v));
    sel.appendChild(h('option', { value: String(v), text: String(label) }));
  }

  // 已有值不在选项里（老数据 / 用户手填过）→ 补一个选项，否则会被下拉框抹掉
  if (text && !values.has(text)) {
    sel.appendChild(h('option', { value: text, text: text + '（当前值）' }));
  }

  sel.value = text;
  return sel;
}

function isBoolean(raw, type) {
  if (typeof raw === 'boolean') return true;
  return type === 'boolean-select' && (raw === '' || raw === true || raw === false ||
    String(raw) === 'true' || String(raw) === 'false');
}

function makeBooleanControl(text, onChange) {
  const cur = text === 'true' || text === '是' ? 'true' : text === 'false' || text === '否' ? 'false' : '';
  const sel = h('select', {
    class: 'ui-select',
    onchange: (e) => {
      const v = /** @type {HTMLSelectElement} */ (e.target).value;
      onChange(v === '' ? '' : v === 'true');
    },
  });
  sel.appendChild(h('option', { value: '', text: '（不填）' }));
  sel.appendChild(h('option', { value: 'true', text: '是' }));
  sel.appendChild(h('option', { value: 'false', text: '否' }));
  sel.value = cur;
  return sel;
}
