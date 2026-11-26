// @ts-check
/* 简历数据操作：读/写、增删记录、完成度统计。纯函数为主，方便用 Node 直接测。 */

import { ASSETS, fetchAsset, getResume, saveResume } from './store.js';
import { editableFields } from './schema.js';

/**
 * @typedef {import('./schema.js').Schema} Schema
 * @typedef {import('./schema.js').Group} Group
 * @typedef {import('./schema.js').Field} Field
 */

/** 值算不算"填了" */
export function isFilled(v) {
  if (v === null || v === undefined) return false;
  // 布尔字段明确选了"否"也算填过（模板里用空字符串表示未回答）
  if (typeof v === 'boolean') return true;
  return String(v).trim() !== '';
}

/**
 * 读当前简历；storage 里没有就用空模板（仓库里不含真实数据）
 * @param {Schema} schema
 */
export async function loadResume(schema) {
  const saved = await getResume();
  if (saved && typeof saved === 'object') return saved;
  return buildTemplate(schema);
}

/**
 * 按 schema 生成一份全空的简历
 * @param {Schema} schema
 */
export async function loadTemplate() {
  return fetchAsset(ASSETS.RESUME_TEMPLATE);
}

/**
 * @param {any} resume
 * @param {Group} group
 * @returns {any[]}
 */
export function recordsOf(resume, group) {
  const raw = resume ? resume[group.key] : undefined;
  if (group.type === 'collection') return Array.isArray(raw) ? raw : [];
  return raw && typeof raw === 'object' ? [raw] : [];
}

/**
 * 取某条记录（single 模块只有第 0 条）
 * @param {any} resume
 * @param {Group} group
 * @param {number} index
 */
export function recordAt(resume, group, index) {
  return recordsOf(resume, group)[index] || {};
}

/**
 * 写回某条记录
 * @param {any} resume
 * @param {Group} group
 * @param {number} index
 * @param {any} record
 */
export function setRecord(resume, group, index, record) {
  if (group.type === 'collection') {
    const list = recordsOf(resume, group).slice();
    list[index] = record;
    resume[group.key] = list;
  } else {
    resume[group.key] = record;
  }
  return resume;
}

/** 一条空记录 */
export function emptyRecord(group) {
  /** @type {Record<string, string>} */
  const rec = {};
  for (const f of editableFields(group)) rec[f.key] = '';
  return rec;
}

/** 追加一条记录 */
export function addRecord(resume, group) {
  if (group.type !== 'collection') return resume;
  const list = recordsOf(resume, group).slice();
  list.push(emptyRecord(group));
  resume[group.key] = list;
  return resume;
}

/** 删除一条记录 */
export function removeRecord(resume, group, index) {
  if (group.type !== 'collection') return resume;
  const list = recordsOf(resume, group).slice();
  list.splice(index, 1);
  resume[group.key] = list;
  return resume;
}

/** 复制一条记录（深拷贝，互不影响） */
export function duplicateRecord(resume, group, index) {
  if (group.type !== 'collection') return resume;
  const list = recordsOf(resume, group).slice();
  const copy = JSON.parse(JSON.stringify(list[index] || {}));
  list.splice(index + 1, 0, copy);
  resume[group.key] = list;
  return resume;
}

/** 上移 / 下移 */
export function moveRecord(resume, group, index, delta) {
  if (group.type !== 'collection') return resume;
  const list = recordsOf(resume, group).slice();
  const to = index + delta;
  if (to < 0 || to >= list.length) return resume;
  const [item] = list.splice(index, 1);
  list.splice(to, 0, item);
  resume[group.key] = list;
  return resume;
}

/**
 * 给一条记录起个便于辨认的标题
 * @param {Group} group
 * @param {any} rec
 * @param {number} index
 */
export function recordTitle(group, rec, index) {
  const keys = [
    'name', 'company', 'school', 'position', 'title', 'organization',
    'certificate_name', 'language_type', 'trainingName', 'journal',
  ];
  for (const k of keys) {
    if (isFilled(rec[k])) return index + 1 + '. ' + String(rec[k]).slice(0, 24);
  }
  return '第 ' + (index + 1) + ' 条';
}

/**
 * 整体完成度
 * @param {Schema} schema
 * @param {any} resume
 */
export function completion(schema, resume) {
  let filled = 0;
  let total = 0;

  for (const g of schema.groups) {
    const recs = recordsOf(resume, g);
    const fields = editableFields(g);
    for (const rec of recs) {
      for (const f of fields) {
        total += 1;
        if (isFilled(rec[f.key])) filled += 1;
      }
    }
  }

  return { filled, total, percent: total ? Math.round((filled / total) * 100) : 0 };
}

/**
 * 单个模块的完成度（左侧导航显示用）
 * @param {Group} group
 * @param {any} resume
 */
export function groupStat(group, resume) {
  const recs = recordsOf(resume, group);
  const fields = editableFields(group);
  let filled = 0;
  const total = fields.length * recs.length;
  for (const rec of recs) {
    for (const f of fields) if (isFilled(rec[f.key])) filled += 1;
  }
  return { filled, total };
}

/**
 * 按 schema 造一份全空简历的结构（当模板缺失时兜底）
 * @param {Schema} schema
 */
export function buildTemplate(schema) {
  /** @type {Record<string, any>} */
  const resume = { resumeName: '我的简历' };
  for (const g of schema.groups) {
    resume[g.key] = g.type === 'collection' ? [emptyRecord(g)] : emptyRecord(g);
  }
  return resume;
}

export { saveResume };
