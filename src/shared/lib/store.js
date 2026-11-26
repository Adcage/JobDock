// @ts-check
/* storage 读写收口。以后要把数据搬到 IndexedDB 或别的后端，只改这个文件。 */

/** 所有 storage key 都从这里取，避免各处写字符串写错 */
export const KEYS = {
  RESUME: 'resume',
  CUSTOM_FIELDS: 'customFields',
  MODE: 'mode',
  POS: 'pos',
  SIZE: 'size',
  BALL_POS: 'ballPos',
  HIDDEN_HOSTS: 'hiddenHosts',
  IDLE_MS: 'idleMs',
};

/** 内置资源路径（都在扩展包内，扩展页面可直接 fetch） */
export const ASSETS = {
  SCHEMA: 'src/data/schema.json',
  RESUME_TEMPLATE: 'src/data/resume.template.json',
};

/**
 * @param {string|string[]|Record<string, any>|null} keys
 * @returns {Promise<Record<string, any>>}
 */
export function get(keys) {
  return chrome.storage.local.get(keys);
}

/** @param {Record<string, any>} obj */
export function set(obj) {
  return chrome.storage.local.set(obj);
}

/** @param {string|string[]} keys */
export function remove(keys) {
  return chrome.storage.local.remove(keys);
}

/** @returns {Promise<any|null>} */
export async function getResume() {
  const r = await get([KEYS.RESUME]);
  return r[KEYS.RESUME] || null;
}

/** @param {any} resume */
export function saveResume(resume) {
  return set({ [KEYS.RESUME]: resume });
}

/** @returns {Promise<Record<string, any[]>>} */
export async function getCustomFields() {
  const r = await get([KEYS.CUSTOM_FIELDS]);
  return (r[KEYS.CUSTOM_FIELDS] && typeof r[KEYS.CUSTOM_FIELDS] === 'object')
    ? r[KEYS.CUSTOM_FIELDS]
    : {};
}

/** @param {Record<string, any[]>} custom */
export function saveCustomFields(custom) {
  return set({ [KEYS.CUSTOM_FIELDS]: custom });
}

/** @returns {Promise<string[]>} */
export async function getHiddenHosts() {
  const r = await get([KEYS.HIDDEN_HOSTS]);
  return Array.isArray(r[KEYS.HIDDEN_HOSTS]) ? r[KEYS.HIDDEN_HOSTS] : [];
}

/** @param {string[]} list */
export function saveHiddenHosts(list) {
  return set({ [KEYS.HIDDEN_HOSTS]: list });
}

/**
 * 监听 storage 变化（用于多个页面/标签页同步）
 * @param {(changes: Record<string, any>) => void} cb
 */
export function onChanged(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    cb(changes);
  });
}

/**
 * 读内置 JSON 资源
 * @param {string} path
 */
export async function fetchAsset(path) {
  const res = await fetch(chrome.runtime.getURL(path));
  if (!res.ok) throw new Error('读取 ' + path + ' 失败：HTTP ' + res.status);
  return res.json();
}
