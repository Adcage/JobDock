/* 点击工具栏图标 → 通知当前标签页切换侧边栏。
 * 如果页面还没注入 content script（比如扩展刚装好、页面是装之前打开的），
 * 这里会补注入一次。 */
'use strict';

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || !tab.id) return;

  // 浏览器内部页（edge://、chrome://、扩展商店等）无法注入
  const url = tab.url || '';
  if (/^(edge|chrome|about|devtools|view-source):/i.test(url) ||
      /chromewebstore\.google\.com|microsoftedge\.microsoft\.com\/addons|microsoftedge\.microsoft\.com\/extensions/i.test(url)) {
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
    return;
  } catch (_) {
    // content script 不在，补注入后再试一次
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  } catch (err) {
    console.warn('[求职坞] 该页面无法启用：', err);
  }
});
