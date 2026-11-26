// @ts-check
/* 一条记录 = 一张可折叠卡片：折叠 / 复制 / 上移 / 下移 / 删除 */

import { h } from '../lib/dom.js';
import { editableFields } from '../lib/schema.js';
import { makeFieldControl } from './field-control.js';

/**
 * @typedef {import('../lib/schema.js').Group} Group
 */

/**
 * @param {{
 *   group: Group,
 *   record: any,
 *   index: number,
 *   total: number,
 *   title: string,
 *   collapsed?: boolean,
 *   onFieldChange: (key:string, value:any) => void,
 *   onDeleteField?: (key:string) => void,
 *   onToggle?: () => void,
 *   onDuplicate?: () => void,
 *   onDelete?: () => void,
 *   onMove?: (delta:number) => void,
 *   showHeader?: boolean,
 * }} opts
 * @returns {HTMLElement}
 */
export function makeRecordCard(opts) {
  const { group, record, index, title } = opts;
  const showHeader = opts.showHeader !== false;
  const card = h('div', {
    class: 'ui-card ed-record' + (opts.collapsed ? ' is-collapsed' : ''),
    dataset: { index: String(index) },
  });

  if (showHeader) {
    card.appendChild(
      h(
        'div',
        { class: 'ui-card__head' },
        h('span', { class: 'ui-card__title', text: title }),
        h('span', { class: 'ui-card__meta', text: group.name }),
        h(
          'div',
          { class: 'ui-card__actions' },
          h('button', {
            type: 'button',
            class: 'ui-btn ui-btn--sm ui-btn--ghost ed-record__toggle',
            title: '折叠 / 展开',
            text: opts.collapsed ? '展开' : '收起',
            onclick: () => opts.onToggle && opts.onToggle(),
          }),
          opts.onMove
            ? h('button', {
                type: 'button',
                class: 'ui-btn ui-btn--sm ui-btn--ghost',
                title: '上移',
                text: '↑',
                disabled: index === 0,
                onclick: () => opts.onMove && opts.onMove(-1),
              })
            : null,
          opts.onMove
            ? h('button', {
                type: 'button',
                class: 'ui-btn ui-btn--sm ui-btn--ghost',
                title: '下移',
                text: '↓',
                disabled: index === (opts.total || 1) - 1,
                onclick: () => opts.onMove && opts.onMove(1),
              })
            : null,
          opts.onDuplicate
            ? h('button', {
                type: 'button',
                class: 'ui-btn ui-btn--sm',
                title: '复制这一条',
                text: '复制',
                onclick: () => opts.onDuplicate && opts.onDuplicate(),
              })
            : null,
          opts.onDelete
            ? h('button', {
                type: 'button',
                class: 'ui-btn ui-btn--sm ui-btn--danger',
                title: '删除这一条',
                text: '删除',
                onclick: () => opts.onDelete && opts.onDelete(),
              })
            : null
        )
      )
    );
  }

  const grid = h('div', { class: 'ui-grid' });
  for (const field of editableFields(group)) {
    grid.appendChild(
      makeFieldControl({
        field,
        value: record[field.key],
        onChange: (v) => opts.onFieldChange(field.key, v),
        onDeleteField: opts.onDeleteField,
      })
    );
  }

  card.appendChild(h('div', { class: 'ui-card__body' }, grid));
  return card;
}
