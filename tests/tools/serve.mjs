/* 自检页服务：静态文件 + 接收页面回报，写入 report.log
 * 启动后不要关；用完 `taskkill /FI "WINDOWTITLE eq ..."` 或者结束 node 进程即可。
 */
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');

const DIR = path.join(path.resolve(HERE, '..'), 'pages');
const PORT = 8777;
const LOG = path.join(DIR, 'report.log');

if (existsSync(LOG)) writeFileSync(LOG, '');

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };

createServer((req, res) => {
  // 允许跨域（自检页同源，保险起见）
  res.setHeader('Access-Control-Allow-Origin', '*');

  if (req.method === 'POST' && req.url === '/report') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const line = new Date().toISOString() + '\t' + body;
      appendFileSync(LOG, line + '\n', 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
    return;
  }

  const url = req.url.split('?')[0];
  const file = path.join(DIR, url === '/' ? 'selfcheck.html' : decodeURIComponent(url));
  if (!file.startsWith(DIR) || !existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'text/plain; charset=utf-8' });
  res.end(readFileSync(file));
}).listen(PORT, '127.0.0.1', () => {
  console.log(`自检服务已启动: http://127.0.0.1:${PORT}/selfcheck.html`);
  appendFileSync(LOG, `# server started ${new Date().toISOString()}\n`, 'utf8');
});
