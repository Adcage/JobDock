// @ts-check
/* DOM 小工具：建元素、防抖、提示条。不依赖任何业务逻辑。 */

/**
 * 建元素。
 * @param {string} tag
 * @param {Record<string, any>} [props] class / text / html / dataset / style / onXxx / 其它属性
 * @param {...any} kids
 * @returns {HTMLElement}
 */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);

  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v);
    } else {
      el.setAttribute(k, v === true ? '' : String(v));
    }
  }

  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.appendChild(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }

  return el;
}

/** 清空子节点 */
export function clear(el) {
  while (el && el.firstChild) el.removeChild(el.firstChild);
}

/**
 * 防抖
 * @template {(...args:any[]) => any} F
 * @param {F} fn
 * @param {number} [ms]
 */
export function debounce(fn, ms = 500) {
  /** @type {any} */
  let timer = null;
  /** @type {any} */
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  wrapped.flush = (...args) => {
    if (timer) clearTimeout(timer);
    timer = null;
    fn(...args);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return wrapped;
}

/** @type {HTMLElement|null} */
let toastEl = null;
/** @type {any} */
let toastTimer = null;

/**
 * 底部提示条
 * @param {string} msg
 * @param {'ok'|'err'|''} [kind]
 */
export function toast(msg, kind = '') {
  if (!toastEl) {
    toastEl = h('div', { class: 'ui-toast' });
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.className = 'ui-toast is-show' + (kind ? ' is-' + kind : '');

  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    if (toastEl) toastEl.className = 'ui-toast';
  }, 2400);
}

/**
 * 确认框（先用原生 confirm，以后可换成自定义模态框）
 * @param {string} msg
 * @returns {boolean}
 */
export function confirmAction(msg) {
  return window.confirm(msg);
}

/**
 * 把时间格式化成 HH:mm:ss
 * @param {Date} [d]
 */
export function clock(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}
