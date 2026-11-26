/* ==========================================================================
 * 求职坞 · 简历辅助填写（个人实现，与「来个简历」无关）
 * --------------------------------------------------------------------------
 * 工作方式：
 *   1. 点击工具栏图标 → 页面右侧弹出侧边栏，按简历模块分组列出所有字段
 *   2. 点一个字段 → 进入「取点模式」，鼠标移到网页控件上会高亮
 *   3. 点中目标输入框 / 下拉 / 日期框 → 自动把值写进去
 *
 * 写入支持：
 *   - 普通 input / textarea（含 React / Vue 受控组件）
 *   - contenteditable 富文本
 *   - 原生 <select>
 *   - 自定义下拉（Element UI / Ant Design / iView / role=option / li.option）
 *   - input[type=date] / input[type=month]
 *
 * 数据来源：chrome.storage.local（优先）> 内置 data/resume.json
 * 不联网、不上报、不发任何请求。
 * ========================================================================== */
(() => {
  'use strict';

  if (window.__AF_LOADED__) return;
  window.__AF_LOADED__ = true;

  const HOST_ID = '__af_host__';
  /** 版本号：每次改动都递增，侧边栏标题栏会显出来，便于确认是否已重新加载 */
  // 直接读 manifest 的版本号，避免和 manifest.json 不一致
  const BUILD = chrome.runtime.getManifest().version;

  /** 运行期状态 */
  const state = {
    resume: null,
    schema: null,
    mode: 'append',        // append = 追加在已有内容后面；overwrite = 直接替换
    showEmpty: true,       // 是否显示简历里为空的字段
    pos: null,             // { x, y } 侧边栏位置
    open: false,
    armed: null,           // 已选中待填的字段 { value, label, inputType, options }
    filling: false,        // 正在执行上一次填写（防止异步点击被下一次取点误捕）
    ballPos: null,         // 悬浮球位置 { x, y }
    size: null,            // 侧边栏尺寸 { w, h }
    hiddenHosts: [],       // 被隐藏悬浮球的域名列表
    frameHooks: [],        // 挂到同源 iframe 上的取点监听
    idleMs: null,          // 取点模式闲置自动退出的毫秒数（默认 60s，可在 storage 调整）
    query: '',
    recordIndex: {},       // groupKey -> 当前选中的第几条记录
    hoverEl: null,
    hitEl: null,
  };

  let hostEl = null;
  let shadow = null;
  let ui = null;

  /** 插件自己正在派发合成点击的层数（>0 时取点监听要忽略） */
  let clickDepth = 0;

  const FILLABLE_SEL = [
    'input:not([type=hidden])',
    'textarea',
    'select',
    '[contenteditable=""]',
    '[contenteditable="true"]',
    '[contenteditable="plaintext-only"]',
  ].join(',');

  const SKIP_INPUT_TYPES = new Set([
    'hidden', 'file', 'submit', 'button', 'reset',
    'checkbox', 'radio', 'range', 'color', 'image',
  ]);

  /** 自定义下拉的候选节点选择器（按优先级排列） */
  const DROPDOWN_ITEM_SELS = [
    '.el-select-dropdown__item',
    '.el-cascader-node',
    '.el-autocomplete-suggestion li',
    '.ant-select-item-option',
    '.ant-cascader-menu-item',
    '.ivu-select-item',
    '.layui-select-option',
    '.select-option',
    '[role="option"]',
    'li.option',
  ].join(',');

  /** 自定义日期控件的外层容器（Element / Ant / iView） */
  const RANGE_WRAPPER_SELS = [
    '.el-date-editor--daterange',
    '.el-date-editor--datetimerange',
    '.el-date-editor--monthrange',
    '.ant-picker-range',
  ].join(',');

  const DATE_WRAPPER_SELS = [
    '.el-date-editor',
    '.el-date-picker',
    '.ant-picker',
    '.ant-calendar-picker',
    '.ivu-date-picker',
  ].join(',');

  /** 日期面板里的可选日期单元 */
  const DATE_CELL_SELS = [
    '.el-month-table td',
    '.el-date-table td.available',
    '.ant-picker-month-panel td',
    '.ant-picker-cell-in-view',
    '.ivu-picker-panel td',
  ].join(',');

  /** 下拉浮层容器 */
  const DROPDOWN_PANEL_SELS = [
    '.el-select-dropdown',
    '.el-cascader__dropdown',
    '.el-autocomplete-suggestion',
    '.ant-select-dropdown',
    '.ant-cascader-dropdown',
    '.ivu-select-dropdown',
    '.layui-form-select dl',
  ].join(',');

  // ---------------------------------------------------------------- 小工具
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();
  const isBlank = (v) => v == null || String(v).trim() === '';

  async function fetchJSON(path) {
    const res = await fetch(chrome.runtime.getURL(path));
    if (!res.ok) throw new Error('读取 ' + path + ' 失败：' + res.status);
    return res.json();
  }

  async function loadData() {
    const local = await chrome.storage.local.get([
      'resume', 'mode', 'pos', 'showEmpty', 'ballPos', 'size', 'hiddenHosts', 'idleMs', 'customFields',
    ]);
    state.mode = local.mode === 'overwrite' ? 'overwrite' : 'append';
    state.showEmpty = local.showEmpty !== false;
    state.pos = local.pos || null;
    state.ballPos = local.ballPos || state.ballPos || null;
    state.size = local.size || state.size || null;
    state.hiddenHosts = Array.isArray(local.hiddenHosts) ? local.hiddenHosts : (state.hiddenHosts || []);
    if (local.idleMs != null) state.idleMs = Number(local.idleMs) || null;

    // 简历数据只来自 chrome.storage.local（仓库里放的是空模板，不含个人数据）
    const resume = local.resume || null;

    // schema 只随扩展版本变化，不需要缓存到 storage
    let schema = await fetchJSON('src/data/schema.json');

    // 合并用户自定义字段（定义在 storage.customFields）
    // 注意：与 src/shared/lib/schema.js 的 mergeCustomFields 保持同步
    const custom = local.customFields;
    if (custom && typeof custom === 'object' && Object.keys(custom).length) {
      schema = {
        groups: schema.groups.map((g) => {
          const extra = Array.isArray(custom[g.key]) ? custom[g.key] : [];
          return extra.length ? { ...g, fields: g.fields.concat(extra) } : g;
        }),
      };
    }

    state.resume = resume;
    state.schema = schema;
  }

  // ---------------------------------------------------------------- 侧边栏骨架
  async function ensureHost() {
    if (hostEl && document.documentElement.contains(hostEl)) return;

    hostEl = document.createElement('div');
    hostEl.id = HOST_ID;
    hostEl.style.cssText = [
      'position:fixed',
      'top:0',
      'left:0',
      'width:0',
      'height:0',
      'z-index:2147483647',
      'pointer-events:none',
    ].join(';');

    shadow = hostEl.attachShadow({ mode: 'open' });

    // 样式从 content.css 读进来塞到 shadow root，避免污染页面样式
    try {
      const css = await (await fetch(chrome.runtime.getURL('src/content.css'))).text();
      const style = document.createElement('style');
      style.textContent = css;
      shadow.appendChild(style);
    } catch (e) {
      console.warn('[求职坞] 样式加载失败', e);
    }

    document.documentElement.appendChild(hostEl);
  }

  /** 当前站点域名 */
  function currentHost() {
    return location.hostname || '';
  }

  /** 当前站点是否被设为"隐藏悬浮球" */
  function isBallHidden() {
    const h = currentHost();
    return !!h && (state.hiddenHosts || []).includes(h);
  }

  /** 悬浮球：页面上那个可拖动的小圆球，点它才展开侧边栏 */
  function ensureBall() {
    if (!shadow) return null;
    if (isBallHidden()) return null;

    let ball = shadow.querySelector('.af-ball');
    if (ball) return ball;

    ball = document.createElement('button');
    ball.type = 'button';
    ball.className = 'af-ball';
    ball.title = '求职坞 · 点击展开（可拖动改位置）';
    ball.innerHTML = '<span class="af-ball-text">坞</span>';
    shadow.appendChild(ball);

    const p = state.ballPos;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      ball.style.left = p.x + 'px';
      ball.style.top = p.y + 'px';
      ball.style.right = 'auto';
      ball.style.bottom = 'auto';
    }

    let dragging = false;
    let moved = 0;
    let sx = 0;
    let sy = 0;
    let offX = 0;
    let offY = 0;

    ball.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = ball.getBoundingClientRect();
      dragging = true;
      moved = 0;
      sx = e.clientX;
      sy = e.clientY;
      offX = e.clientX - r.left;
      offY = e.clientY - r.top;
      ball.classList.add('is-dragging');
      try { ball.setPointerCapture(e.pointerId); } catch (_) {}
      e.preventDefault();
    });

    ball.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      moved = Math.max(moved, Math.abs(e.clientX - sx) + Math.abs(e.clientY - sy));
      const size = ball.offsetWidth || 40;
      const x = Math.min(Math.max(0, e.clientX - offX), window.innerWidth - size);
      const y = Math.min(Math.max(0, e.clientY - offY), window.innerHeight - size);
      ball.style.left = x + 'px';
      ball.style.top = y + 'px';
      ball.style.right = 'auto';
      ball.style.bottom = 'auto';
    });

    ball.addEventListener('pointerup', () => {
      if (!dragging) return;
      dragging = false;
      ball.classList.remove('is-dragging');

      if (moved < 5) {
        // 没拖动 → 当成点击
        togglePanel(true);
        return;
      }
      const r = ball.getBoundingClientRect();
      state.ballPos = { x: Math.round(r.left), y: Math.round(r.top) };
      chrome.storage.local.set({ ballPos: state.ballPos });
    });

    ball.addEventListener('pointercancel', () => {
      dragging = false;
      ball.classList.remove('is-dragging');
    });

    // 右键 → 在本站隐藏
    ball.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      openBallMenu(ball);
    });

    return ball;
  }

  function ensurePanel() {
    if (!ui) buildPanel();
    return ui;
  }

  // ---------------------------------------------------------------- 悬浮球右键菜单
  function closeBallMenu() {
    const m = shadow && shadow.querySelector('.af-ball-menu');
    if (m) m.remove();
    window.removeEventListener('pointerdown', onMenuOutside, true);
    window.removeEventListener('keydown', onMenuKey, true);
  }

  function onMenuOutside(e) {
    const path = e.composedPath ? e.composedPath() : [e.target];
    const menu = shadow && shadow.querySelector('.af-ball-menu');
    if (menu && !path.includes(menu)) closeBallMenu();
  }

  function onMenuKey(e) {
    if (e.key === 'Escape') closeBallMenu();
  }

  function openBallMenu(ball) {
    if (shadow.querySelector('.af-ball-menu')) {
      closeBallMenu();
      return;
    }

    const host = currentHost();
    const menu = document.createElement('div');
    menu.className = 'af-ball-menu';

    const title = document.createElement('div');
    title.className = 'af-ball-menu-title';
    title.textContent = host || '(本页)'; 
    menu.appendChild(title);

    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'af-ball-menu-item';
    hideBtn.textContent = '在本站隐藏悬浮球';
    hideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideBallOnCurrentSite();
    });
    menu.appendChild(hideBtn);

    const tip = document.createElement('div');
    tip.className = 'af-ball-menu-tip';
    tip.textContent = '隐藏后可在扩展选项页恢复';
    menu.appendChild(tip);

    shadow.appendChild(menu);

    const r = ball.getBoundingClientRect();
    const mw = menu.offsetWidth;
    const mh = menu.offsetHeight;
    let left = r.left - mw - 10;
    if (left < 8) left = Math.min(r.right + 10, window.innerWidth - mw - 8);
    let top = r.top + r.height / 2 - mh / 2;
    top = Math.min(Math.max(8, top), window.innerHeight - mh - 8);
    menu.style.left = Math.round(left) + 'px';
    menu.style.top = Math.round(top) + 'px';

    setTimeout(() => {
      window.addEventListener('pointerdown', onMenuOutside, true);
      window.addEventListener('keydown', onMenuKey, true);
    }, 0);
  }

  /** 把当前域名加入"隐藏悬浮球"名单 */
  function hideBallOnCurrentSite() {
    const host = currentHost();
    closeBallMenu();

    if (!host) {
      flash('当前页面没有域名，无法按站点隐藏');
      return;
    }

    if (!Array.isArray(state.hiddenHosts)) state.hiddenHosts = [];
    if (!state.hiddenHosts.includes(host)) state.hiddenHosts.push(host);
    chrome.storage.local.set({ hiddenHosts: state.hiddenHosts });

    const ball = shadow.querySelector('.af-ball');
    if (ball) ball.remove();

    flash('已在本站（' + host + '）隐藏悬浮球，可在扩展「选项」里恢复');
  }

  function buildPanel() {
    const root = document.createElement('div');
    root.className = 'af-root';
    root.innerHTML = `
      <div class="af-head" data-drag="1">
        <span class="af-title">求职坞</span>
        <span class="af-ver">v${BUILD}</span>
        <span class="af-count">共 0 项</span>
        <span class="af-tools">
          <button type="button" class="af-btn af-mode" title="切换追加 / 覆盖">追加</button>
          <button type="button" class="af-btn af-empty" title="显示 / 隐藏空字段">全部</button>
          <button type="button" class="af-btn af-close" title="收起（回到潘浮球）">×</button>
        </span>
      </div>
      <div class="af-status"><span class="af-status-text">第一步：点右侧字段；第二步：点网页上的输入框</span><button type="button" class="af-status-cancel" title="取消选中 (Esc)">×</button></div>
      <div class="af-search-wrap">
        <input class="af-search" type="text" placeholder="搜索字段名 / 内容…" />
      </div>
      <div class="af-body">
        <nav class="af-nav"></nav>
        <div class="af-list"></div>
      </div>
      <div class="af-foot">悬浮看内容 · 双击复制 · Esc 取消</div>
      <div class="af-resize-r" data-resize="w" title="拖拽调宽度"></div>
      <div class="af-resize-l" data-resize="l" title="拖拽调宽度"></div>
      <div class="af-resize-b" data-resize="h" title="拖拽调高度"></div>
      <div class="af-resize-br" data-resize="both" title="拖拽调宽高"></div>
      <div class="af-resize-bl" data-resize="bl" title="拖拽调宽高"></div>
    `;
    shadow.appendChild(root);

    ui = {
      root,
      head: root.querySelector('.af-head'),
      count: root.querySelector('.af-count'),
      mode: root.querySelector('.af-mode'),
      empty: root.querySelector('.af-empty'),
      close: root.querySelector('.af-close'),
      status: root.querySelector('.af-status'),
      statusText: root.querySelector('.af-status-text'),
      statusCancel: root.querySelector('.af-status-cancel'),
      search: root.querySelector('.af-search'),
      body: root.querySelector('.af-body'),
      nav: root.querySelector('.af-nav'),
      list: root.querySelector('.af-list'),
      tip: null,
    };

    ui.close.addEventListener('click', () => togglePanel(false));
    ui.mode.addEventListener('click', toggleMode);
    ui.empty.addEventListener('click', toggleShowEmpty);
    ui.statusCancel.addEventListener('click', () => {
      disarm();
      flash('已取消选中');
    });
    ui.search.addEventListener('input', () => {
      state.query = ui.search.value;
      renderList();
    });

    // 列表：点击取点、悬浮看内容
    ui.list.addEventListener('click', onListClick);
    ui.list.addEventListener('mouseover', (e) => {
      const btn = e.target.closest('.af-item');
      if (btn && !state.armed) showTip(btn);
    });
    ui.list.addEventListener('mouseout', (e) => {
      const btn = e.target.closest('.af-item');
      if (btn && !btn.contains(e.relatedTarget)) hideTip();
    });
    ui.list.addEventListener('scroll', () => {
      hideTip();
      syncNavActive();
    }, { passive: true });

    // 拖拽移动
    enableDrag(ui.head, root);
    // 拖拽调宽高
    enableResize(root);

    applySize();
    applyPosition();
    syncToolButtons();
    renderList();
    setOpen(state.open);
  }

  function enableDrag(handle, panel) {
    let dragging = false;
    let offX = 0;
    let offY = 0;

    handle.addEventListener('mousedown', (e) => {
      if (e.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      dragging = true;
      offX = e.clientX - rect.left;
      offY = e.clientY - rect.top;
      panel.style.right = 'auto';
      panel.style.left = rect.left + 'px';
      panel.style.top = rect.top + 'px';
      e.preventDefault();
    });

    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      const w = panel.offsetWidth;
      const h = panel.offsetHeight;
      const x = Math.min(Math.max(0, e.clientX - offX), window.innerWidth - w);
      const y = Math.min(Math.max(0, e.clientY - offY), window.innerHeight - h);
      panel.style.left = x + 'px';
      panel.style.top = y + 'px';
    });

    window.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      const rect = panel.getBoundingClientRect();
      state.pos = { x: Math.round(rect.left), y: Math.round(rect.top) };
      chrome.storage.local.set({ pos: state.pos });
      applySize();   // 位置变了，重新算一下最大高度
    });
  }

  function applyPosition() {
    if (!ui) return;
    const panel = ui.root;
    if (state.pos) {
      panel.style.left = state.pos.x + 'px';
      panel.style.top = state.pos.y + 'px';
      panel.style.right = 'auto';
    }
  }

  // ---------------------------------------------------------------- 拖拽调宽高
  const MIN_W = 320;
  const MIN_H = 240;

  function applySize() {
    if (!ui) return;

    const root = ui.root;
    const maxW = window.innerWidth - 20;
    const maxH = viewportMaxHeight();

    const s = state.size;
    const w = Math.min(Math.max(MIN_W, s ? s.w : 380), maxW);

    root.style.width = w + 'px';
    root.style.maxHeight = maxH + 'px';

    if (s && Number.isFinite(s.h)) {
      root.style.height = Math.min(Math.max(MIN_H, s.h), maxH) + 'px';
    }
  }

  /** 当前面板位置下，高度最多能到多少（保证底部拖拽热区在屏幕内） */
  function viewportMaxHeight() {
    let top = 80;
    if (ui) {
      const r = ui.root.getBoundingClientRect();
      if (r.height > 0) top = r.top;
      else if (state.pos) top = state.pos.y;
    }
    return Math.max(MIN_H, Math.round(window.innerHeight - top - 12));
  }

  function enableResize(root) {
    const start = (e, mode) => {
      if (e.button !== 0) return;

      const r = root.getBoundingClientRect();
      const w0 = r.width;
      const h0 = r.height;
      const left0 = r.left;
      const right0 = r.right;
      const x0 = e.clientX;
      const y0 = e.clientY;
      const hMax = Math.max(MIN_H, window.innerHeight - r.top - 12);
      const wMax = Math.max(MIN_W, window.innerWidth - 20);

      root.classList.add('is-resizing');

      const move = (ev) => {
        // 左边（含左下角）：右边缘固定，拖的是左边缘
        if (mode === 'l' || mode === 'bl') {
          const rawLeft = left0 + (ev.clientX - x0);
          const minLeft = Math.max(8, right0 - wMax);
          const maxLeft = right0 - MIN_W;
          const newLeft = Math.min(Math.max(rawLeft, minLeft), maxLeft);
          root.style.right = 'auto';
          root.style.left = Math.round(newLeft) + 'px';
          root.style.width = Math.round(right0 - newLeft) + 'px';
        }

        // 右边（含右下角）：左边缘固定
        if (mode === 'w' || mode === 'both') {
          const w = Math.min(Math.max(MIN_W, w0 + (ev.clientX - x0)), wMax);
          root.style.width = w + 'px';
        }

        // 高度：下边框 / 左下角 / 右下角
        if (mode === 'h' || mode === 'bl' || mode === 'both') {
          const h = Math.min(Math.max(MIN_H, h0 + (ev.clientY - y0)), hMax);
          root.style.height = h + 'px';
        }
      };

      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        root.classList.remove('is-resizing');

        const rr = root.getBoundingClientRect();
        state.size = { w: Math.round(rr.width), h: Math.round(rr.height) };

        const patch = { size: state.size };
        // 从左边拖过的，左边缘变了，位置也要一起存，否则下次打开会跑位
        if (mode === 'l' || mode === 'bl') {
          state.pos = { x: Math.round(rr.left), y: Math.round(rr.top) };
          patch.pos = state.pos;
        }
        chrome.storage.local.set(patch);
      };

      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      e.preventDefault();
      e.stopPropagation();
    };

    root.querySelectorAll('[data-resize]').forEach((h) => {
      h.addEventListener('pointerdown', (e) => start(e, h.dataset.resize));
    });
  }

  // ---------------------------------------------------------------- 渲染列表
  function getRecords(group) {
    // storage 里还没有简历时 state.resume 为 null，这里必须兜住
    const raw = state.resume ? state.resume[group.key] : undefined;
    if (group.type === 'collection') {
      return Array.isArray(raw) ? raw : [];
    }
    return raw && typeof raw === 'object' ? [raw] : [];
  }

  function currentRecord(group) {
    const records = getRecords(group);
    if (!records.length) return null;
    const i = Math.min(state.recordIndex[group.key] || 0, records.length - 1);
    return records[i];
  }

  /** 给一条记录起个便于区分的名字 */
  function recordLabel(rec, i) {
    const candidates = [
      'name', 'company', 'school', 'position', 'title', 'organization',
      'certificate_name', 'language_type', 'trainingName', 'journal',
    ];
    for (const k of candidates) {
      if (!isBlank(rec[k])) return i + 1 + '. ' + String(rec[k]).slice(0, 20);
    }
    return '记录 ' + (i + 1);
  }

  function renderList() {
    if (!ui || !state.schema) return;
    const q = norm(state.query);
    const frag = document.createDocumentFragment();
    const rendered = [];
    let total = 0;

    for (const group of state.schema.groups) {
      const records = getRecords(group);
      if (!records.length) continue;

      // 每条记录单独算一遍要显示的字段（多条记录全部铺开，不再用下拉切换）
      const blocks = [];
      records.forEach((rec, ri) => {
        const items = [];
        for (const field of group.fields) {
          if (field.virtual) continue;                     // 自动计算字段没有存储值，跳过
          const raw = rec[field.key];
          const text = isBlank(raw) ? '' : String(raw);
          // 「有值」模式下只显示有内容的字段 —— 但自定义字段例外：
          // 它是用户主动加的，藏起来会让人以为没加上
          if (!state.showEmpty && !text && !String(field.key || '').startsWith('c_')) continue;
          if (q) {
            const hay = norm(field.name) + norm(field.comment) + norm(text);
            if (!hay.includes(q)) continue;
          }

          // 「起止时间」这种一个键里装两个日期的，拆成两个标签
          const parts = isRangeField(field) ? splitDateRange(text) : null;
          if (parts) {
            items.push({ field, text: parts[0], part: 'start' });
            items.push({ field, text: parts[1], part: 'end' });
          } else if (isRangeField(field) && !text) {
            // 区间字段即使是空的也拆成两个，保持标签命名一致
            items.push({ field, text: '', part: 'start' });
            items.push({ field, text: '', part: 'end' });
          } else {
            items.push({ field, text, part: null });
          }
        }
        if (items.length) blocks.push({ ri, rec, items });
      });
      if (!blocks.length) continue;

      const blockTotal = blocks.reduce((n, b) => n + b.items.length, 0);
      total += blockTotal;
      rendered.push({
        key: group.key,
        name: group.name,
        count: blockTotal,
        records: records.length,
      });

      const sec = document.createElement('section');
      sec.className = 'af-group';
      sec.dataset.group = group.key;

      const title = document.createElement('div');
      title.className = 'af-gtitle';
      title.innerHTML = '<span class="af-gname"></span><span class="af-gcnt"></span>';
      title.querySelector('.af-gname').textContent = group.name;
      title.querySelector('.af-gcnt').textContent =
        records.length > 1 ? records.length + ' 条 · ' + blockTotal + ' 项' : String(blockTotal);
      sec.appendChild(title);

      // 多条记录时，每条都有自己的小标题 + 自己的标签行，全部直接展示
      const multi = group.type === 'collection' && records.length > 1;

      for (const block of blocks) {
        if (multi) {
          const sub = document.createElement('div');
          sub.className = 'af-rec-title';
          sub.dataset.record = String(block.ri);
          sub.textContent = recordLabel(block.rec, block.ri);
          sec.appendChild(sub);
        }

        // 字段用「标签」横向换行排列，一屏能看几十个
        const chips = document.createElement('div');
        chips.className = 'af-chips';

        for (const { field, text, part } of block.items) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'af-item' + (text ? '' : ' is-empty');
          btn.dataset.group = group.key;
          btn.dataset.record = String(block.ri);
          btn.dataset.key = field.key;
          if (part) btn.dataset.part = part;

          const lb = document.createElement('span');
          lb.className = 'af-label';
          lb.textContent = part
            ? (field.name || field.key) + (part === 'start' ? '（开始）' : '（结束）')
            : (field.name || field.key);

          // 小圆点：有值才亮，告诉用户哪项能填
          const mark = document.createElement('span');
          mark.className = 'af-mark' + (text ? ' has-value' : '');

          // 内容默认不显示（display:none），只在悬浮浮层里展示
          const vl = document.createElement('span');
          vl.className = 'af-val';
          vl.textContent = text || '—';

          btn.appendChild(lb);
          btn.appendChild(mark);
          btn.appendChild(vl);
          chips.appendChild(btn);
        }

        sec.appendChild(chips);
      }

      frag.appendChild(sec);
    }

    ui.list.textContent = '';
    if (!total) {
      const empty = document.createElement('div');
      empty.className = 'af-nothing';
      empty.textContent = state.query ? '没有匹配的字段' : '还没有简历数据 · 关掉侧边栏，点工具栏图标的「选项」录入或导入';
      ui.list.appendChild(empty);
    } else {
      ui.list.appendChild(frag);
    }
    ui.count.textContent = '共 ' + total + ' 项';
    renderNav(rendered);
  }

  // ---------------------------------------------------------------- 左侧模块导航
  function renderNav(rendered) {
    if (!ui || !ui.nav) return;
    ui.nav.textContent = '';
    if (!rendered.length) return;

    rendered.forEach((g, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'af-nav-item' + (i === 0 ? ' is-active' : '');
      b.dataset.group = g.key;
      b.textContent = g.name;
      b.addEventListener('click', () => scrollToGroup(g.key));
      ui.nav.appendChild(b);
    });

    // 切到顶部
    ui.list.scrollTop = 0;
  }

  function scrollToGroup(key) {
    const sec = ui.list.querySelector('section.af-group[data-group="' + key + '"]');
    if (!sec) return;
    const top =
      sec.getBoundingClientRect().top -
      ui.list.getBoundingClientRect().top +
      ui.list.scrollTop;
    ui.list.scrollTo({ top: Math.max(0, top - 2), behavior: 'smooth' });
    ui.nav.querySelectorAll('.af-nav-item').forEach((n) => {
      n.classList.toggle('is-active', n.dataset.group === key);
    });
  }

  /** 滚动时高亮左侧对应的模块 */
  function syncNavActive() {
    if (!ui || !ui.nav) return;
    const items = ui.nav.querySelectorAll('.af-nav-item');
    if (!items.length) return;

    const listTop = ui.list.getBoundingClientRect().top;
    const secs = Array.from(ui.list.querySelectorAll('section.af-group'));
    let activeKey = secs.length ? secs[0].dataset.group : null;
    for (const s of secs) {
      if (s.getBoundingClientRect().top - listTop <= 10) activeKey = s.dataset.group;
    }
    items.forEach((n) => n.classList.toggle('is-active', n.dataset.group === activeKey));
  }

  // ---------------------------------------------------------------- 悬浮看内容
  function ensureTip() {
    if (!shadow) return null;
    if (ui && ui.tip) return ui.tip;

    let tip = shadow.querySelector('.af-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.className = 'af-tip';
      shadow.appendChild(tip);
    }
    if (ui) ui.tip = tip;
    return tip;
  }

  function showTip(btn) {
    const tip = ensureTip();
    if (!tip) return;

    const valEl = btn.querySelector('.af-val');
    const text = valEl ? String(valEl.textContent || '') : '';
    const isEmpty = !text || text === '—';

    tip.textContent = isEmpty ? '（简历里这项是空的）' : text;
    tip.classList.toggle('is-empty', isEmpty);
    tip.classList.add('is-show');

    // 先上屏再量尺寸，避免读到 0
    const r = btn.getBoundingClientRect();
    const tw = tip.offsetWidth;
    const th = tip.offsetHeight;

    let left = r.right + 10;
    if (left + tw > window.innerWidth - 8) left = Math.max(8, r.left - tw - 10);
    let top = r.top + r.height / 2 - th / 2;
    top = Math.min(Math.max(8, top), window.innerHeight - th - 8);

    tip.style.left = left + 'px';
    tip.style.top = top + 'px';
  }

  function hideTip() {
    const tip = (ui && ui.tip) || (shadow && shadow.querySelector('.af-tip'));
    if (tip) tip.classList.remove('is-show');
  }

  function syncToolButtons() {
    if (!ui) return;
    ui.mode.textContent = state.mode === 'append' ? '追加' : '覆盖';
    ui.mode.classList.toggle('is-on', state.mode === 'append');
    ui.empty.textContent = state.showEmpty ? '全部' : '有值';
    ui.empty.classList.toggle('is-on', !state.showEmpty);
  }

  function toggleMode() {
    state.mode = state.mode === 'append' ? 'overwrite' : 'append';
    chrome.storage.local.set({ mode: state.mode });
    syncToolButtons();
    flash(state.mode === 'append' ? '追加模式：不覆盖输入框原有内容' : '覆盖模式：直接替换输入框原有内容');
  }

  function toggleShowEmpty() {
    state.showEmpty = !state.showEmpty;
    chrome.storage.local.set({ showEmpty: state.showEmpty });
    syncToolButtons();
    renderList();
  }

  // ---------------------------------------------------------------- 开关侧边栏
  async function togglePanel(force) {
    const next = typeof force === 'boolean' ? force : !state.open;

    // 关闭走同步路径：调用后立刻收起（按钮/Esc 都依赖这个）
    if (!next) {
      state.open = false;
      setOpen(false);
      disarm();
      return;
    }

    await ensureHost();
    ensureBall();
    ensurePanel();
    state.open = true;
    setOpen(true);
  }

  function setOpen(open) {
    const ball = shadow && shadow.querySelector('.af-ball');

    if (!ui) {
      if (ball) ball.style.display = open ? 'none' : '';
      return;
    }

    ui.root.classList.toggle('is-open', open);
    if (ball) ball.classList.toggle('is-hidden', open);
    if (!open) hideTip();

    if (open) {
      // 先上屏再校正尺寸，否则量不到实际位置
      applySize();
      applyPosition();
      requestAnimationFrame(() => applySize());
      // 打开时重新读一次数据，方便在选项页改完数据后立刻生效
      refreshData().catch(() => {});
    }
  }

  async function refreshData() {
    await loadData();
    syncToolButtons();   // 外部（选项页/编辑器）改过设置时，按钮文案也要跟着更新
    renderList();
  }

  // ---------------------------------------------------------------- 取点模式
  function onListClick(e) {
    const btn = e.target.closest('.af-item');
    if (!btn) return;

    const group = state.schema.groups.find((g) => g.key === btn.dataset.group);
    if (!group) return;
    const field = group.fields.find((f) => f.key === btn.dataset.key);
    if (!field) return;

    const records = getRecords(group);
    const rec = records[Number(btn.dataset.record)] || {};
    const value = rec[field.key];
    const part = btn.dataset.part || null;

    // 双击 = 复制。注意：双击的第一下已经触发过"选中"了，
    // 所以这里必须先 disarm，否则复制完还停在"等你点输入框"的状态。
    if (e.detail >= 2) {
      disarm();
      const shown = btn.querySelector('.af-val');
      const t = shown ? String(shown.textContent || '') : '';
      copyText(t && t !== '—' ? t : String(value == null ? '' : value));
      return;
    }

    // 再点一次同一个标签 = 取消选中
    if (state.armed && btn.classList.contains('is-armed')) {
      disarm();
      flash('已取消选中');
      return;
    }

    if (isBlank(value)) {
      flash('「' + (field.name || field.key) + '」在简历里是空的，先去选项页补上');
      return;
    }

    arm(field, String(value), btn, part);
  }

  function arm(field, value, btn, part) {
    disarm();

    ui.list.querySelectorAll('.af-item.is-armed').forEach((n) => n.classList.remove('is-armed'));
    btn.classList.add('is-armed');

    const suffix = part ? (part === 'start' ? '（开始）' : '（结束）') : '';

    state.armed = {
      value: String(value),
      part: part || null,
      label: (field.name || field.key) + suffix,
      inputType: field.inputType || '',
      options: field.options || [],
    };

    ui.statusText.textContent = '已选「' + state.armed.label + '」→ 请点网页上的目标控件';
    ui.status.classList.add('is-armed');

    window.addEventListener('click', onPickClick, true);
    window.addEventListener('mousemove', onPickHover, true);
    window.addEventListener('keydown', onPickKey, true);

    // 同源 iframe（TinyMCE 等）里的事件不会冒泡上来，得单独挂
    attachFramePick();

    // 闲置保护：长时间没操作自动退出，避免一直挂着取点模式
    resetIdleTimer();
  }

  function disarm() {
    state.armed = null;
    state.hoverEl = null;
    if (ui) {
      ui.list.querySelectorAll('.af-item.is-armed').forEach((n) => n.classList.remove('is-armed'));
      ui.statusText.textContent = '第一步：点右侧字段；第二步：点网页上的输入框';
      ui.status.classList.remove('is-armed');
    }
    stopIdleTimer();
    document.documentElement.style.cursor = '';
    clearHighlight();
    detachFramePick();
    window.removeEventListener('click', onPickClick, true);
    window.removeEventListener('mousemove', onPickHover, true);
    window.removeEventListener('keydown', onPickKey, true);
  }

  /* ================================================================
   * 同源 iframe 里的编辑器（典型：TinyMCE 的 mce_xxx_ifr）
   * iframe 内部的事件不会冒泡到主文档，所以必须单独在它的 document 上挂监听。
   * ================================================================ */

  function sameOriginFrames() {
    const out = [];
    for (const f of document.querySelectorAll('iframe')) {
      try {
        const doc = f.contentDocument;
        if (doc && doc.body) out.push({ el: f, doc });
      } catch (_) {
        /* 跳域 iframe，碰不到 */
      }
    }
    return out;
  }

  /** 找出这个 iframe 对应的 TinyMCE 实例 */
  function tinymceEditorFor(frameEl, doc) {
    const wins = [];
    try { if (doc && doc.defaultView) wins.push(doc.defaultView); } catch (_) {}
    wins.push(window);

    for (const w of wins) {
      let tm = null;
      try { tm = w.tinymce; } catch (_) { tm = null; }
      if (!tm || !tm.editors) continue;

      const list = Array.isArray(tm.editors) ? tm.editors : Object.values(tm.editors);
      const hit = list.find(
        (e) => e && (e.iframeElement === frameEl || (typeof e.getDoc === 'function' && e.getDoc() === doc))
      );
      if (hit) return hit;
    }
    return null;
  }

  function escapeHtmlText(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/\n/g, '<br>');
  }

  /** 往 iframe 里的编辑器写入 */
  async function fillInFrame(frameEl, doc, value) {
    const probe = String(value).replace(/\s+/g, '').slice(0, 6);

    // ① TinyMCE：直接用它自己的 API，最可靠
    const ed = tinymceEditorFor(frameEl, doc);
    if (ed && typeof ed.setContent === 'function') {
      try {
        if (ed.mode && typeof ed.mode.get === 'function' && ed.mode.get() === 'readonly') {
          try { ed.mode.set('design'); } catch (_) {}
        }
        ed.setContent(escapeHtmlText(value));
        try { ed.save && ed.save(); } catch (_) {}
        try { ed.fire && ed.fire('change', {}); } catch (_) {}
        try { ed.nodeChanged && ed.nodeChanged(); } catch (_) {}

        const text = String((ed.getContent && ed.getContent({ format: 'text' })) || '');
        if (!probe || text.replace(/\s+/g, '').includes(probe)) {
          return { ok: true, actual: text.slice(0, 40), via: 'tinymce' };
        }
        return { ok: false, msg: 'TinyMCE 写入后内容与预期不一致' };
      } catch (e) {
        return { ok: false, msg: 'TinyMCE 写入出错：' + (e && e.message ? e.message : e) };
      }
    }

    // ② 普通富文本 / 输入框（用 iframe 自己的 window 上的原型和构造器）
    const win = doc.defaultView || window;
    const el =
      doc.querySelector('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]') ||
      doc.querySelector('textarea') ||
      doc.querySelector('input[type="text"]') ||
      doc.body;

    if (!el) return { ok: false, msg: 'iframe 里没找到可填的控件' };

    if (el.isContentEditable) {
      try {
        el.focus();
        const sel = win.getSelection();
        const range = doc.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        let done = false;
        try { done = doc.execCommand('insertText', false, value); } catch (_) { done = false; }
        if (!done) el.textContent = value;
        el.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
        el.dispatchEvent(new win.Event('change', { bubbles: true }));
        return { ok: true, actual: String(el.textContent || '').slice(0, 40), via: 'frame-contenteditable' };
      } catch (e) {
        return { ok: false, msg: 'iframe 富文本写入出错：' + (e && e.message ? e.message : e) };
      }
    }

    const proto =
      el.tagName === 'TEXTAREA' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    el.dispatchEvent(new win.Event('change', { bubbles: true }));
    return { ok: el.value === value, actual: el.value, via: 'frame-input' };
  }

  /** 给所有同源 iframe 挂上取点监听 */
  function attachFramePick() {
    detachFramePick();

    const frames = sameOriginFrames();
    if (!frames.length) return;

    state.frameHooks = frames.map(({ el, doc }) => {
      const onClick = (ev) => {
        if (!state.armed || clickDepth > 0) return;

        // iframe 里点的如果不是编辑区（比如编辑器工具栏上的按钮）→ 放行
        const t = ev.target;
        const isEditable =
          !!t &&
          (t.isContentEditable ||
            (t.closest &&
              t.closest(
                'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
              )));

        if (!isEditable) {
          resetIdleTimer();
          hintNotTarget();
          return;
        }

        ev.preventDefault();
        ev.stopPropagation();

        const armed = state.armed;
        const rawValue = armed.value;
        const parts = splitDateRange(rawValue);
        const value = armed.part && parts ? parts[armed.part === 'start' ? 0 : 1] : rawValue;

        disarm();

        state.filling = true;
        fillInFrame(el, doc, value)
          .then((r) => {
            if (r && r.ok) {
              flash('已填入「' + armed.label + '」→ ' + truncate(r.actual || '', 20));
            } else {
              flash((r && r.msg) || 'iframe 里没能填进去');
            }
          })
          .catch((e) => flash('iframe 写入出错：' + (e && e.message ? e.message : e)))
          .finally(() => { state.filling = false; });
      };

      // 顺便做个简单的高亮
      const onOver = (ev) => {
        if (!state.armed) return;
        const t = ev.target;
        if (!t || !t.style) return;
        try {
          t.dataset.afOutline = t.style.outline || '';
          t.style.outline = '2px dashed #3b82f6';
        } catch (_) {}
      };
      const onOut = (ev) => {
        const t = ev.target;
        try {
          if (t && t.dataset && t.dataset.afOutline !== undefined) {
            t.style.outline = t.dataset.afOutline;
            delete t.dataset.afOutline;
          }
        } catch (_) {}
      };

      // 焦点在 iframe 里时，Esc 事件也不会传到主文档，这里要单独接一份
      const onKey = (ev) => {
        if (!state.armed) return;
        if (ev.key === 'Escape') {
          ev.preventDefault();
          ev.stopPropagation();
          disarm();
          flash('已取消选中');
        } else {
          resetIdleTimer();
        }
      };

      try {
        doc.addEventListener('click', onClick, true);
        doc.addEventListener('mouseover', onOver, true);
        doc.addEventListener('mouseout', onOut, true);
        doc.addEventListener('keydown', onKey, true);
      } catch (_) {}

      return { doc, onClick, onOver, onOut, onKey };
    });
  }

  function detachFramePick() {
    (state.frameHooks || []).forEach((h) => {
      try { h.doc.removeEventListener('click', h.onClick, true); } catch (_) {}
      try { h.doc.removeEventListener('mouseover', h.onOver, true); } catch (_) {}
      try { h.doc.removeEventListener('mouseout', h.onOut, true); } catch (_) {}
      try { h.doc.removeEventListener('keydown', h.onKey, true); } catch (_) {}
    });
    state.frameHooks = [];
  }

  function onPickKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      disarm();
      flash('已取消选中');
      return;
    }
    resetIdleTimer();
  }

  /* ---------------- 取点模式的闲置保护 & 非目标点击提示 ---------------- */

  const DEFAULT_IDLE_MS = 60000;
  let idleTimer = null;
  let hintAt = 0;

  function idleMs() {
    const v = Number(state.idleMs);
    return Number.isFinite(v) && v > 0 ? v : DEFAULT_IDLE_MS;
  }

  function resetIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = null;
    if (!state.armed) return;

    idleTimer = setTimeout(() => {
      idleTimer = null;
      if (!state.armed) return;
      disarm();
      flash('取点模式已超时取消（' + Math.round(idleMs() / 1000) + ' 秒无操作）');
    }, idleMs());
  }

  function stopIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = null;
  }

  /** 点到非可填控件时的轻提示（限流，不刷屏） */
  function hintNotTarget() {
    const now = Date.now();
    if (now - hintAt < 1500) return;
    hintAt = now;
    const label = state.armed ? state.armed.label : '';
    flash('这里不是输入框（已选「' + label + '」）· 按 Esc 取消');
  }

  function onPickHover(e) {
    if (!state.armed) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (path.some((n) => n === hostEl)) return;

    const el = resolveTarget(e.target);
    if (el === state.hoverEl) return;
    clearHighlight();
    state.hoverEl = el;
    if (el) {
      el.classList.add('af-hover-target');
      resetIdleTimer();   // 正在找靶子，重置闲置计时
    }
  }

  function clearHighlight() {
    if (state.hoverEl) {
      state.hoverEl.classList.remove('af-hover-target');
      state.hoverEl = null;
    }
    document.querySelectorAll('.af-hover-target, .af-done-target').forEach((n) => {
      n.classList.remove('af-hover-target');
    });
  }

  async function onPickClick(e) {
    if (!state.armed) return;

    // 正在派发我们自己的合成点击（打开面板、点候选…），不要当成用户点击
    if (clickDepth > 0) return;

    // 点在侧边栏自身上就不处理
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (path.some((n) => n === hostEl)) return;

    const target = resolveTarget(e.target);

    // 【关键】点到的不是可填控件 → 完全不拦截。
    // 页面上的按钮、链接、tab、展开箭头都要能正常响应。
    if (!target) {
      resetIdleTimer();
      hintNotTarget();
      return;
    }

    // 确认是可填控件，才拦截这一次点击
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    const armed = state.armed;
    disarm();

    let result;
    state.filling = true;
    try {
      result = await fill(target, armed);
    } catch (err) {
      result = { ok: false, msg: '写入出错：' + (err && err.message ? err.message : err) };
    } finally {
      state.filling = false;
    }

    if (result && result.ok) {
      target.classList.add('af-done-target');
      setTimeout(() => target.classList.remove('af-done-target'), 1600);
      flash('已填入「' + armed.label + '」' + (result.actual ? '→ ' + truncate(result.actual, 24) : ''));

      // 有站点会在几百毫秒后用自己的状态把值改回去，延迟复查一下，不给假成功
      if (result.verifyLate) {
        const { el, expect } = result.verifyLate;
        setTimeout(() => {
          try {
            const now = String(el.value == null ? '' : el.value);
            if (now !== String(expect)) {
              flash('⚠️ 值被页面改回去了（现在长度 ' + now.length + '），建议双击字段复制后手动粘贴');
            }
          } catch (_) { /* 元素可能已不在 */ }
        }, 320);
      }
    } else {
      flash(
        ((result && result.msg) || '没填进去，可能需要手动处理这个控件') +
        '（' + describeTarget(target) + '）'
      );
    }
  }

  /** 从点击目标回溯到真正要写入的控件 */
  function resolveTarget(node) {
    if (!(node instanceof Element)) return null;

    // 1) 本身就是可填控件
    if (node.matches(FILLABLE_SEL) && !isSkippedInput(node)) return node;

    // 2) 祖先里有可填控件（点到 label / 图标等）
    const up = node.closest(FILLABLE_SEL);
    if (up && !isSkippedInput(up)) return up;

    // 3) 自定义下拉：点到的是外层容器，往里找 input
    const wrap = node.closest('.el-select, .ant-select, .ivu-select, [class*="select"], [class*="picker"]');
    if (wrap) {
      const inner = wrap.querySelector('input, textarea');
      if (inner && !isSkippedInput(inner)) return inner;
      return wrap; // 没有 input 的纯 div 下拉，交给 fill() 走自定义分支
    }

    // 4) 点到 <label> 时，按它关联的控件算
    const lb = node.closest('label');
    if (lb && lb.control && !isSkippedInput(lb.control) && lb.control.matches(FILLABLE_SEL)) {
      return lb.control;
    }

    // 5) ARIA 角色的输入控件
    const role = node.getAttribute && node.getAttribute('role');
    if (role === 'textbox' || role === 'combobox' || role === 'searchbox') return node;

    return null;
  }

  function isSkippedInput(el) {
    if (el.tagName !== 'INPUT') return false;
    const t = (el.getAttribute('type') || 'text').toLowerCase();
    return SKIP_INPUT_TYPES.has(t);
  }

  // ---------------------------------------------------------------- 写入执行器
  async function fill(el, armed) {
    if (!el) return { ok: false, msg: '目标控件不存在' };

    const rawValue = armed.value;

    // 起止时间这种"一个键两个值"的字段：点了「开始」/「结束」就只取对应的那一半
    const rangeParts = splitDateRange(rawValue);
    const partValue =
      armed.part && rangeParts ? rangeParts[armed.part === 'start' ? 0 : 1] : null;
    const value = partValue || rawValue;

    // 只读控件：先试着解锁，不行就让上层提示
    if (el.tagName === 'SELECT') return fillNativeSelect(el, value, armed);

    if (el.isContentEditable) return fillContentEditable(el, value);

    const type = el.tagName === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : '';

    // 原生日期 / 月份输入框：按控件类型决定格式（YYYY-MM-DD 进月份框会自动截成 YYYY-MM）
    if (type === 'date') return fillNativeDate(el, value, 'date');
    if (type === 'month') return fillNativeDate(el, value, 'month');

    // 日期区间（起止两个框联动）——必须在普通日期之前判断；这里用完整区间值
    const rangeWrap = el.closest ? el.closest(RANGE_WRAPPER_SELS) : null;
    if (rangeWrap) {
      const r = await fillDateRange(el, rawValue, rangeWrap);
      if (r) return r;
    }

    // 级联选择器（省市区）
    const cascaderWrap = el.closest ? el.closest('.el-cascader, .ant-cascader, .ivu-cascader') : null;
    if (cascaderWrap) {
      const r = await fillCascader(el, value, cascaderWrap);
      if (r) return r;
    }

    // 自定义日期控件（Element / Ant / iView 的 DatePicker），或目标字段本身就是日期字段
    const dateWrap = el.closest ? el.closest(DATE_WRAPPER_SELS) : null;
    const isDateField = armed.inputType === 'date' || armed.inputType === 'month';
    if (dateWrap || isDateField) {
      const r = await fillDateControl(el, value, armed);
      if (r) return r;
    }

    // 自定义下拉：input 只读 or 明显是 select 容器
    const isSelectish =
      el.readOnly ||
      !!el.closest('.el-select, .ant-select, .ivu-select, [class*="select"]');

    if (isSelectish) {
      const r = await tryCustomDropdown(el, value, armed);
      if (r) return r;
      // 下拉没成功，如果输入框可写就退化成文本写入
      if (!el.readOnly) return fillText(el, value);
      return { ok: false, msg: '下拉没找到对应选项（' + truncate(value, 16) + '）' };
    }

    return fillText(el, value);
  }

  /** 用原生 setter 写入，绕过 React / Vue 的受控组件拦截 */
  function setNativeValue(el, value) {
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(el, value);
    else el.value = value;
  }

  function fillText(el, value) {
    const cur = String(el.value == null ? '' : el.value);
    let next = value;

    if (state.mode === 'append' && cur && cur !== value) {
      // 追加模式：原有内容后面接上，不重复追加同一段
      if (!cur.includes(value)) next = cur + value;
      else next = cur;
    }

    el.focus();
    setNativeValue(el, next);
    try { el.setAttribute('value', next); } catch (_) {}
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));

    if (String(el.value) === String(next)) {
      return { ok: true, actual: el.value, verifyLate: { el, expect: next } };
    }

    // 站点把值改回去了（或截断了）→ 再试一次“模拟输入”
    try {
      el.focus();
      if (typeof el.select === 'function') el.select();
      if (document.execCommand('insertText', false, next)) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        if (String(el.value) === String(next)) {
          return { ok: true, actual: el.value, via: 'insertText', verifyLate: { el, expect: next } };
        }
      }
    } catch (_) { /* 不支持就算了 */ }

    const got = String(el.value == null ? '' : el.value);
    return {
      ok: false,
      actual: got,
      msg: '写入后被页面改回去了（当前长度 ' + got.length + '，maxlength=' +
        (el.getAttribute ? (el.getAttribute('maxlength') || '无') : '?') + '）',
    };
  }

  function fillContentEditable(el, value) {
    el.focus();

    const selectAll = () => {
      try {
        const sel = window.getSelection();
        if (!sel) return false;
        const range = document.createRange();
        range.selectNodeContents(el);
        sel.removeAllRanges();
        sel.addRange(range);
        return true;
      } catch (_) {
        return false;
      }
    };

    // 用首几个字符判断到底填进去了没有
    const probe = String(value).replace(/\s+/g, '').slice(0, 6);
    const plainText = () => String(el.textContent || '').replace(/\s+/g, '');

    // ① 先试合成 paste：ProseMirror / Slate / Quill / wangEditor 这类富文本都监听 paste
    try {
      selectAll();
      const dt = new DataTransfer();
      dt.setData('text/plain', value);
      try {
        dt.setData('text/html', String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
          .replace(/>/g, '&gt;').replace(/\n/g, '<br>'));
      } catch (_) { /* 有的环境不支持 text/html */ }
      el.dispatchEvent(
        new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })
      );
      if (probe && plainText().includes(probe)) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, actual: el.textContent, via: 'paste' };
      }
    } catch (_) {
      /* 不支持合成 paste 就往下走 */
    }

    // ② execCommand('insertText')
    selectAll();
    let ok = false;
    try {
      ok = document.execCommand('insertText', false, value);
    } catch (_) {
      ok = false;
    }
    if (ok && plainText()) {
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, actual: el.textContent, via: 'insertText' };
    }

    // ③ execCommand('insertHTML')，部分编辑器只认这个
    try {
      selectAll();
      const html = String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;')
        .replace(/>/g, '&gt;').replace(/\n/g, '<br>');
      if (document.execCommand('insertHTML', false, html) && plainText().includes(probe || '')) {
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, actual: el.textContent, via: 'insertHTML' };
      }
    } catch (_) { /* 继续 */ }

    // ③ 最后直接改文本
    el.textContent = value;
    el.dispatchEvent(new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { ok: true, actual: el.textContent, via: 'textContent' };
  }

  function fillNativeSelect(el, value, armed) {
    const want = norm(value);
    const opts = Array.from(el.options);

    let hit =
      opts.find((o) => norm(o.textContent) === want) ||
      opts.find((o) => norm(o.value) === want) ||
      opts.find((o) => norm(o.textContent).includes(want)) ||
      opts.find((o) => want.includes(norm(o.textContent)) && norm(o.textContent).length >= 2);

    if (!hit) {
      return { ok: false, msg: '下拉里没有「' + truncate(value, 16) + '」这个选项' };
    }

    el.focus();
    el.value = hit.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));

    return { ok: true, actual: hit.textContent.trim() };
  }

  /** 从 "2019-09-01 - 2021-07-01" / "2018-09-01" / "2019年9月" 里抽出年月日 */
  function parseDateParts(value) {
    const s = String(value);
    const m = s.match(/(\d{4})\s*[-/年.]\s*(\d{1,2})?\s*[-/月.]?\s*(\d{1,2})?/);
    if (!m) {
      const onlyYear = s.match(/(\d{4})/);
      if (!onlyYear) return null;
      // 只有一个年份，没有月日
      return { y: onlyYear[1], m: '01', d: '01', hasMonth: false, hasDay: false };
    }
    const pad = (n) => String(n || 1).padStart(2, '0');
    return {
      y: m[1],
      m: pad(m[2]),
      d: pad(m[3]),
      hasMonth: !!m[2],
      hasDay: !!m[3],
    };
  }

  /** 把带 DD 的格式模板压成"只到月份"的模板 */
  function monthOnlyPattern(pattern) {
    if (/年/.test(pattern)) return 'YYYY年MM月';
    const m = pattern.match(/^YYYY(.{0,1})MM/);
    return m ? 'YYYY' + (m[1] || '-') + 'MM' : 'YYYY-MM';
  }

  function fillNativeDate(el, value, kind) {
    const p = parseDateParts(value);
    if (!p) return { ok: false, msg: '这个值不像日期：' + truncate(value, 16) };

    const next = kind === 'month' ? p.y + '-' + p.m : p.y + '-' + p.m + '-' + p.d;
    el.focus();
    setNativeValue(el, next);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();

    const ok = el.value === next;
    return { ok, actual: el.value, msg: ok ? '' : '日期框拒绝了 ' + next };
  }

  /* ------------------------------------------ 日期格式自适应（YYYY-MM-DD ↔ YYYY-MM 等） */

  /**
   * 猜测目标控件想要的日期格式。
   * 优先级：input[type] > placeholder > 就近的文字提示；默认 YYYY-MM-DD
   */
  function guessDatePattern(el) {
    const type = (el.getAttribute && el.getAttribute('type') || '').toLowerCase();
    if (type === 'month') return 'YYYY-MM';
    if (type === 'date') return 'YYYY-MM-DD';

    const hints = [
      el.getAttribute && el.getAttribute('placeholder'),
      el.getAttribute && el.getAttribute('aria-label'),
      el.getAttribute && el.getAttribute('title'),
      el.id,
      el.name,
    ].filter(Boolean).join(' ');

    if (!hints) return 'YYYY-MM-DD';

    // 从提示里抠出精确模板，例如"YYYY年MM月"、"yyyy/mm/dd"
    const m = hints.match(/([Yy]{4})\s*([-\/.年])?\s*([Mm]{2})\s*([-\/.月])?\s*([Dd]{2})?\s*(日)?/);
    if (m) {
      const yTok = m[1].toUpperCase();
      const mTok = m[3].toUpperCase();
      const dTok = m[5] ? m[5].toUpperCase() : '';
      const sep1 = m[2] || '-';
      const sep2 = m[4] || (dTok ? sep1 : '');
      let pat = yTok + sep1 + mTok;
      if (dTok) pat += sep2 + dTok + (m[6] || '');
      else pat += sep2;
      return pat;
    }

    // 没有精确模板时按是否出现"日"判断
    const hasDay = /[Dd]{2}|日/.test(hints);
    const hasMonth = /[Mm]{2}|月/.test(hints);
    const cn = /[年月]/.test(hints);
    if (hasMonth && !hasDay) return cn ? 'YYYY年MM月' : 'YYYY-MM';
    return 'YYYY-MM-DD';
  }

  function formatDate(parts, pattern) {
    return pattern
      .replace(/YYYY/g, parts.y)
      .replace(/MM/g, parts.m)
      .replace(/DD/g, parts.d);
  }

  /** 判断某个已写入的文本是否"年份和月份都对"（允许格式不同） */
  function dateValueMatches(text, parts) {
    const s = String(text || '');
    const hit = s.match(/(\d{4})\D{0,2}(\d{1,2})/);
    if (!hit) return false;
    return hit[1] === parts.y && Number(hit[2]) === Number(parts.m);
  }

  /** 可见的日期面板单元 */
  function visibleDateCells() {
    return Array.from(document.querySelectorAll(DATE_CELL_SELS))
      .filter((n) => n.offsetParent !== null)
      .map((n) => ({
        el: n,
        text: String(n.textContent || '').trim(),
        tableCls: String((n.closest('table') || {}).className || ''),
      }))
      .filter((x) => /\d/.test(x.text));
  }

  /**
   * 填写自定义日期控件：
   *   1. 输入框可编辑 → 按目标格式输入 + 回车 + 失焦（Element / Ant 支持这种方式）
   *   2. 只读 → 点开面板，按年份/月份/日找到对应格子点掉
   *   3. 都不行 → 硬写文本，至少框里能看到值
   */
  async function fillDateControl(el, value, armed) {
    const parts = parseDateParts(value);
    if (!parts) return fillText(el, value);   // 不是日期就退化成普通文本

    let pattern = guessDatePattern(el);
    // 简历里只写了"2027-07"这种年月，就不要自作主张补成 2027-07-01
    if (!parts.hasDay && pattern.includes('DD')) pattern = monthOnlyPattern(pattern);
    const text = formatDate(parts, pattern);
    const hasWrapper = !!(el.closest && el.closest(DATE_WRAPPER_SELS));

    if (!el.readOnly) {
      el.focus();
      setNativeValue(el, '');
      el.dispatchEvent(new Event('input', { bubbles: true }));
      setNativeValue(el, text);
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      await sleep(140);
      // 站点可能把输入规范化成别的写法（例如 2019-09-01 → 2019-09），只要年月对就算成功
      if (String(el.value || '').trim() && dateValueMatches(el.value, parts)) {
        return { ok: true, actual: el.value };
      }
    }

    // 只读，或可编辑但站点没接受 → 走面板点选
    // 注意：只有确实包在日期控件容器里才去点面板，
    // 否则对一个普通文本框乱点会把值弄丢，也会误触下一次取点。
    if (hasWrapper) {
      const viaPanel = await pickDateFromPanel(el, parts);
      if (viaPanel) return viaPanel;
    }

    // 兜底：直接写
    el.focus();
    setNativeValue(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    const ok = String(el.value) === text;
    return {
      ok,
      actual: el.value,
      msg: ok ? '' : '这个日期控件没能自动选上，建议双击字段复制后手动粘贴（' + truncate(text, 20) + '）',
    };
  }

  /* ================================================================
   * 日期面板导航
   * 自定义日期控件（Element / Ant）的浮层默认停在"当前月份"，
   * 而简历里的日期可能是好几年前，必须先把年份/月份拨过去再点日。
   * ================================================================ */

  const YEAR_CELL_SEL = '.el-year-table td, .ant-picker-year-panel td';
  const MONTH_CELL_SEL = '.el-month-table td, .ant-picker-month-panel td';
  const DAY_CELL_SEL = '.el-date-table td.available, .ant-picker-date-panel .ant-picker-cell-in-view';
  const PREV_SELS = '.el-date-picker__prev-btn, .ant-picker-header-prev-btn, .ant-picker-header-super-prev-btn';
  const NEXT_SELS = '.el-date-picker__next-btn, .ant-picker-header-next-btn, .ant-picker-header-super-next-btn';

  const PANEL_SEL =
    '.el-picker-panel, .el-picker__popper, .ant-picker-dropdown, .ivu-picker-panel, ' +
    '.el-cascader__dropdown, .ant-cascader__dropdown';

  /**
   * 找"当前这个控件"对应的浮层。
   * 注意：页面上可能同时存在好几个隐藏的面板，不能直接用 document.querySelector
   * 取第一个，否则会去操作别的控件。
   */
  function panelRootFor(wrap) {
    if (!wrap) return null;

    // 1) 面板就在控件内部
    const inside = wrap.querySelector(PANEL_SEL);
    if (inside && inside.offsetParent !== null) return inside;

    // 2) aria-owns / aria-controls 指向的面板（Element / Ant 真实结构）
    const owned =
      wrap.getAttribute &&
      (wrap.getAttribute('aria-owns') ||
        wrap.getAttribute('aria-controls') ||
        wrap.getAttribute('aria-describedby'));
    if (owned) {
      const el = document.getElementById(owned);
      if (el) return el;
    }

    // 3) 与控件同一个父容器、且可见的面板
    // 4) 否则取最后一个可见面板（通常是刚打开的那个）
    const visibles = Array.from(document.querySelectorAll(PANEL_SEL)).filter(
      (n) => n.offsetParent !== null
    );
    if (!visibles.length) return null;
    return (
      visibles.find((n) => n.parentElement === wrap.parentElement) ||
      visibles[visibles.length - 1]
    );
  }

  function cellsIn(scope, sel) {
    const root = scope || document;
    return Array.from(root.querySelectorAll(sel))
      .filter((n) => n.offsetParent !== null)
      .map((n) => ({ el: n, text: String(n.textContent || '').trim() }));
  }

  function numOf(text) {
    const m = String(text).match(/\d{1,4}/);
    return m ? Number(m[0]) : NaN;
  }

  function readShownMonth(scope) {
    const t = String((scope || document).textContent || '');
    const m = t.match(/(\d{1,2})\s*月/);
    return m ? Number(m[1]) : NaN;
  }

  function readShownYear(scope) {
    const t = String((scope || document).textContent || '');
    const m = t.match(/(\d{4})\s*年?/);
    return m ? Number(m[1]) : NaN;
  }

  async function clickCellNumber(scope, sel, want, after) {
    const hit = cellsIn(scope, sel).find((c) => numOf(c.text) === want);
    if (!hit) return false;
    clickLike(hit.el);
    await sleep(after || 180);
    return true;
  }

  /** 把面板拨到目标年份：优先用年份选择表，不行就一个个月/年地翻 */
  async function setPanelYear(scope, year) {
    const root = scope || document;

    if (cellsIn(scope, YEAR_CELL_SEL).length) {
      return clickCellNumber(scope, YEAR_CELL_SEL, year, 220);
    }

    const trigger = root.querySelector('.el-date-picker__header-label, .ant-picker-year-btn');
    if (trigger) {
      clickLike(trigger);
      await sleep(220);
      for (let i = 0; i < 10 && cellsIn(scope, YEAR_CELL_SEL).length; i++) {
        if (await clickCellNumber(scope, YEAR_CELL_SEL, year, 220)) return true;
        const btn = root.querySelector(PREV_SELS) || root.querySelector(NEXT_SELS);
        if (!btn) break;
        clickLike(btn);
        await sleep(150);
      }
    }

    // 兜底：一格格翻（区间选择器没有年份入口时走这条路）
    let shown = readShownYear(scope);
    if (!Number.isFinite(shown)) return false;
    for (let i = 0; i < 80 && shown !== year; i++) {
      const btn = root.querySelector(shown > year ? PREV_SELS : NEXT_SELS);
      if (!btn) return false;
      clickLike(btn);
      await sleep(60);
      shown = readShownYear(scope);
      if (!Number.isFinite(shown)) return false;
    }
    return shown === year;
  }

  async function setPanelMonth(scope, month) {
    const root = scope || document;
    if (cellsIn(scope, MONTH_CELL_SEL).length) {
      return clickCellNumber(scope, MONTH_CELL_SEL, month, 220);
    }
    const labels = root.querySelectorAll('.el-date-picker__header-label');
    const trigger = labels.length >= 2 ? labels[1] : root.querySelector('.ant-picker-month-btn');
    if (!trigger) return false;
    clickLike(trigger);
    await sleep(220);
    if (!cellsIn(scope, MONTH_CELL_SEL).length) return false;
    return clickCellNumber(scope, MONTH_CELL_SEL, month, 220);
  }

  async function pickDayCell(scope, day) {
    return clickCellNumber(scope, DAY_CELL_SEL, day, 220);
  }

  /** 点开日期面板，把年月日拨到目标值并选中 */
  async function pickDateFromPanel(el, parts) {
    const wrap = (el.closest && el.closest(DATE_WRAPPER_SELS)) || el;

    const anyCell = () =>
      cellsIn(document, DAY_CELL_SEL).length ||
      cellsIn(document, MONTH_CELL_SEL).length ||
      cellsIn(document, YEAR_CELL_SEL).length;

    if (!anyCell()) {
      clickLike(wrap);
      for (let i = 0; i < 18 && !anyCell(); i++) await sleep(80);
    }
    if (!anyCell()) return null;

    const root = panelRootFor(wrap) || document;

    // 1. 先拨年份
    await setPanelYear(root, Number(parts.y));

    // 2. 再拨月份（有的控件选完年会直接进月份表，有的回到日表）
    if (cellsIn(root, MONTH_CELL_SEL).length) {
      await clickCellNumber(root, MONTH_CELL_SEL, Number(parts.m), 220);
    } else if (cellsIn(root, DAY_CELL_SEL).length) {
      await setPanelMonth(root, Number(parts.m));
    }

    // 3. 最后点日
    if (cellsIn(root, DAY_CELL_SEL).length) {
      await pickDayCell(root, Number(parts.d));
    }

    await sleep(160);

    const got = String(el.value || '');
    if (!got.trim()) return null;
    if (!got.includes(parts.y) || !dateValueMatches(got, parts)) return null;
    return { ok: true, actual: got };
  }

  /* ================================================================
   * 日期区间（起止两个框联动）
   * ================================================================ */

  /** 从 "2019-09-01 - 2021-07-01" 这类字符串里拆出起止两个日期 */
  function splitRange(value) {
    const s = String(value || '');
    const hits = s.match(/\d{4}\s*[-/.年]\s*\d{1,2}(?:\s*[-/.月]\s*\d{1,2})?/g) || [];
    if (hits.length < 2) return null;
    const a = parseDateParts(hits[0]);
    const b = parseDateParts(hits[1]);
    if (!a || !b) return null;
    return { start: a, end: b };
  }

  /** "2018-09-01 ~ 2022-06-30" → ['2018-09-01', '2022-06-30'] */
  function splitDateRange(text) {
    const s = String(text || '');
    const hits = s.match(/\d{4}\s*[-/.年]\s*\d{1,2}(?:\s*[-/.月]\s*\d{1,2})?/g) || [];
    if (hits.length < 2) return null;
    const clean = (x) => x.replace(/\s+/g, '');
    return [clean(hits[0]), clean(hits[1])];
  }

  /** 这个字段是不是"起止时间 / 区间"型（一个键里装了两个日期） */
  function isRangeField(field) {
    if (!field) return false;
    if (field.inputType === 'readonly') return true;
    if (/date_?range|daterange/i.test(field.key || '')) return true;
    if (/起止|区间|时间段/.test(field.name || '')) return true;
    return false;
  }

  function writeInto(el, text) {
    el.focus();
    setNativeValue(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    setNativeValue(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /** 在某个面板分区里把年月日拨到位并点中（给单面板使用） */
  async function pickInPanelScope(scope, parts) {
    await setPanelYear(scope, Number(parts.y));
    if (cellsIn(scope, MONTH_CELL_SEL).length) {
      await clickCellNumber(scope, MONTH_CELL_SEL, Number(parts.m), 220);
    } else if (cellsIn(scope, DAY_CELL_SEL).length) {
      await setPanelMonth(scope, Number(parts.m));
    }
    if (cellsIn(scope, DAY_CELL_SEL).length) {
      return pickDayCell(scope, Number(parts.d));
    }
    return true;   // 月份级的区间，选完月就算完成
  }

  /**
   * 在区间面板的某一侧里把年月拨到位并点中日期。
   * 关键：面板每翻一页就会重新渲染，所以每一步都要重新查一次 DOM，
   * 不能用一个陈旧的节点引用。
   */
  async function pickRangeSide(root, index, parts) {
    const sideSel = '.el-date-range-picker__content, .ant-picker-date-panel, .ant-picker-panel';
    const sides = () =>
      Array.from(root.querySelectorAll(sideSel)).filter((n) => n.offsetParent !== null);

    const wantY = Number(parts.y);
    const wantM = Number(parts.m);

    for (let i = 0; i < 100; i++) {
      const list = sides();
      const scope = list[index] || list[list.length - 1];
      if (!scope) return false;

      const sy = readShownYear(scope);
      const sm = readShownMonth(scope);
      if (!Number.isFinite(sy) || !Number.isFinite(sm)) return false;
      if (sy === wantY && sm === wantM) break;

      const goPrev = sy > wantY || (sy === wantY && sm > wantM);
      const btn = scope.querySelector(goPrev ? PREV_SELS : NEXT_SELS);
      if (!btn) return false;
      clickLike(btn);
      await sleep(45);
    }

    const list = sides();
    const scope = list[index] || list[list.length - 1];
    if (!scope) return false;
    return clickCellNumber(scope, DAY_CELL_SEL, Number(parts.d), 220);
  }

  async function fillDateRange(el, value, wrap) {
    const range = splitRange(value);
    if (!range) return null;

    const inputs = Array.from(wrap.querySelectorAll('input'));
    const startText = range.start.y + '-' + range.start.m + '-' + range.start.d;
    const endText = range.end.y + '-' + range.end.m + '-' + range.end.d;

    // 1) 两个框都能编辑 → 直接分别写（最稳、最快）
    const editable = inputs.length >= 2 && inputs.every((i) => !i.readOnly && !i.disabled);
    if (editable) {
      writeInto(inputs[0], startText);
      await sleep(80);
      writeInto(inputs[1], endText);
      await sleep(180);
      if (inputs[0].value && inputs[1].value) {
        return { ok: true, actual: inputs[0].value + ' ~ ' + inputs[1].value };
      }
    }

    // 2) 只读 → 点开面板，左表点开始日、右表点结束日
    clickLike(wrap);
    for (let i = 0; i < 18 && !cellsIn(document, DAY_CELL_SEL).length; i++) await sleep(80);

    const root = panelRootFor(wrap);
    if (root) {
      const scopes = () =>
        Array.from(
          root.querySelectorAll('.el-date-range-picker__content, .ant-picker-date-panel')
        ).filter((n) => n.offsetParent !== null);

      if (scopes().length) {
        await pickRangeSide(root, 0, range.start);
        await sleep(180);
        if (scopes().length > 1) await pickRangeSide(root, scopes().length - 1, range.end);
        await sleep(220);
      }
    }

    const got = inputs.map((i) => i.value).join(' ~ ');
    const okLeft = inputs[0] && /\d/.test(inputs[0].value || '');
    const okRight = inputs.length < 2 || /\d/.test((inputs[1].value || ''));
    if (okLeft && okRight) return { ok: true, actual: got };

    // 3) 兜底：硬写两个框
    if (inputs.length >= 2) {
      writeInto(inputs[0], startText);
      writeInto(inputs[1], endText);
      const ok = /\d/.test(inputs[0].value || '') && /\d/.test(inputs[1].value || '');
      return {
        ok,
        actual: inputs.map((i) => i.value).join(' ~ '),
        msg: ok ? '' : '区间选择器没能自动选中，建议双击字段复制后手动粘贴',
      };
    }
    return null;
  }

  /* ================================================================
   * 级联选择器（省/市/区）
   * ================================================================ */

  const CASCADER_NODE_SELS =
    '.el-cascader-node, .ant-cascader-menu-item, .ivu-cascader-menu-item, .el-cascader-menu li';

  function cascaderColumns() {
    return Array.from(
      document.querySelectorAll('.el-cascader-menu, .ant-cascader-menu, .ivu-cascader-menu')
    ).filter((n) => n.offsetParent !== null);
  }

  function lastCascaderNodes() {
    const cols = cascaderColumns();
    if (!cols.length) return [];
    const col = cols[cols.length - 1];
    const seen = new Set();
    return Array.from(col.querySelectorAll(CASCADER_NODE_SELS))
      .filter((n) => n.offsetParent !== null)
      .map((n) => ({ el: n, text: String(n.textContent || '').trim() }))
      .filter((n) => {
        if (!n.text || seen.has(n.text)) return false;
        seen.add(n.text);
        return true;
      });
  }

  /** 去掉"省/市/区/县"后缀，便于"广东深圳南山"这种粘连写法也能匹配 */
  function stripRegionSuffix(t) {
    return String(t).replace(/[省市区县州盟旗]$/, '');
  }

  async function fillCascader(el, value, wrap) {
    const raw = norm(value);
    if (!raw) return null;

    clickLike(wrap.querySelector('input') || wrap);
    for (let i = 0; i < 16 && !cascaderColumns().length; i++) await sleep(80);
    if (!cascaderColumns().length) return null;

    let pos = 0;
    for (let level = 0; level < 8; level++) {
      const nodes = lastCascaderNodes();
      if (!nodes.length) break;

      const rest = raw.slice(pos);
      if (!rest) break;

      const hit =
        nodes.find((n) => {
          const full = norm(n.text);
          return full.length >= 2 && rest.startsWith(full);
        }) ||
        nodes.find((n) => {
          const s = stripRegionSuffix(norm(n.text));
          return s.length >= 2 && rest.startsWith(s);
        }) ||
        nodes.find((n) => {
          const full = norm(n.text);
          return full.length >= 2 && rest.includes(full);
        });

      if (!hit) break;

      clickLike(hit.el);
      await sleep(200);

      const full = norm(hit.text);
      pos += rest.startsWith(full) ? full.length : stripRegionSuffix(full).length;

      if (!cascaderColumns().length) break;   // 浮层收起 = 已选定
    }

    const shown = String(el.value || (wrap.querySelector('input') || {}).value || '');
    if (!shown.trim()) return null;
    return { ok: true, actual: shown };
  }

  // ------------------------------------------------ 自定义下拉（Element / Ant 等）
  async function tryCustomDropdown(el, value, armed) {
    const want = norm(value);
    if (!want) return null;

    // 1. 打开下拉
    const opened = await openDropdown(el);
    if (!opened) return null;

    // 2. 如果是可搜索的输入框，先逐字敲入，触发远端/本地过滤
    if (el.tagName === 'INPUT' && !el.readOnly) {
      await typeSlowly(el, String(value).slice(0, 20));
    }

    // 3. 等候选出现
    let items = await waitForDropdownItems(1400);
    if (!items.length) {
      // 再等等（有些站点是请求后端过滤）
      await sleep(400);
      items = await waitForDropdownItems(800);
    }
    if (!items.length) return null;

    // 4. 选最匹配的一项
    const hit =
      items.find((i) => norm(i.textContent) === want) ||
      items.find((i) => norm(i.textContent).includes(want)) ||
      items.find((i) => want.includes(norm(i.textContent)) && norm(i.textContent).length >= 2);

    if (!hit) return null;

    const text = hit.textContent.trim();
    clickLike(hit);

    // 5. 等浮层收起
    await sleep(140);
    return { ok: true, actual: text };
  }

  /** 当前屏幕上真正可见的下拉候选 */
  function visibleDropdownItems() {
    return Array.from(document.querySelectorAll(DROPDOWN_ITEM_SELS)).filter(
      (n) => n.offsetParent !== null && String(n.textContent || '').trim()
    );
  }

  async function openDropdown(el) {
    const trigger =
      el.closest('.el-select, .ant-select, .ivu-select, .el-cascader, .ant-cascader') || el;

    // 判断依据是「有没有可见候选」，而不是「有没有浮层节点」——
    // 很多站点的浮层一直挂在 DOM 里，只是 display:none。
    clickLike(trigger);
    if (await waitForDropdownItems(400)) return true;

    // 有些实现第一次点击只负责聚焦，需要再点一次才展开
    clickLike(trigger);
    return !!(await waitForDropdownItems(800));
  }

  async function waitForDropdownItems(timeout) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const nodes = visibleDropdownItems();
      if (nodes.length) return nodes;
      await sleep(80);
    }
    return [];
  }

  async function typeSlowly(el, text) {
    el.focus();
    setNativeValue(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true }));
    for (const ch of text) {
      setNativeValue(el, el.value + ch);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: ch }));
      await sleep(25);
    }
    await sleep(200);
  }

  function clickLike(el) {
    const rect = el.getBoundingClientRect();
    const x = rect.left + Math.min(rect.width / 2, 12);
    const y = rect.top + rect.height / 2;
    const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    const seq = [
      new PointerEvent('pointerdown', opts),
      new MouseEvent('mousedown', opts),
      new PointerEvent('pointerup', opts),
      new MouseEvent('mouseup', opts),
      new MouseEvent('click', opts),
    ];
    // 标记"这是插件自己的点击"，避免被下一次取点监听当成用户点击
    clickDepth++;
    try {
      for (const ev of seq) {
        try { el.dispatchEvent(ev); } catch (_) { /* PointerEvent 不支持就跳过 */ }
      }
    } finally {
      clickDepth--;
    }
    // 注意：这里不能再调 el.click()。上面已经派发过一次 click，
    // 再调用一次等于双击，会把刚打开的下拉/日期面板又关掉。
  }

  // ---------------------------------------------------------------- 提示条
  let flashTimer = null;
  /** 提示条：不管侧边栏开没开都能显示（挂在 shadow 根上，fixed 定位） */
  function flash(text) {
    if (!shadow) return;

    let box = shadow.querySelector('.af-toast');
    if (!box) {
      box = document.createElement('div');
      box.className = 'af-toast';
      shadow.appendChild(box);
    }

    box.textContent = text;
    box.classList.add('is-show');

    // 侧边栏开着就贴在面板底部，否则贴屏幕底部
    const panelOpen = !!(ui && ui.root.classList.contains('is-open'));
    const anchor = panelOpen ? ui.root.getBoundingClientRect() : null;
    const cx = anchor ? anchor.left + anchor.width / 2 : window.innerWidth / 2;
    const cy = anchor ? anchor.bottom - 46 : window.innerHeight - 96;
    box.style.left = Math.round(Math.min(Math.max(80, cx), window.innerWidth - 80)) + 'px';
    box.style.top = Math.round(cy) + 'px';

    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => box.classList.remove('is-show'), 2600);
  }

  function truncate(s, n) {
    s = String(s);
    return s.length > n ? s.slice(0, n) + '…' : s;
  }

  /** 给人看的控件描述，填不进去时提示用 */
  function describeTarget(el) {
    if (!el) return '无元素';
    const tag = (el.tagName || '?').toLowerCase();
    const type = el.getAttribute && el.getAttribute('type');
    let cls = '';
    if (typeof el.className === 'string' && el.className.trim()) {
      cls = '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.');
    }
    return tag + (type ? '[' + type + ']' : '') + cls;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      flash('已复制：' + truncate(text, 30));
    } catch (_) {
      flash('复制失败（页面没给剪贴板权限）');
    }
  }

  // ---------------------------------------------------------------- 启动
  // 页面加载时只创建那个悬浮球（一个 40px 圆点 + 一份样式），
  // 侧边栏和简历数据都等到真正点开时才加载，不拖慢页面。
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg && msg.type === 'AF_TOGGLE') {
      togglePanel().catch((e) => console.error('[求职坞] 打开侧边栏失败', e));
      sendResponse({ ok: true });
      return true;
    }
    return false;
  });

  (async function boot() {
    try {
      const local = await chrome.storage.local.get(['ballPos', 'hiddenHosts', 'size']);
      state.ballPos = local.ballPos || null;
      state.hiddenHosts = Array.isArray(local.hiddenHosts) ? local.hiddenHosts : [];
      state.size = local.size || null;

      // 该站点被设为隐藏时，连宿主都不建，页面里一个节点也不多
      if (isBallHidden()) return;

      await ensureHost();
      ensureBall();
    } catch (e) {
      console.error('[求职坞] 悬浮球初始化失败', e);
    }
  })();
})();
