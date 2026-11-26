// @ts-check
/* 测试环境的可移植处理：不把某个人的机器路径写死在测试里。
 *
 * Edge 路径的查找顺序：
 *   1. 环境变量 AF_EDGE
 *   2. 64 位默认安装位置
 *   3. 32 位默认安装位置
 */

import { existsSync } from 'node:fs';

const CANDIDATES = [
  process.env.AF_EDGE,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

/** 找一个存在的 Edge 可执行文件 */
export function resolveEdge() {
  for (const p of CANDIDATES) {
    if (p && existsSync(p)) return p;
  }
  // 都找不到就把最后一个候选抛回去，让 spawn 报出更直观的错误
  return CANDIDATES[CANDIDATES.length - 1];
}

/** 测试要用的 Edge 路径 */
export const EDGE = resolveEdge();
