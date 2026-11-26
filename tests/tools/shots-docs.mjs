// @ts-check
/* 生成 README 用的截图（输出到仓库根目录的 assets/）
 *
 * 用 fixture 里的假简历，不含任何个人数据。
 * 截图内容：
 *   assets/screenshot-sidebar.png  侧边栏 + 网页表单
 *   assets/screenshot-editor.png   可视化编辑器
 *   assets/screenshot-ball.png     悬浮球 + 右键菜单
 *
 * 用法：node tests/tools/shots-docs.mjs
 */

import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE } from '../lib/edge.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const PAGES = path.join(ROOT, 'tests', 'pages');
const OUT = path.join(ROOT, 'assets');
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-shots');
const RESUME = JSON.parse(
  readFileSync(path.join(ROOT, 'tests', 'fixtures', 'resume.fixture.json'), 'utf8')
);
const EXT_NAME = '求职坞';
const DEBUG_PORT = 9351;
const HTTP_PORT = 8781;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0;
  /** @type {Map<number, any>} */
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (!m.id || !pending.has(m.id)) return;
    const { resolve, reject } = pending.get(m.id);
    pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      setTimeout(() => {
        if (pending.has(id)) {
          pending.delete(id);
          reject(new Error('CDP 超时: ' + method));
        }
      }, 20000);
    });
  return { ws, send };
}

async function evalIn(send, sid, expression) {
  const r = await send(
    'Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true, userGesture: true },
    sid
  );
  if (r.exceptionDetails) {
    throw new Error('页面报错: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  }
  return r.result.value;
}

/** @type {import('node:http').Server|null} */
let server = null;
/** @type {import('node:child_process').ChildProcess|null} */
let proc = null;
/** @type {any} */
let conn = null;

async function main() {
  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8' };
  server = createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    const file = path.join(PAGES, url === '/' ? 'demo-form.html' : decodeURIComponent(url));
    if (!file.startsWith(PAGES) || !existsSync(file)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain; charset=utf-8' });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', () => r(null)));

  proc = spawn(
    EDGE,
    [
      '--user-data-dir=' + PROFILE,
      '--remote-debugging-port=' + DEBUG_PORT,
      '--load-extension=' + ROOT,
      '--disable-extensions-except=' + ROOT,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-features=msEdgeFirstRunExperience',
      '--window-size=1700,1000',
      'about:blank',
    ],
    { stdio: 'ignore' }
  );

  let version = null;
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/version');
      if (r.ok) {
        version = await r.json();
        break;
      }
    } catch (_) {
      /* 等待 */
    }
    await sleep(250);
  }
  if (!version) throw new Error('调试端口未就绪');

  conn = await connect(version.webSocketDebuggerUrl);
  const send = conn.send;

  // 找扩展的 service worker
  let swSid = null;
  let extId = null;
  for (let i = 0; i < 40 && !swSid; i++) {
    const { targetInfos } = await send('Target.getTargets');
    for (const t of targetInfos) {
      if (t.type !== 'service_worker' || !t.url.startsWith('chrome-extension://')) continue;
      try {
        const sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
        await send('Runtime.enable', {}, sid);
        if ((await evalIn(send, sid, 'chrome.runtime.getManifest().name')) === EXT_NAME) {
          swSid = sid;
          extId = new URL(t.url).host;
          break;
        }
      } catch (_) {
        /* 跳过 */
      }
    }
    if (!swSid) await sleep(300);
  }
  if (!swSid) throw new Error('找不到扩展 service worker');

  await evalIn(
    send,
    swSid,
    'chrome.storage.local.set({ resume: ' + JSON.stringify(RESUME) + ' }).then(() => "ok")'
  );

  const shot = async (sid, clip, file) => {
    const r = await send('Page.captureScreenshot', { format: 'png', clip }, sid);
    const buf = Buffer.from(r.data, 'base64');
    writeFileSync(path.join(OUT, file), buf);
    console.log('  ' + file + '  ' + Math.round(buf.length / 1024) + ' KB  ' + clip.width + '×' + clip.height);
  };

  /* ---------------------------------------------- 1. 侧边栏 */
  const { targetId: page1 } = await send('Target.createTarget', {
    url: 'http://127.0.0.1:' + HTTP_PORT + '/demo-form.html',
  });
  const sid1 = (await send('Target.attachToTarget', { targetId: page1, flatten: true })).sessionId;
  await send('Runtime.enable', {}, sid1);
  await send('Page.enable', {}, sid1);
  await sleep(1800);

  // 告诉后台给这个标签页打开侧边栏
  await evalIn(
    send,
    swSid,
    `(async () => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(t => t.url && t.url.includes('demo-form'));
      if (tab) await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
      return 'ok';
    })()`
  );
  await sleep(1200);

  // 滚动页面到教育背景附近，让截图有内容
  await evalIn(send, sid1, 'window.scrollTo(0, 40)');
  await sleep(300);

  const panelBox = await evalIn(
    send,
    sid1,
    `(() => {
      const host = document.getElementById('__af_host__');
      const root = host && host.shadowRoot.querySelector('.af-root');
      if (!root) return null;
      const r = root.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
    })()`
  );
  if (!panelBox) throw new Error('侧边栏没打开');

  const clipX = Math.max(0, panelBox.left - 880);
  await shot(
    sid1,
    {
      x: clipX,
      y: 40,
      width: 1700 - clipX,
      height: 860,
      scale: 2,
    },
    'screenshot-sidebar.png'
  );

  /* ---------------------------------------------- 2. 悬浮球 + 右键菜单 */
  await evalIn(send, sid1, `document.getElementById('__af_host__').shadowRoot.querySelector('.af-close').click()`);
  await sleep(500);
  await evalIn(send, sid1, 'window.scrollTo(0, 0)');
  await sleep(300);

  const ballBox = await evalIn(
    send,
    sid1,
    `(() => {
      const b = document.getElementById('__af_host__').shadowRoot.querySelector('.af-ball');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return {
        x: Math.round(r.left) - 22,
        y: Math.round(r.top) - 22,
        width: Math.round(r.width) + 44,
        height: Math.round(r.height) + 44,
      };
    })()`
  );
  if (ballBox) {
    await shot(sid1, { ...ballBox, scale: 4 }, 'screenshot-ball.png');
  } else {
    console.log('  (悬浮球没找到，跳过)');
  }

  /* ---------------------------------------------- 3. 编辑器 */
  const { targetId: page2 } = await send('Target.createTarget', {
    url: 'chrome-extension://' + extId + '/src/editor/index.html',
  });
  const sid2 = (await send('Target.attachToTarget', { targetId: page2, flatten: true })).sessionId;
  await send('Runtime.enable', {}, sid2);
  await send('Page.enable', {}, sid2);
  await sleep(1800);

  await shot(sid2, { x: 0, y: 0, width: 1360, height: 800, scale: 2 }, 'screenshot-editor.png');

  console.log('\n完成，输出目录：' + OUT);
}

async function cleanup() {
  try {
    if (conn && conn.ws) conn.ws.close();
  } catch (_) {}
  try {
    if (server) server.close();
  } catch (_) {}
  try {
    if (proc && !proc.killed) {
      proc.kill();
      await sleep(600);
    }
  } catch (_) {}
}

try {
  await main();
} catch (e) {
  console.error('出错：', e && e.stack ? e.stack : e);
} finally {
  await cleanup();
  process.exit(0);
}
