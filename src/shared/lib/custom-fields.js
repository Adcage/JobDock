// @ts-check
/* 自定义字段：定义存在 storage.customFields，值仍然存在 resume 里（和内置字段一样）。
 * 删字段时按"连数据一起删"处理（调用方要二次确认）。 */

import { getCustomFields, saveCustomFields } from './store.js';

/**
 * @typedef {import('./schema.js').Field} Field
 */

/** 自定义字段的 key 前缀，用来和内置字段区分 */
export const CUSTOM_PREFIX = 'c_';

/** @param {string} key */
export function isCustomKey(key) {
  return String(key || '').startsWith(CUSTOM_PREFIX);
}

/**
 * 取某个模块的自定义字段
 * @param {string} groupKey
 * @returns {Promise<Field[]>}
 */
export async function listCustomFields(groupKey) {
  const all = await getCustomFields();
  return Array.isArray(all[groupKey]) ? all[groupKey] : [];
}

/**
 * 新增一个自定义字段
 * @param {string} groupKey
 * @param {{ name:string, comment?:string, inputType?:string, options?:string[] }} def
 * @returns {Promise<Field>}
 */
export async function addCustomField(groupKey, def) {
  const all = await getCustomFields();
  const list = Array.isArray(all[groupKey]) ? all[groupKey].slice() : [];

  /** @type {Field} */
  const field = {
    key: CUSTOM_PREFIX + Date.now().toString(36),
    name: def.name.trim(),
    comment: (def.comment || '').trim(),
    inputType: def.inputType || 'text',
    virtual: false,
  };

  if (field.inputType === 'select' && def.options && def.options.length) {
    field.options = def.options.map((x) => ({ label: x, value: x }));
  }

  list.push(field);
  all[groupKey] = list;
  await saveCustomFields(all);
  return field;
}

/**
 * 删除自定义字段（只删定义，值的清理见 purgeFieldValues）
 * @param {string} groupKey
 * @param {string} key
 */
export async function removeCustomField(groupKey, key) {
  const all = await getCustomFields();
  const list = Array.isArray(all[groupKey]) ? all[groupKey] : [];
  all[groupKey] = list.filter((f) => f.key !== key);
  if (!all[groupKey].length) delete all[groupKey];
  await saveCustomFields(all);
}

/**
 * 把所有记录里这个字段的值删掉
 * @param {any} resume
 * @param {string} groupKey
 * @param {string} key
 */
export function purgeFieldValues(resume, groupKey, key) {
  const raw = resume ? resume[groupKey] : undefined;
  const wipe = (rec) => {
    if (rec && typeof rec === 'object') delete rec[key];
    return rec;
  };

  if (Array.isArray(raw)) {
    resume[groupKey] = raw.map(wipe);
  } else if (raw && typeof raw === 'object') {
    resume[groupKey] = wipe(raw);
  }
  return resume;
}

/**
 * 给某个模块的所有记录补上这个新字段的空值（让表单立刻能显示）
 * @param {any} resume
 * @param {string} groupKey
 * @param {Field} field
 * @param {'single'|'collection'} type
 */
export function seedFieldValues(resume, groupKey, field, type) {
  const put = (rec) => {
    if (rec && typeof rec === 'object' && rec[field.key] === undefined) rec[field.key] = '';
    return rec;
  };

  const raw = resume ? resume[groupKey] : undefined;

  if (type === 'collection') {
    const list = Array.isArray(raw) ? raw : [];
    resume[groupKey] = list.map(put);
  } else {
    resume[groupKey] = put(raw && typeof raw === 'object' ? raw : {});
  }
  return resume;
}
