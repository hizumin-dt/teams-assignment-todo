/**
 * 日時フォーマット、締切カウントダウン、緊急度分類、iCalendar (.ics) エクスポート
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/**
 * @typedef {'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'no-due' | 'completed'} UrgencyGroup
 */

/**
 * 課題の緊急度グループを判定する
 * @param {object} task
 * @param {Date} [now]
 * @returns {UrgencyGroup}
 */
export function getUrgencyGroup(task, now = new Date()) {
  if (task.completed) return 'completed';
  if (!task.dueDate) return 'no-due';

  const due = new Date(task.dueDate);
  if (Number.isNaN(due.getTime())) return 'no-due';

  const diffMs = due.getTime() - now.getTime();
  if (diffMs < 0) return 'overdue';

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTomorrow = startOfToday + DAY_MS;
  const startOfDayAfter = startOfToday + 2 * DAY_MS;
  const endOfWeek = startOfToday + 7 * DAY_MS;

  const dueMs = due.getTime();
  if (dueMs < startOfTomorrow) return 'today';
  if (dueMs < startOfDayAfter) return 'tomorrow';
  if (dueMs < endOfWeek) return 'week';
  return 'later';
}

/**
 * 24時間以内に締切が迫っているか判定する
 * @param {object} task
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isDueWithinHours(task, hours = 24, now = new Date()) {
  if (task.completed || !task.dueDate) return false;
  const due = new Date(task.dueDate);
  if (Number.isNaN(due.getTime())) return false;
  const diff = due.getTime() - now.getTime();
  return diff >= 0 && diff <= hours * HOUR_MS;
}

/**
 * 締切までの残り時間を日本語でわかりやすく表現する
 * @param {string | null | undefined} dueDateIso
 * @param {Date} [now]
 * @returns {{ label: string, tone: 'danger' | 'warning' | 'info' | 'neutral', exact: string }}
 */
export function formatDueCountdown(dueDateIso, now = new Date()) {
  if (!dueDateIso) {
    return { label: '期限なし', tone: 'neutral', exact: '期限未設定' };
  }
  const due = new Date(dueDateIso);
  if (Number.isNaN(due.getTime())) {
    return { label: '期限不明', tone: 'neutral', exact: '' };
  }

  const exact = formatDateTimeJa(due);
  const diffMs = due.getTime() - now.getTime();

  if (diffMs < 0) {
    const absMs = Math.abs(diffMs);
    if (absMs < HOUR_MS) {
      const mins = Math.max(1, Math.floor(absMs / MINUTE_MS));
      return { label: `${mins}分超過`, tone: 'danger', exact };
    }
    if (absMs < DAY_MS) {
      const hrs = Math.floor(absMs / HOUR_MS);
      return { label: `${hrs}時間超過`, tone: 'danger', exact };
    }
    const days = Math.floor(absMs / DAY_MS);
    return { label: `${days}日超過`, tone: 'danger', exact };
  }

  if (diffMs < HOUR_MS) {
    const mins = Math.max(1, Math.ceil(diffMs / MINUTE_MS));
    return { label: `あと ${mins}分`, tone: 'danger', exact };
  }
  if (diffMs < 24 * HOUR_MS) {
    const hrs = Math.floor(diffMs / HOUR_MS);
    const mins = Math.floor((diffMs % HOUR_MS) / MINUTE_MS);
    const label = hrs < 6 && mins > 0 ? `あと ${hrs}時間${mins}分` : `あと ${hrs}時間`;
    return { label, tone: hrs < 6 ? 'danger' : 'warning', exact };
  }
  const days = Math.floor(diffMs / DAY_MS);
  if (days === 1) {
    return { label: `明日 ${formatTimeHM(due)}`, tone: 'warning', exact };
  }
  if (days <= 7) {
    return { label: `あと ${days}日`, tone: 'info', exact };
  }
  return { label: `${due.getMonth() + 1}/${due.getDate()} ${formatTimeHM(due)}`, tone: 'neutral', exact };
}

/**
 * 日時を「M/D (曜) HH:mm」形式で返す
 * @param {Date} date
 * @returns {string}
 */
export function formatDateTimeJa(date) {
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const w = weekdays[date.getDay()];
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${d} (${w}) ${hh}:${mm}`;
}

/**
 * 時刻を「HH:mm」形式で返す
 * @param {Date} date
 * @returns {string}
 */
export function formatTimeHM(date) {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * 相対的な最終同期時刻を表示する
 * @param {string | null | undefined} isoString
 * @param {Date} [now]
 * @returns {string}
 */
export function formatRelativeSync(isoString, now = new Date()) {
  if (!isoString) return '未同期';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '未同期';
  const diffSec = Math.floor((now.getTime() - date.getTime()) / 1000);
  if (diffSec < 60) return 'たった今';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}時間前`;
  return formatDateTimeJa(date);
}

/**
 * ローカルタイムの datetime-local input 用文字列に変換する
 * @param {string | null | undefined} isoString
 * @returns {string}
 */
export function toDateTimeLocalValue(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 課題一覧から iCalendar (.ics) テキストを生成する
 * Google カレンダー / Apple カレンダー / Outlook にそのまま取り込み可能。
 * @param {Array<object>} tasks
 * @returns {string}
 */
export function generateICS(tasks) {
  const escapeICS = (text) =>
    String(text || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');

  const toUtcStamp = (date) => {
    const pad = (n) => String(n).padStart(2, '0');
    return (
      date.getUTCFullYear() +
      pad(date.getUTCMonth() + 1) +
      pad(date.getUTCDate()) +
      'T' +
      pad(date.getUTCHours()) +
      pad(date.getUTCMinutes()) +
      pad(date.getUTCSeconds()) +
      'Z'
    );
  };

  const nowStamp = toUtcStamp(new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Teams Assignment ToDo//JP',
    'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Teams 課題 ToDo',
  ];

  for (const task of tasks) {
    if (!task.dueDate || task.completed) continue;
    const due = new Date(task.dueDate);
    if (Number.isNaN(due.getTime())) continue;
    const start = new Date(due.getTime() - 30 * MINUTE_MS);

    const summary = task.course ? `[${task.course}] ${task.title}` : task.title;
    const descParts = [];
    if (task.course) descParts.push(`教科: ${task.course}`);
    if (task.points) descParts.push(`配点: ${task.points}点`);
    if (task.instructions) descParts.push(`説明: ${task.instructions}`);
    if (task.notes) descParts.push(`メモ: ${task.notes}`);
    if (task.webUrl) descParts.push(`Teams URL: ${task.webUrl}`);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${escapeICS(task.id)}@teams-todo-extension`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${toUtcStamp(start)}`);
    lines.push(`DTEND:${toUtcStamp(due)}`);
    lines.push(`SUMMARY:${escapeICS(summary)}`);
    if (descParts.length > 0) {
      lines.push(`DESCRIPTION:${escapeICS(descParts.join('\n'))}`);
    }
    if (task.webUrl) {
      lines.push(`URL:${task.webUrl}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}
