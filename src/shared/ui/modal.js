// @ts-check
/* 简单模态框：标题 + 内容 + 确定/取消
 * onOk 返回 false 时不关闭（用于表单校验），返回字符串则显示为该框内的错误提示。 */

import { h } from '../lib/dom.js';

/**
 * @param {{
 *   title: string,
 *   body: Node[],
 *   okText?: string,
 *   cancelText?: string,
 *   onOk?: () => boolean|string,
 * }} opts
 * @returns {{ close: () => void }}
 */
export function openModal(opts) {
  const err = h('div', { class: 'ui-modal__err' });

  const overlay = h(
    'div',
    { class: 'ui-modal-overlay' },
    h(
      'div',
      { class: 'ui-modal' },
      h('div', { class: 'ui-modal__head' }, h('span', { class: 'ui-modal__title', text: opts.title })),
      h('div', { class: 'ui-modal__body' }, ...opts.body, err),
      h(
        'div',
        { class: 'ui-modal__foot' },
        h('button', {
          type: 'button',
          class: 'ui-btn',
          text: opts.cancelText || '取消',
          onclick: () => close(),
        }),
        h('button', {
          type: 'button',
          class: 'ui-btn ui-btn--primary',
          text: opts.okText || '确定',
          onclick: () => {
            const r = opts.onOk ? opts.onOk() : true;
            if (r === false) return;
            if (typeof r === 'string') {
              err.textContent = r;
              return;
            }
            close();
          },
        })
      )
    )
  );

  function close() {
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
  }

  /** @param {KeyboardEvent} e */
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) close();
  });
  document.addEventListener('keydown', onKey, true);

  document.body.appendChild(overlay);

  // 自动聚焦第一个可输入控件
  const first = overlay.querySelector('input, select, textarea');
  if (first) /** @type {HTMLElement} */ (first).focus();

  return { close };
}
