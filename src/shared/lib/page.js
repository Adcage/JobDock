// @ts-check
/* 页面公共头部：品牌 + 版本 + tab 导航 */

import { h } from './dom.js';

/**
 * @typedef {{ id:string, label:string, href:string }} Tab
 */

/**
 * 渲染页头。所有页面共用，加新页面只要在 tabs 里加一项。
 * @param {{ tabs?: Tab[], active?: string, right?: Node[] }} opts
 * @returns {HTMLElement}
 */
export function renderPageHeader(opts = {}) {
  const tabs = opts.tabs || [];
  const ver = chrome.runtime.getManifest().version;

  return h(
    'header',
    { class: 'ui-head' },
    h(
      'div',
      { class: 'ui-head__brand' },
      h('span', { class: 'ui-head__logo', text: '坞' }),
      h('span', { text: '求职坞' }),
      h('span', { class: 'ui-head__ver', text: 'v' + ver })
    ),
    tabs.length
      ? h(
          'nav',
          { class: 'ui-tabs' },
          tabs.map((t) => h('a', {
            class: 'ui-tab' + (t.id === opts.active ? ' is-active' : ''),
            href: t.href,
            'data-tab': t.id,
            text: t.label,
          }))
        )
      : null,
    opts.right && opts.right.length ? h('div', { class: 'ui-head__right' }, opts.right) : null
  );
}

/** 全站 tab 定义：以后加页面就在这里加一行 */
export const TABS = {
  editor: { id: 'editor', label: '简历编辑', href: '../editor/index.html' },
  settings: { id: 'settings', label: '设置', href: '../settings/index.html' },
};
