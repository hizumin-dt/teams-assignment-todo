/**
 * Teams Assignment ToDo - Background Service Worker (Manifest V3)
 *
 * 責務:
 * - Content Script からの Teams API / DOM 課題データ受信と重複排除マージ
 * - 拡張機能アイコンのバッジ更新（期限切れ・締切間近の未提出件数）
 * - chrome.alarms による定期締切チェックとデスクトップ通知
 */

import {
  extractAssignmentsFromApiPayload,
  extractClassMapFromPayload,
  mergeAssignments,
  parseDueDateText,
  normalizeTeamsStatus,
  isCompletedTeamsStatus,
} from '../shared/parser.js';
import {
  getTasks,
  saveTasks,
  getSettings,
  getSyncMeta,
  saveSyncMeta,
  getClassMap,
  saveClassMap,
} from '../shared/storage.js';
import { formatDueCountdown } from '../shared/format.js';

const DEADLINE_ALARM_NAME = 'teams_todo_deadline_check';
const HOUR_MS = 60 * 60 * 1000;

/**
 * 拡張機能アイコンのバッジを更新する
 */
async function updateBadge() {
  const tasks = await getTasks();
  const now = new Date();
  let overdueCount = 0;
  let urgentCount = 0;
  let activeCount = 0;

  for (const task of tasks) {
    if (task.completed) continue;
    activeCount += 1;
    if (!task.dueDate) continue;
    const diff = new Date(task.dueDate).getTime() - now.getTime();
    if (diff < 0) {
      overdueCount += 1;
    } else if (diff <= 72 * HOUR_MS) {
      urgentCount += 1;
    }
  }

  const badgeCount = overdueCount + urgentCount;
  if (badgeCount > 0) {
    await chrome.action.setBadgeText({ text: badgeCount > 99 ? '99+' : String(badgeCount) });
    await chrome.action.setBadgeBackgroundColor({
      color: overdueCount > 0 ? '#dc2626' : '#d97706',
    });
  } else if (activeCount > 0) {
    await chrome.action.setBadgeText({ text: String(activeCount > 99 ? '99+' : activeCount) });
    await chrome.action.setBadgeBackgroundColor({ color: '#0d9488' });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
}

/**
 * 同期履歴とメタデータを記録する
 */
async function recordSyncMeta(source, addedCount, updatedCount) {
  const meta = await getSyncMeta();
  const nowIso = new Date().toISOString();
  const history = Array.isArray(meta.syncHistory) ? meta.syncHistory.slice(0, 19) : [];
  if (addedCount > 0 || updatedCount > 0 || history.length === 0) {
    history.unshift({ at: nowIso, source, addedCount, updatedCount });
  }
  await saveSyncMeta({
    lastSyncAt: nowIso,
    lastAddedCount: addedCount,
    lastUpdatedCount: updatedCount,
    lastSource: source,
    totalSyncedEver: (meta.totalSyncedEver || 0) + addedCount,
    syncHistory: history,
  });
}

/**
 * 締切リマインダー通知のチェックと送信
 */
async function checkDeadlineNotifications() {
  const settings = await getSettings();
  if (!settings.notificationsEnabled) return;

  const thresholds = Array.isArray(settings.notifyBeforeHours)
    ? [...settings.notifyBeforeHours].sort((a, b) => a - b)
    : [1, 3, 24];

  const tasks = await getTasks();
  const now = new Date();
  let modified = false;

  for (const task of tasks) {
    if (task.completed || !task.dueDate) continue;
    const due = new Date(task.dueDate);
    if (Number.isNaN(due.getTime())) continue;

    const hoursLeft = (due.getTime() - now.getTime()) / HOUR_MS;
    if (hoursLeft <= 0) continue;

    const notified = Array.isArray(task.notifiedLevels) ? task.notifiedLevels : [];

    // 最も差し迫った未通知のしきい値を探す
    for (const threshold of thresholds) {
      if (hoursLeft <= threshold && !notified.includes(threshold)) {
        const countdown = formatDueCountdown(task.dueDate, now);
        chrome.notifications.create(`due_${task.id}_${threshold}`, {
          type: 'basic',
          iconUrl: chrome.runtime.getURL('icons/icon128.png'),
          title: `締切間近（${countdown.label}）`,
          message: `[${task.course}] ${task.title}`,
          priority: threshold <= 3 ? 2 : 1,
        });
        task.notifiedLevels = [...notified, threshold];
        modified = true;
        break; // 1回のチェックで同じ課題に複数通知しない
      }
    }
  }

  if (modified) {
    await saveTasks(tasks);
  }
}

/**
 * ネットワーク傍受された API JSON ペイロードを処理
 */
async function handleApiPayload(message) {
  const { kind, payload } = message;
  const settings = await getSettings();

  // クラス一覧が含まれていればキャッシュを更新
  const extractedClasses = extractClassMapFromPayload(payload);
  let classMap = await getClassMap();
  if (Object.keys(extractedClasses).length > 0) {
    classMap = await saveClassMap(extractedClasses);
  }

  if (kind === 'classes') {
    // 既存タスクで classId があるのに教科名が未分類だったものを自動補完
    const tasks = await getTasks();
    let patched = 0;
    const updatedTasks = tasks.map((t) => {
      if (t.classId && classMap[t.classId] && (!t.course || t.course === '未分類のクラス')) {
        patched += 1;
        return { ...t, course: classMap[t.classId] };
      }
      return t;
    });
    if (patched > 0) {
      await saveTasks(updatedTasks);
    }
    return { ok: true, addedCount: 0, updatedCount: patched, showToast: false };
  }

  const incoming = extractAssignmentsFromApiPayload(payload, classMap);
  if (incoming.length === 0) {
    return { ok: true, addedCount: 0, updatedCount: 0, showToast: false };
  }

  const existing = await getTasks();
  const { tasks, addedCount, updatedCount } = mergeAssignments(existing, incoming);

  if (addedCount > 0 || updatedCount > 0) {
    await saveTasks(tasks);
  }
  await recordSyncMeta('api', addedCount, updatedCount);
  await updateBadge();

  return {
    ok: true,
    addedCount,
    updatedCount,
    showToast: Boolean(settings.showTeamsToast),
  };
}

/**
 * DOM スキャン結果を処理
 */
async function handleDomAssignments(message) {
  const rawItems = Array.isArray(message.items) ? message.items : [];
  if (rawItems.length === 0) {
    return { ok: true, addedCount: 0, updatedCount: 0, showToast: false };
  }

  const settings = await getSettings();
  const normalized = rawItems.map((item) => {
    const teamsStatus = normalizeTeamsStatus(item.teamsStatus);
    return {
      externalId: null,
      title: String(item.title || '').trim(),
      course: String(item.course || '未分類のクラス').trim(),
      dueDate: parseDueDateText(item.dueText),
      teamsStatus,
      completed: isCompletedTeamsStatus(teamsStatus),
      instructions: '',
      points: typeof item.points === 'number' ? item.points : null,
      webUrl: item.webUrl || message.pageUrl || null,
      source: 'teams',
    };
  });

  const existing = await getTasks();
  const { tasks, addedCount, updatedCount } = mergeAssignments(existing, normalized);

  if (addedCount > 0 || updatedCount > 0) {
    await saveTasks(tasks);
  }
  await recordSyncMeta('dom', addedCount, updatedCount);
  await updateBadge();

  return {
    ok: true,
    addedCount,
    updatedCount,
    showToast: Boolean(settings.showTeamsToast),
  };
}

// --- Chrome イベントリスナー ---

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.alarms.create(DEADLINE_ALARM_NAME, { periodInMinutes: 15 });
  await updateBadge();
});

chrome.runtime.onStartup.addListener(async () => {
  await chrome.alarms.create(DEADLINE_ALARM_NAME, { periodInMinutes: 15 });
  await updateBadge();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === DEADLINE_ALARM_NAME) {
    await updateBadge();
    await checkDeadlineNotifications();
  }
});

chrome.notifications.onClicked.addListener((notificationId) => {
  chrome.notifications.clear(notificationId);
  chrome.tabs.create({ url: chrome.runtime.getURL('src/ui/app.html') });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return;

  if (message.type === 'SYNC_API_PAYLOAD') {
    handleApiPayload(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === 'SYNC_DOM_ASSIGNMENTS') {
    handleDomAssignments(message)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (message.type === 'REFRESH_BADGE') {
    updateBadge()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (message.type === 'OPEN_DASHBOARD') {
    const url = chrome.runtime.getURL('src/ui/app.html');
    chrome.tabs.query({ url }, (tabs) => {
      if (tabs && tabs.length > 0 && tabs[0].id) {
        chrome.tabs.update(tabs[0].id, { active: true });
        if (tabs[0].windowId) {
          chrome.windows.update(tabs[0].windowId, { focused: true });
        }
      } else {
        chrome.tabs.create({ url });
      }
      sendResponse({ ok: true });
    });
    return true;
  }
});
