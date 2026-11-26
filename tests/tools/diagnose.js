/* ==========================================================================
 * 简历闪填 · 控件诊断脚本
 * --------------------------------------------------------------------------
 * 用法：
 *   1. 在出问题的那个页面按 F12 打开开发者工具
 *   2. 切到 Console（控制台）
 *   3. 把这个文件的全部内容粘贴进去，回车
 *   4. 然后点一下那个"填不进去"的文本域
 *   5. 把控制台打印出来的内容整段复制给我
 * ========================================================================== */
(function () {
  'use strict';

  console.log('%c[诊断] 已启动，请点一下那个填不进去的控件…', 'color:#2563eb;font-weight:600');

  // 先看一眼页面整体情况（iframe 是重点嫌疑）
  var iframes = Array.prototype.slice.call(document.querySelectorAll('iframe'));
  console.log('[诊断] 本页 iframe 数量:', iframes.length);
  iframes.slice(0, 8).forEach(function (f, i) {
    console.log('  iframe[' + i + '] src =', f.getAttribute('src') || '(无)',
      ' id=' + (f.id || '-'), ' class=' + (f.className || '-'));
  });
  console.log('[诊断] 当前是否在 iframe 里:', window.top !== window.self);

  function pathOf(el) {
    var parts = [];
    var n = el;
    var depth = 0;
    while (n && depth < 6) {
      var s = n.tagName.toLowerCase();
      if (n.id) s += '#' + n.id;
      if (typeof n.className === 'string' && n.className.trim()) {
        s += '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.');
      }
      parts.push(s);
      n = n.parentElement;
      depth++;
    }
    return parts.join('  <  ');
  }

  function dump(el) {
    console.log('%c=========== 你点的控件 ===========', 'color:#15803d;font-weight:600');
    console.log('DOM 路径 :', pathOf(el));
    console.log('标签     :', el.tagName);
    console.log('type     :', el.getAttribute && el.getAttribute('type'));
    console.log('class    :', el.className);
    console.log('id       :', el.id || '(无)');
    console.log('name     :', el.getAttribute && el.getAttribute('name'));
    console.log('readonly :', el.readOnly, ' disabled:', el.disabled);
    console.log('maxlength:', el.getAttribute && el.getAttribute('maxlength'));
    console.log('contenteditable:', el.getAttribute && el.getAttribute('contenteditable'),
      ' isContentEditable:', el.isContentEditable);
    console.log('role     :', el.getAttribute && el.getAttribute('role'));
    console.log('是在 iframe 里吗:', (function () {
      try { return window.top !== window.self; } catch (e) { return '跨域无法判断'; }
    })());
    console.log('当前 value :', el.value);
    console.log('当前 textContent:', (el.textContent || '').slice(0, 80));
    console.log('outerHTML :\n' + (el.outerHTML || '').slice(0, 900));

    // 试一下"原生 setter 写入 + 派发 input"到底会不会被站点改回去
    try {
      var proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype
        : el instanceof HTMLInputElement ? HTMLInputElement.prototype : null;
      if (proto) {
        var desc = Object.getOwnPropertyDescriptor(proto, 'value');
        var marker = '__AF_TEST__';
        if (desc && desc.set) desc.set.call(el, marker); else el.value = marker;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        var immediate = el.value;
        setTimeout(function () {
          console.log('%c[写入测试] 立刻读回:', 'color:#b45309', immediate,
            ' / 500ms 后读回:', el.value,
            el.value === marker ? '✅ 站點没有改回去' : '❌ 被站点改掉了');
          console.log('[诊断] 测试完毕，把上面的输出贴给我即可');
        }, 500);
      } else {
        console.log('[写入测试] 不是 input/textarea，是富文本容器，contenteditable =', el.isContentEditable);
        console.log('[诊断] 测试完毕，把上面的输出贴给我即可');
      }
    } catch (e) {
      console.log('[写入测试] 出错:', e && e.message);
    }
  }

  function onDown(e) {
    // 点我们自己插进来的侧边栏就忽略
    var p = e.composedPath ? e.composedPath() : [e.target];
    for (var i = 0; i < p.length; i++) {
      if (p[i] && p[i].id === '__af_host__') return;
    }

    var el = e.target;
    if (!(el instanceof Element)) return;

    var target = el.closest(
      'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'
    ) || el;

    dump(target);
    document.removeEventListener('mousedown', onDown, true);
  }

  document.addEventListener('mousedown', onDown, true);
})();
