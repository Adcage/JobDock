/* 截图 + DOM 事实核查：左侧菜单栏到底还在不在 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { rmSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EDGE } from '../lib/edge.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const EXT_DIR = process.env.AF_EXT || ROOT;
const PROFILE = path.join(HERE, '..', '.tmp', '.profile-shot');
const OUT = path.join(HERE, '..', 'output', 'shot.png');
const DEBUG_PORT = 9338;
const HTTP_PORT = 8770;
const EXT_NAME = '求职坞';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const PAGE = `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>shot</title></head>
<body style="font:14px sans-serif;padding:20px">
<h2>截图核查页</h2>
<p>用来验证侧边栏左侧菜单栏是否还在。</p>
<input id="t-name" style="width:300px;padding:4px" />
</body></html>`;

async function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let seq = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (!m.id || !pending.has(m.id)) return;
    const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
    m.error ? reject(new Error(JSON.stringify(m.error))) : resolve(m.result);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('超时 ' + method)); } }, 20000);
  });
  return { ws, send };
}
async function evalIn(send, sid, expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, sid);
  if (r.exceptionDetails) throw new Error('页面报错: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
  return r.result.value;
}

let edgeProc = null, server = null, conn = null;

async function main() {
  if (existsSync(PROFILE)) rmSync(PROFILE, { recursive: true, force: true });
  mkdirSync(PROFILE, { recursive: true });

  server = await createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  }).listen(HTTP_PORT, '127.0.0.1');

  edgeProc = spawn(EDGE, [
    `--user-data-dir=${PROFILE}`, `--remote-debugging-port=${DEBUG_PORT}`,
    `--load-extension=${EXT_DIR}`, `--disable-extensions-except=${EXT_DIR}`,
    '--no-first-run', '--no-default-browser-check', '--disable-features=msEdgeFirstRunExperience',
    '--window-size=1400,900', 'about:blank',
  ], { stdio: 'ignore' });

  let version = null;
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`); if (r.ok) { version = await r.json(); break; } } catch (_) {}
    await sleep(250);
  }
  conn = await connect(version.webSocketDebuggerUrl);
  const send = conn.send;

  let swSid = null;
  for (let i = 0; i < 40 && !swSid; i++) {
    const { targetInfos } = await send('Target.getTargets');
    for (const t of targetInfos) {
      if (t.type !== 'service_worker' || !t.url.startsWith('chrome-extension://')) continue;
      try {
        const sid = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
        await send('Runtime.enable', {}, sid);
        if ((await evalIn(send, sid, 'chrome.runtime.getManifest().name')) === EXT_NAME) { swSid = sid; break; }
      } catch (_) {}
    }
    if (!swSid) await sleep(300);
  }

  const { targetId } = await send('Target.createTarget', { url: `http://127.0.0.1:${HTTP_PORT}/shot` });
  const pageSid = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await send('Runtime.enable', {}, pageSid);
  await send('Page.enable', {}, pageSid);
  await sleep(1800);

  // 通过后台消息打开侧边栏
  await evalIn(send, swSid, `(async () => {
    const tabs = await chrome.tabs.query({});
    const tab = tabs.find(t => t.url && t.url.includes('127.0.0.1:${HTTP_PORT}'));
    await chrome.tabs.sendMessage(tab.id, { type: 'AF_TOGGLE' });
  })()`);
  await sleep(1200);

  const SR = `document.getElementById('__af_host__').shadowRoot`;

  const facts = await evalIn(send, pageSid, `(() => {
    const s = ${SR};
    const nav = s.querySelector('.af-nav');
    const list = s.querySelector('.af-list');
    const root = s.querySelector('.af-root');
    const items = nav ? [...nav.querySelectorAll('.af-nav-item')] : [];
    const nr = nav ? nav.getBoundingClientRect() : null;
    const lr = list ? list.getBoundingClientRect() : null;
    const rr = root ? root.getBoundingClientRect() : null;
    return {
      navExists: !!nav,
      navItemCount: items.length,
      navTexts: items.map(n => n.textContent),
      navRect: nr ? { x: Math.round(nr.x), y: Math.round(nr.y), w: Math.round(nr.width), h: Math.round(nr.height) } : null,
      navDisplay: nav ? getComputedStyle(nav).display : null,
      navFlex: nav ? getComputedStyle(nav).flex : null,
      listRect: lr ? { x: Math.round(lr.x), w: Math.round(lr.width) } : null,
      rootRect: rr ? { x: Math.round(rr.x), y: Math.round(rr.y), w: Math.round(rr.width), h: Math.round(rr.height) } : null,
      chipsCount: s.querySelectorAll('.af-item').length,
    };
  })()`);

  const build = await evalIn(send, pageSid, `(() => {
    const v = ${SR}.querySelector('.af-ver');
    return v ? v.textContent : '(无版本标签)';
  })()`);
  console.log('=== 左侧菜单栏核查 ===');
  console.log('  版本标签            :', build);
  console.log('  菜单栏元素存在      :', facts.navExists);
  console.log('  菜单项数量          :', facts.navItemCount);
  console.log('  菜单项              :', facts.navTexts.join(' / '));
  console.log('  菜单栏矩形          :', JSON.stringify(facts.navRect));
  console.log('  display / flex      :', facts.navDisplay, '/', facts.navFlex);
  console.log('  右侧列表矩形        :', JSON.stringify(facts.listRect));
  console.log('  侧边栏整体矩形      :', JSON.stringify(facts.rootRect));
  console.log('  标签数量            :', facts.chipsCount);

  // 截图侧边栏区域
  const clip = {
    x: Math.max(0, facts.rootRect.x - 6),
    y: Math.max(0, facts.rootRect.y - 6),
    width: Math.min(facts.rootRect.w + 12, 800),
    height: Math.min(facts.rootRect.h + 12, 900),
    scale: 1,
  };
  const shot = await send('Page.captureScreenshot', { format: 'png', clip }, pageSid);
  writeFileSync(OUT, Buffer.from(shot.data, 'base64'));
  console.log('\n侧边栏截图:', OUT);

  // 再截一张滚到「证书 / 获奖经历」区域，看多条记录是否全部铺开
  await evalIn(send, pageSid, `(() => {
    const s = ${SR};
    const nav = [...s.querySelectorAll('.af-nav-item')].find(n => n.textContent === '证书');
    if (nav) nav.click();
    else s.querySelector('.af-list').scrollTop = s.querySelector('.af-list').scrollHeight;
  })()`);
  await sleep(1600);
  const shot3 = await send('Page.captureScreenshot', { format: 'png', clip }, pageSid);
  writeFileSync(OUT.replace('.png', '-recs.png'), Buffer.from(shot3.data, 'base64'));
  console.log('多条记录截图:', OUT.replace('.png', '-recs.png'));

  // 教育背景：看「起止时间」拆成开始/结束两个标签
  await evalIn(send, pageSid, `(() => {
    const s = ${SR};
    const nav = [...s.querySelectorAll('.af-nav-item')].find(n => n.textContent === '教育背景');
    if (nav) nav.click();
  })()`);
  await sleep(1600);
  const shotEdu = await send('Page.captureScreenshot', { format: 'png', clip }, pageSid);
  writeFileSync(OUT.replace('.png', '-edu.png'), Buffer.from(shotEdu.data, 'base64'));
  console.log('教育背景截图:', OUT.replace('.png', '-edu.png'));

  // 收起侧边栏，单截一张悬浮球
  await evalIn(send, pageSid, `${SR}.querySelector('.af-close').click()`);
  await sleep(600);
  const ballBox = await evalIn(send, pageSid, `(() => {
    const b = ${SR}.querySelector('.af-ball');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  })()`);
  if (ballBox) {
    const clip2 = {
      x: Math.max(0, Math.round(ballBox.x) - 26),
      y: Math.max(0, Math.round(ballBox.y) - 26),
      width: Math.round(ballBox.w) + 52,
      height: Math.round(ballBox.h) + 52,
      scale: 3,
    };
    const shot2 = await send('Page.captureScreenshot', { format: 'png', clip: clip2 }, pageSid);
    writeFileSync(OUT.replace('.png', '-ball.png'), Buffer.from(shot2.data, 'base64'));
    console.log('悬浮球截图:', OUT.replace('.png', '-ball.png'));

    // 右键菜单截图
    await evalIn(send, pageSid, `(() => {
      const b = ${SR}.querySelector('.af-ball');
      b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, view: window }));
    })()`);
    await sleep(400);
    const menuBox = await evalIn(send, pageSid, `(() => {
      const s = ${SR};
      const m = s.querySelector('.af-ball-menu');
      const b = s.querySelector('.af-ball');
      if (!m || !b) return null;
      const a = m.getBoundingClientRect(), c = b.getBoundingClientRect();
      const x = Math.min(a.left, c.left), y = Math.min(a.top, c.top);
      return {
        x: Math.round(x) - 12, y: Math.round(y) - 12,
        w: Math.round(Math.max(a.right, c.right) - x) + 24,
        h: Math.round(Math.max(a.bottom, c.bottom) - y) + 24,
      };
    })()`);
    if (menuBox) {
      const shot4 = await send('Page.captureScreenshot', {
        format: 'png',
        clip: { x: menuBox.x, y: menuBox.y, width: menuBox.w, height: menuBox.h, scale: 3 },
      }, pageSid);
      writeFileSync(OUT.replace('.png', '-menu.png'), Buffer.from(shot4.data, 'base64'));
      console.log('右键菜单截图:', OUT.replace('.png', '-menu.png'));
    }

    // 右下角拖拽热区截图（重开面板）
    await evalIn(send, pageSid, `(() => {
      const s = ${SR};
      const menu = s.querySelector('.af-ball-menu');
      if (menu) menu.remove();
      const b = s.querySelector('.af-ball');
      const r = b.getBoundingClientRect();
      const mk = (t) => new PointerEvent(t, { bubbles: true, cancelable: true, button: 0, pointerId: 11, clientX: r.left + 20, clientY: r.top + 20 });
      b.dispatchEvent(mk('pointerdown')); b.dispatchEvent(mk('pointerup'));
    })()`);
    await sleep(900);
    const cornerBox = await evalIn(send, pageSid, `(() => {
      const root = ${SR}.querySelector('.af-root');
      const r = root.getBoundingClientRect();
      const vw = window.innerWidth, vh = window.innerHeight;
      const bottom = Math.min(r.bottom, vh);
      return { x: Math.round(r.left), y: Math.round(bottom) - 34, w: Math.round(r.width), h: 40 };
    })()`);
    const shot5 = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: cornerBox.x, y: cornerBox.y, width: cornerBox.w, height: cornerBox.h, scale: 3 },
    }, pageSid);
    writeFileSync(OUT.replace('.png', '-resize.png'), Buffer.from(shot5.data, 'base64'));
    console.log('拖拽热区截图:', OUT.replace('.png', '-resize.png'));
  } else {
    console.log('X 没找到悬浮球元素');
  }
}

async function cleanup() {
  try { if (conn?.ws) conn.ws.close(); } catch (_) {}
  try { if (server) server.close(); } catch (_) {}
  try { if (edgeProc && !edgeProc.killed) { edgeProc.kill(); await sleep(600); } } catch (_) {}
}
try { await main(); } catch (e) { console.error('异常:', e && e.stack ? e.stack : e); }
finally { await cleanup(); process.exit(0); }
