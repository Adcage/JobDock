// @ts-check
/* 字段定义：加载内置 schema，并合并用户自定义字段。 */

import { ASSETS, fetchAsset, getCustomFields } from './store.js';

/**
 * @typedef {{ key:string, name:string, comment?:string, inputType?:string, virtual?:boolean, options?:any[] }} Field
 * @typedef {{ key:string, name:string, type:'single'|'collection', fields:Field[] }} Group
 * @typedef {{ groups: Group[] }} Schema
 */

/** @type {Schema|null} */
let cache = null;

/**
 * 加载 schema（首次调用会读 storage 里的自定义字段并合并）
 * @param {{ force?: boolean }} [opts]
 * @returns {Promise<Schema>}
 */
export async function loadSchema(opts = {}) {
  if (cache && !opts.force) return cache;

  const base = await fetchAsset(ASSETS.SCHEMA);
  const custom = await getCustomFields();
  cache = mergeCustomFields(base, custom);
  return cache;
}

/**
 * 把自定义字段并进对应模块。
 * 注意：content.js 里有一份等价的合并逻辑（它不能 import ES module），
 *      改动这里时记得同步那边。
 * @param {Schema} base
 * @param {Record<string, Field[]>} custom
 * @returns {Schema}
 */
export function mergeCustomFields(base, custom) {
  if (!custom || !Object.keys(custom).length) return base;

  return {
    groups: base.groups.map((g) => {
      const extra = Array.isArray(custom[g.key]) ? custom[g.key] : [];
      if (!extra.length) return g;
      return { ...g, fields: g.fields.concat(extra) };
    }),
  };
}

/** 清掉缓存（改过自定义字段后调用） */
export function invalidateSchema() {
  cache = null;
}

/**
 * @param {Schema} schema
 * @param {string} key
 * @returns {Group|undefined}
 */
export function findGroup(schema, key) {
  return schema.groups.find((g) => g.key === key);
}

/**
 * 只保留可编辑字段（virtual 是自动计算字段，不在表单里填）
 * @param {Group} group
 */
export function editableFields(group) {
  return group.fields.filter((f) => !f.virtual);
}
