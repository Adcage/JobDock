// @ts-check
/* 左侧模块导航：滚动跳转 + 当前模块高亮 + 每模块完成度 */

import { h, clear } from '../lib/dom.js';

/**
 * @typedef {import('../lib/schema.js').Group} Group
 * @typedef {{ filled:number, total:number }} Stat
 */

/**
 * @param {{
 *   groups: Group[],
 *   stats?: Record<string, Stat>,
 *   activeKey?: string,
 *   onSelect: (key:string) => void,
 * }} opts
 * @returns {HTMLElement}
 */
export function renderNav(opts) {
  const nav = h('nav', { class: 'ed-nav' });

  clear(nav);
  for (const g of opts.groups) {
    const st = opts.stats ? opts.stats[g.key] : null;
    const done = st && st.total > 0 && st.filled === st.total;

    nav.appendChild(
      h(
        'button',
        {
          type: 'button',
          class: 'ed-nav__item' + (g.key === opts.activeKey ? ' is-active' : ''),
          dataset: { group: g.key },
          onclick: () => opts.onSelect(g.key),
        },
        h('span', { class: 'ed-nav__name', text: g.name }),
        st
          ? h('span', {
              class: 'ed-nav__stat' + (done ? ' is-done' : ''),
              text: st.filled + '/' + st.total,
            })
          : null
      )
    );
  }

  return nav;
}

/**
 * 高亮指定模块
 * @param {HTMLElement} nav
 * @param {string} key
 */
export function setNavActive(nav, key) {
  nav.querySelectorAll('.ed-nav__item').forEach((n) => {
    n.classList.toggle('is-active', /** @type {HTMLElement} */ (n).dataset.group === key);
  });
}
