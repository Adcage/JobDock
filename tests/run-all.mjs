/* 求职坞 · 测试总入口
 *
 *   node tests/run-all.mjs            依次跑全部 6 套
 *   node tests/run-all.mjs ui iframe  只跑指定几套
 *
 * 每套都是独立进程 + 独立临时浏览器配置，互不干扰。
 */
import { spawnSync } from 'node:child_process';
import { rmSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUITES = ['e2e', 'fields', 'picker', 'advanced', 'ui', 'iframe', 'editor'];

const picked = process.argv.slice(2).filter((a) => SUITES.includes(a));
const list = picked.length ? picked : SUITES;

const bar = '='.repeat(64);
const t0 = Date.now();
const results = [];

for (const name of list) {
  const file = path.join(HERE, 'suites', name + '.mjs');
  console.log('\n' + bar);
  console.log('▶  ' + name);
  console.log(bar);

  const started = Date.now();
  const r = spawnSync(process.execPath, [file], { stdio: 'inherit' });
  const secs = ((Date.now() - started) / 1000).toFixed(1);

  results.push({ name, code: r.status === 0 ? 0 : (r.status ?? 1), secs });
}

console.log('\n' + bar);
console.log('  汇总');
console.log(bar);
let failed = 0;
for (const r of results) {
  const mark = r.code === 0 ? 'PASS' : 'FAIL';
  if (r.code !== 0) failed++;
  console.log(`  ${mark}  ${r.name.padEnd(10)} ${r.secs}s`);
}
console.log(bar);
console.log(`  ${failed === 0 ? '全部通过' : failed + ' 套失败'}   总耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s`);
console.log(bar);

// 全过就顺手清掉临时浏览器配置（每个约 60~90 MB）；失败时保留，方便排查
// 想强制保留：node tests/run-all.mjs --keep
const keep = process.argv.includes('--keep');
if (failed === 0 && !keep) {
  const tmp = path.join(HERE, '.tmp');
  try {
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    console.log('  已清理 tests/.tmp（临时浏览器配置）');
  } catch (e) {
    console.log('  清理 tests/.tmp 失败：' + e.message);
  }
} else if (keep) {
  console.log('  --keep：保留 tests/.tmp，方便排查');
}

process.exit(failed === 0 ? 0 : 1);
