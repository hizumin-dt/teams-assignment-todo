/**
 * chrome.storage.local ラッパー
 * 拡張機能外（ローカルプレビュー / ブラウザ単体表示）では localStorage に自動フォールバックする。
 */

export const STORAGE_KEYS = {
  TASKS: 'teams_todo_tasks_v1',
  SETTINGS: 'teams_todo_settings_v1',
  SYNC_META: 'teams_todo_sync_meta_v1',
  CLASS_MAP: 'teams_todo_class_map_v1',
};

export const DEFAULT_SETTINGS = {
  theme: 'system', // 'light' | 'dark' | 'system'
  notificationsEnabled: true,
  notifyBeforeHours: [24, 3, 1],
  showTeamsToast: true,
  autoSyncOnOpen: true,
  defaultSort: 'dueDate', // 'dueDate' | 'priority' | 'course' | 'createdAt'
};

export const DEFAULT_SYNC_META = {
  lastSyncAt: null,
  lastAddedCount: 0,
  lastUpdatedCount: 0,
  lastSource: null, // 'api' | 'dom' | 'demo' | 'manual'
  totalSyncedEver: 0,
  syncHistory: [],
};

export function isExtensionContext() {
  return typeof chrome !== 'undefined' && Boolean(chrome.storage && chrome.storage.local);
}

/**
 * ストレージから値を読み込む
 * @param {string} key
 * @param {any} fallback
 * @returns {Promise<any>}
 */
export async function storageGet(key, fallback) {
  if (isExtensionContext()) {
    const result = await chrome.storage.local.get(key);
    return result[key] !== undefined ? result[key] : fallback;
  }
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw !== null && raw !== undefined ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

/**
 * ストレージへ値を書き込む
 * @param {string} key
 * @param {any} value
 * @returns {Promise<void>}
 */
export async function storageSet(key, value) {
  if (isExtensionContext()) {
    await chrome.storage.local.set({ [key]: value });
    return;
  }
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
    globalThis.dispatchEvent?.(new CustomEvent('teams-todo-storage-change', { detail: { key, value } }));
  } catch {
    // ignore quota errors in fallback mode
  }
}

export async function getTasks() {
  const tasks = await storageGet(STORAGE_KEYS.TASKS, []);
  return Array.isArray(tasks) ? tasks : [];
}

export async function saveTasks(tasks) {
  await storageSet(STORAGE_KEYS.TASKS, tasks);
  if (isExtensionContext() && chrome.runtime?.sendMessage) {
    chrome.runtime.sendMessage({ type: 'REFRESH_BADGE' }).catch(() => {});
  }
}

export async function getSettings() {
  const saved = await storageGet(STORAGE_KEYS.SETTINGS, {});
  return { ...DEFAULT_SETTINGS, ...(saved || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await storageSet(STORAGE_KEYS.SETTINGS, next);
  return next;
}

export async function getSyncMeta() {
  const saved = await storageGet(STORAGE_KEYS.SYNC_META, {});
  return { ...DEFAULT_SYNC_META, ...(saved || {}) };
}

export async function saveSyncMeta(partial) {
  const current = await getSyncMeta();
  const next = { ...current, ...partial };
  await storageSet(STORAGE_KEYS.SYNC_META, next);
  return next;
}

export async function getClassMap() {
  const saved = await storageGet(STORAGE_KEYS.CLASS_MAP, {});
  return saved && typeof saved === 'object' ? saved : {};
}

export async function saveClassMap(map) {
  const current = await getClassMap();
  const next = { ...current, ...map };
  await storageSet(STORAGE_KEYS.CLASS_MAP, next);
  return next;
}

/**
 * ストレージの変更を購読する（ポップアップ・フル画面・バックグラウンド間のリアルタイム同期）
 * @param {(changedKeys: string[]) => void} callback
 * @returns {() => void} unsubscribe
 */
export function subscribeStorage(callback) {
  if (isExtensionContext() && chrome.storage.onChanged) {
    const handler = (changes, areaName) => {
      if (areaName !== 'local') return;
      callback(Object.keys(changes));
    };
    chrome.storage.onChanged.addListener(handler);
    return () => chrome.storage.onChanged.removeListener(handler);
  }
  const customHandler = (e) => callback([e.detail?.key].filter(Boolean));
  const storageHandler = (e) => callback([e.key].filter(Boolean));
  globalThis.addEventListener?.('teams-todo-storage-change', customHandler);
  globalThis.addEventListener?.('storage', storageHandler);
  return () => {
    globalThis.removeEventListener?.('teams-todo-storage-change', customHandler);
    globalThis.removeEventListener?.('storage', storageHandler);
  };
}
