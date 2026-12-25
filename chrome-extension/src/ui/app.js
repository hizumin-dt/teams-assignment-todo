/**
 * Teams Assignment ToDo — Full-Page Dashboard Controller
 */

import {
  getTasks,
  saveTasks,
  getSettings,
  saveSettings,
  getSyncMeta,
  saveSyncMeta,
  subscribeStorage,
} from '../shared/storage.js';
import { getCourseColor } from '../shared/colors.js';
import {
  getUrgencyGroup,
  isDueWithinHours,
  formatDueCountdown,
  formatDateTimeJa,
  formatRelativeSync,
  toDateTimeLocalValue,
  generateICS,
} from '../shared/format.js';
import { generateTaskId, mergeAssignments } from '../shared/parser.js';
import { createDemoAssignments } from '../shared/demo-data.js';

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

const GROUP_META = {
  overdue:   { label: '期限切れ', tone: 'danger' },
  today:     { label: '今日が締切', tone: 'warning' },
  tomorrow:  { label: '明日が締切', tone: 'warning' },
  week:      { label: '今週中', tone: 'default' },
  later:     { label: '来週以降', tone: 'default' },
  'no-due':  { label: '期限なし', tone: 'default' },
  completed: { label: '提出済み・完了', tone: 'default' },
};

const GROUP_ORDER = ['overdue', 'today', 'tomorrow', 'week', 'later', 'no-due', 'completed'];

const VIEW_LABELS = {
  all:       { title: '未完了すべて', subtitle: '未提出の Teams 課題と個人タスクを期限順に整理' },
  urgent:    { title: '期限間近（48時間以内）', subtitle: '提出が迫っている課題に集中' },
  overdue:   { title: '期限切れ', subtitle: '早めの提出・確認が必要な課題' },
  week:      { title: '今週中', subtitle: '7日以内に締切が来る課題' },
  completed: { title: '提出済み・完了', subtitle: 'Teams で提出済み、または完了チェック済みの課題' },
};

// App State
const state = {
  tasks: [],
  settings: null,
  syncMeta: null,
  activeView: 'all',
  selectedCourse: null,
  searchQuery: '',
  sortBy: 'dueDate',
  selectedTaskId: null,
};

let toastTimer = null;

// --- DOM Helpers ---
const $ = (id) => document.getElementById(id);

function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
  } catch {
    // invalid url
  }
  return null;
}

function showToast(message) {
  const el = $('appToast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2800);
}

function applyTheme(theme) {
  const isDark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
}

function isDarkTheme() {
  return document.documentElement.getAttribute('data-theme') === 'dark';
}

// --- Data & Filtering ---

function getFilteredTasks() {
  const now = new Date();
  const q = state.searchQuery.trim().toLowerCase();

  return state.tasks.filter((task) => {
    // ビューフィルタ
    if (state.activeView === 'completed') {
      if (!task.completed) return false;
    } else {
      if (task.completed) return false;
      if (state.activeView === 'overdue') {
        if (getUrgencyGroup(task, now) !== 'overdue') return false;
      } else if (state.activeView === 'urgent') {
        const g = getUrgencyGroup(task, now);
        if (g !== 'overdue' && !isDueWithinHours(task, 48, now)) return false;
      } else if (state.activeView === 'week') {
        const g = getUrgencyGroup(task, now);
        if (!['overdue', 'today', 'tomorrow', 'week'].includes(g)) return false;
      }
    }

    // 教科フィルタ
    if (state.selectedCourse && task.course !== state.selectedCourse) {
      return false;
    }

    // 検索フィルタ
    if (q) {
      const hay = `${task.title} ${task.course} ${task.notes || ''} ${task.instructions || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function sortTasks(tasks) {
  const list = [...tasks];
  list.sort((a, b) => {
    if (state.sortBy === 'priority') {
      const pa = PRIORITY_RANK[a.priority || 'medium'] ?? 1;
      const pb = PRIORITY_RANK[b.priority || 'medium'] ?? 1;
      if (pa !== pb) return pa - pb;
    } else if (state.sortBy === 'course') {
      const cmp = (a.course || '').localeCompare(b.course || '', 'ja');
      if (cmp !== 0) return cmp;
    } else if (state.sortBy === 'createdAt') {
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    }

    // デフォルト & タイブレーカー: 期限が近い順（期限なしは後ろ）
    const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    if (da !== db) return da - db;
    return (a.title || '').localeCompare(b.title || '', 'ja');
  });
  return list;
}

// --- Rendering ---

function renderAll() {
  renderSidebarCounts();
  renderCourseNav();
  renderSyncCard();
  renderHeader();
  renderSummaryStrip();
  renderTaskList();
  renderCourseDatalist();
  if (state.selectedTaskId) {
    renderDrawer();
  }
}

function renderSidebarCounts() {
  const now = new Date();
  let all = 0;
  let urgent = 0;
  let overdue = 0;
  let week = 0;
  let completed = 0;

  for (const t of state.tasks) {
    if (t.completed) {
      completed += 1;
      continue;
    }
    all += 1;
    const g = getUrgencyGroup(t, now);
    if (g === 'overdue') overdue += 1;
    if (g === 'overdue' || isDueWithinHours(t, 48, now)) urgent += 1;
    if (['overdue', 'today', 'tomorrow', 'week'].includes(g)) week += 1;
  }

  $('count-all').textContent = String(all);
  $('count-urgent').textContent = String(urgent);
  $('count-overdue').textContent = String(overdue);
  $('count-overdue').style.display = overdue > 0 ? '' : 'none';
  $('count-week').textContent = String(week);
  $('count-completed').textContent = String(completed);

  document.querySelectorAll('#viewNav .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.activeView && !state.selectedCourse);
  });
}

function renderCourseNav() {
  const nav = $('courseNav');
  const clearBtn = $('clearCourseFilterBtn');
  clearBtn.style.display = state.selectedCourse ? '' : 'none';

  const courseCounts = new Map();
  for (const t of state.tasks) {
    const name = t.course || '未分類のクラス';
    const current = courseCounts.get(name) || { active: 0, total: 0 };
    current.total += 1;
    if (!t.completed) current.active += 1;
    courseCounts.set(name, current);
  }

  const courses = [...courseCounts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ja'));
  nav.innerHTML = '';

  if (courses.length === 0) {
    const li = document.createElement('li');
    li.style.cssText = 'padding: 8px 10px; font-size: 12px; color: var(--text-muted);';
    li.textContent = '課題が同期されると教科が表示されます';
    nav.appendChild(li);
    return;
  }

  for (const [courseName, counts] of courses) {
    const color = getCourseColor(courseName);
    const li = document.createElement('li');
    const btn = document.createElement('button');
    btn.className = 'nav-item' + (state.selectedCourse === courseName ? ' active' : '');
    btn.addEventListener('click', () => {
      state.selectedCourse = state.selectedCourse === courseName ? null : courseName;
      if (state.selectedCourse && state.activeView === 'completed' && counts.active > 0) {
        state.activeView = 'all';
      }
      closeMobileSidebar();
      renderAll();
    });

    const left = document.createElement('span');
    left.className = 'nav-item-left';

    const dot = document.createElement('span');
    dot.className = 'course-dot';
    dot.style.background = color.dot;

    const text = document.createElement('span');
    text.className = 'nav-item-text';
    text.textContent = courseName;
    text.title = courseName;

    left.append(dot, text);

    const badge = document.createElement('span');
    badge.className = 'nav-count';
    badge.textContent = String(counts.active);

    btn.append(left, badge);
    li.appendChild(btn);
    nav.appendChild(li);
  }
}

function renderCourseDatalist() {
  const dl = $('courseSuggestions');
  const set = new Set(state.tasks.map((t) => t.course).filter(Boolean));
  dl.innerHTML = '';
  for (const c of [...set].sort((a, b) => a.localeCompare(b, 'ja'))) {
    const opt = document.createElement('option');
    opt.value = c;
    dl.appendChild(opt);
  }
}

function renderSyncCard() {
  const meta = state.syncMeta;
  const dot = $('syncStatusDot');
  const text = $('syncMetaText');

  if (meta?.lastSyncAt) {
    dot.classList.remove('idle');
    const sourceLabel =
      meta.lastSource === 'api'
        ? 'API自動取得'
        : meta.lastSource === 'dom'
          ? '画面スキャン'
          : meta.lastSource === 'demo'
            ? 'デモデータ'
            : '手動';
    text.textContent = `最終同期: ${formatRelativeSync(meta.lastSyncAt)} (${sourceLabel})`;
  } else {
    dot.classList.add('idle');
    text.textContent = 'Teams で「課題」タブを開くと自動同期';
  }
}

function renderHeader() {
  if (state.selectedCourse) {
    $('pageTitle').textContent = state.selectedCourse;
    $('pageSubtitle').textContent = `${VIEW_LABELS[state.activeView].title} で絞り込み中`;
  } else {
    const info = VIEW_LABELS[state.activeView] || VIEW_LABELS.all;
    $('pageTitle').textContent = info.title;
    $('pageSubtitle').textContent = info.subtitle;
  }
}

function renderSummaryStrip() {
  const now = new Date();
  const baseTasks = state.selectedCourse
    ? state.tasks.filter((t) => t.course === state.selectedCourse)
    : state.tasks;

  let overdue = 0;
  let soon = 0;
  let remaining = 0;
  let completed = 0;

  for (const t of baseTasks) {
    if (t.completed) {
      completed += 1;
      continue;
    }
    remaining += 1;
    if (getUrgencyGroup(t, now) === 'overdue') overdue += 1;
    if (isDueWithinHours(t, 24, now)) soon += 1;
  }

  const total = baseTasks.length;
  const percent = total > 0 ? Math.round((completed / total) * 100) : 0;

  $('statOverdue').textContent = String(overdue);
  $('statSoon').textContent = String(soon);
  $('statRemaining').textContent = String(remaining);
  $('statDoneRatio').textContent = `${completed}/${total}`;
  $('statPercent').textContent = `${percent}%`;
  $('statProgressFill').style.width = `${percent}%`;
}

function renderTaskList() {
  const container = $('taskContainer');
  container.innerHTML = '';

  const filtered = sortTasks(getFilteredTasks());

  if (state.tasks.length === 0) {
    container.appendChild(createOnboardingEmptyState());
    return;
  }

  if (filtered.length === 0) {
    const box = document.createElement('div');
    box.className = 'empty-state';
    box.innerHTML = `
      <div class="empty-icon">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/><polyline points="22 4 12 14.01 9 11.01"/></svg>
      </div>
      <h2 class="empty-title">該当する課題はありません</h2>
      <p class="empty-desc">検索条件やフィルタを変更するか、新しいタスクを追加してください。</p>
    `;
    container.appendChild(box);
    return;
  }

  // 期限順の時はタイムライングループ表示、それ以外は単一リスト
  const now = new Date();
  if (state.sortBy === 'dueDate' && state.activeView !== 'completed') {
    const groups = new Map();
    for (const task of filtered) {
      const g = getUrgencyGroup(task, now);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(task);
    }

    for (const key of GROUP_ORDER) {
      const list = groups.get(key);
      if (!list || list.length === 0) continue;
      container.appendChild(createTaskGroupSection(GROUP_META[key], list, now));
    }
  } else {
    const label = state.activeView === 'completed' ? '提出済み・完了' : '課題一覧';
    container.appendChild(createTaskGroupSection({ label, tone: 'default' }, filtered, now));
  }
}

function createOnboardingEmptyState() {
  const wrap = document.createElement('div');
  wrap.className = 'empty-state';

  const icon = document.createElement('div');
  icon.className = 'empty-icon';
  icon.innerHTML = `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`;

  const h2 = document.createElement('h2');
  h2.className = 'empty-title';
  h2.textContent = 'Teams の課題を自動で ToDo にまとめます';

  const desc = document.createElement('p');
  desc.className = 'empty-desc';
  desc.textContent =
    '学校の管理者権限や複雑な API 設定は不要です。ブラウザで Microsoft Teams の「課題」タブを開くだけで自動的に取り込まれます。';

  const steps = document.createElement('div');
  steps.className = 'empty-steps';
  steps.innerHTML = `
    <strong>はじめ方（30秒）</strong>
    <ol>
      <li>下のボタンから Microsoft Teams (Web版) を開く</li>
      <li>左メニューの「課題」タブを開く（自動で同期されます）</li>
      <li>この画面に戻ると、期限順・教科別に課題が並びます</li>
    </ol>
  `;

  const actions = document.createElement('div');
  actions.className = 'empty-actions';

  const openTeams = document.createElement('a');
  openTeams.className = 'btn btn-primary';
  openTeams.href = 'https://teams.microsoft.com/';
  openTeams.target = '_blank';
  openTeams.rel = 'noopener noreferrer';
  openTeams.style.textDecoration = 'none';
  openTeams.textContent = 'Microsoft Teams を開く';

  const demoBtn = document.createElement('button');
  demoBtn.className = 'btn btn-secondary';
  demoBtn.textContent = 'デモ課題を読み込んで試す';
  demoBtn.addEventListener('click', loadDemoData);

  actions.append(openTeams, demoBtn);
  wrap.append(icon, h2, desc, steps, actions);
  return wrap;
}

function createTaskGroupSection(meta, tasks, now) {
  const section = document.createElement('div');
  section.className = 'task-group';

  const header = document.createElement('div');
  header.className = 'task-group-header';

  const title = document.createElement('h2');
  title.className = `task-group-title ${meta.tone !== 'default' ? meta.tone : ''}`;
  title.textContent = meta.label;

  const count = document.createElement('span');
  count.className = 'task-group-count';
  count.textContent = `${tasks.length}件`;

  header.append(title, count);

  const listEl = document.createElement('div');
  listEl.className = 'task-list';
  for (const task of tasks) {
    listEl.appendChild(createTaskRow(task, now));
  }

  section.append(header, listEl);
  return section;
}

function createTaskRow(task, now) {
  const row = document.createElement('div');
  row.className = 'task-row';
  if (task.completed) row.classList.add('completed');
  if (task.id === state.selectedTaskId) row.classList.add('selected');

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.className = 'task-check';
  check.checked = Boolean(task.completed);
  check.setAttribute('aria-label', `${task.title} を完了にする`);
  check.addEventListener('click', (e) => e.stopPropagation());
  check.addEventListener('change', () => toggleTaskCompleted(task.id, check.checked));

  const main = document.createElement('div');
  main.className = 'task-row-main';

  const titleLine = document.createElement('div');
  titleLine.className = 'task-title-line';

  const titleEl = document.createElement('span');
  titleEl.className = 'task-title';
  titleEl.textContent = task.title;
  titleLine.appendChild(titleEl);

  if (task.teamsStatus === 'submitted' || task.teamsStatus === 'returned') {
    const pill = document.createElement('span');
    pill.className = `status-pill ${task.teamsStatus}`;
    pill.textContent = task.teamsStatus === 'returned' ? '返却済み' : 'Teams提出済';
    titleLine.appendChild(pill);
  }

  const metaLine = document.createElement('div');
  metaLine.className = 'task-meta-line';

  // 教科チップ
  const color = getCourseColor(task.course);
  const chip = document.createElement('span');
  chip.className = 'course-chip';
  chip.style.background = isDarkTheme() ? color.darkBg : color.bg;
  chip.style.color = isDarkTheme() ? color.darkText : color.text;
  const dot = document.createElement('span');
  dot.className = 'course-dot';
  dot.style.background = color.dot;
  chip.append(dot, document.createTextNode(task.course || '未分類のクラス'));
  metaLine.appendChild(chip);

  // 正確な期限日時
  if (task.dueDate) {
    const exactSpan = document.createElement('span');
    exactSpan.textContent = formatDateTimeJa(new Date(task.dueDate));
    metaLine.appendChild(exactSpan);
  }

  // サブタスク進捗
  if (Array.isArray(task.subtasks) && task.subtasks.length > 0) {
    const doneSub = task.subtasks.filter((s) => s.done).length;
    const subSpan = document.createElement('span');
    subSpan.className = 'subtask-pill';
    subSpan.textContent = `チェック ${doneSub}/${task.subtasks.length}`;
    metaLine.appendChild(subSpan);
  }

  // 配点
  if (typeof task.points === 'number') {
    const pts = document.createElement('span');
    pts.textContent = `${task.points}点`;
    metaLine.appendChild(pts);
  }

  main.append(titleLine, metaLine);

  const right = document.createElement('div');
  right.className = 'task-row-right';

  // カウントダウンバッジ
  if (!task.completed) {
    const cd = formatDueCountdown(task.dueDate, now);
    const dueBadge = document.createElement('span');
    dueBadge.className = `due-badge tone-${cd.tone}`;
    dueBadge.textContent = cd.label;
    dueBadge.title = cd.exact;
    right.appendChild(dueBadge);
  }

  // 優先度スター
  const starBtn = document.createElement('button');
  starBtn.className = `priority-btn ${task.priority === 'high' ? 'high' : ''}`;
  starBtn.title = task.priority === 'high' ? '優先度: 高（クリックで通常へ）' : '優先度を「高」にする';
  starBtn.innerHTML =
    task.priority === 'high'
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>'
      : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>';
  starBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    updateTask(task.id, { priority: task.priority === 'high' ? 'medium' : 'high' });
  });
  right.appendChild(starBtn);

  // Teams 外部リンク
  const safeUrl = sanitizeUrl(task.webUrl);
  if (safeUrl) {
    const link = document.createElement('a');
    link.className = 'teams-link-btn';
    link.href = safeUrl;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.title = 'Teams で開く';
    link.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg><span>Teams</span>';
    link.addEventListener('click', (e) => e.stopPropagation());
    right.appendChild(link);
  }

  row.append(check, main, right);
  row.addEventListener('click', () => openDrawer(task.id));
  return row;
}

// --- Detail Drawer ---

function openDrawer(taskId) {
  state.selectedTaskId = taskId;
  renderDrawer();
  $('drawerBackdrop').classList.add('open');
  $('detailDrawer').classList.add('open');
  renderTaskList();
}

function closeDrawer() {
  state.selectedTaskId = null;
  $('drawerBackdrop').classList.remove('open');
  $('detailDrawer').classList.remove('open');
  renderTaskList();
}

function renderDrawer() {
  const task = state.tasks.find((t) => t.id === state.selectedTaskId);
  if (!task) {
    closeDrawer();
    return;
  }

  $('drawerCheck').checked = Boolean(task.completed);

  const pill = $('drawerStatusPill');
  pill.className = 'status-pill';
  if (task.teamsStatus === 'returned') {
    pill.classList.add('returned');
    pill.textContent = 'Teams 返却済み';
  } else if (task.teamsStatus === 'submitted') {
    pill.classList.add('submitted');
    pill.textContent = 'Teams 提出済み';
  } else if (task.source === 'manual') {
    pill.classList.add('manual');
    pill.textContent = task.completed ? '完了済み（個人）' : '個人タスク';
  } else {
    pill.classList.add(task.completed ? 'submitted' : 'manual');
    pill.textContent = task.completed ? '完了チェック済み' : 'Teams 未提出';
  }

  $('drawerTitleInput').value = task.title || '';
  $('drawerCourseInput').value = task.course || '';
  $('drawerPrioritySelect').value = task.priority || 'medium';
  $('drawerDueInput').value = toDateTimeLocalValue(task.dueDate);
  $('drawerNotesInput').value = task.notes || '';

  const cd = formatDueCountdown(task.dueDate);
  const cdBadge = $('drawerCountdownBadge');
  cdBadge.className = `due-badge tone-${task.completed ? 'neutral' : cd.tone}`;
  cdBadge.textContent = task.completed ? '完了' : cd.label;

  $('drawerPointsBadge').textContent = typeof task.points === 'number' ? `配点 ${task.points}点` : '';

  const instGroup = $('drawerInstructionsGroup');
  if (task.instructions) {
    instGroup.style.display = '';
    $('drawerInstructionsBox').textContent = task.instructions;
  } else {
    instGroup.style.display = 'none';
  }

  // サブタスク一覧
  const subList = $('drawerSubtaskList');
  subList.innerHTML = '';
  const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
  for (const sub of subtasks) {
    const item = document.createElement('div');
    item.className = 'subtask-item';

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-check';
    cb.checked = Boolean(sub.done);
    cb.addEventListener('change', () => {
      const next = subtasks.map((s) => (s.id === sub.id ? { ...s, done: cb.checked } : s));
      updateTask(task.id, { subtasks: next });
    });

    const span = document.createElement('span');
    span.className = `subtask-text ${sub.done ? 'done' : ''}`;
    span.textContent = sub.text;

    const del = document.createElement('button');
    del.className = 'btn-icon';
    del.style.width = '24px';
    del.style.height = '24px';
    del.title = '削除';
    del.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
    del.addEventListener('click', () => {
      const next = subtasks.filter((s) => s.id !== sub.id);
      updateTask(task.id, { subtasks: next });
    });

    item.append(cb, span, del);
    subList.appendChild(item);
  }

  const safeUrl = sanitizeUrl(task.webUrl);
  const link = $('drawerTeamsLink');
  if (safeUrl) {
    link.style.display = '';
    link.href = safeUrl;
  } else {
    link.style.display = 'none';
  }
}

// --- CRUD Operations ---

async function updateTask(taskId, patch) {
  const nowIso = new Date().toISOString();
  state.tasks = state.tasks.map((t) => {
    if (t.id !== taskId) return t;
    const next = { ...t, ...patch, updatedAt: nowIso };
    if ('completed' in patch) {
      next.completedAt = patch.completed ? nowIso : null;
    }
    return next;
  });
  await saveTasks(state.tasks);
  renderAll();
}

async function toggleTaskCompleted(taskId, completed) {
  await updateTask(taskId, { completed });
  showToast(completed ? '課題を完了にしました' : '課題を未完了に戻しました');
}

async function deleteTask(taskId) {
  state.tasks = state.tasks.filter((t) => t.id !== taskId);
  await saveTasks(state.tasks);
  if (state.selectedTaskId === taskId) {
    closeDrawer();
  }
  renderAll();
  showToast('課題を削除しました');
}

async function createManualTask(data) {
  const nowIso = new Date().toISOString();
  const newTask = {
    id: generateTaskId('manual'),
    externalId: null,
    classId: null,
    title: data.title.trim(),
    course: data.course.trim() || '個人タスク',
    dueDate: data.dueDate ? new Date(data.dueDate).toISOString() : null,
    teamsStatus: 'assigned',
    completed: false,
    completedAt: null,
    priority: data.priority || 'medium',
    instructions: '',
    points: null,
    webUrl: null,
    notes: data.notes.trim(),
    subtasks: [],
    source: 'manual',
    notifiedLevels: [],
    createdAt: nowIso,
    updatedAt: nowIso,
    lastSyncedAt: null,
  };
  state.tasks = [newTask, ...state.tasks];
  await saveTasks(state.tasks);
  renderAll();
  showToast('新しいタスクを追加しました');
}

async function loadDemoData() {
  const demo = createDemoAssignments(new Date());
  const { tasks, addedCount, updatedCount } = mergeAssignments(state.tasks, demo);
  state.tasks = tasks;
  await saveTasks(state.tasks);
  state.syncMeta = await saveSyncMeta({
    lastSyncAt: new Date().toISOString(),
    lastAddedCount: addedCount,
    lastUpdatedCount: updatedCount,
    lastSource: 'demo',
  });
  closeSettingsModal();
  renderAll();
  showToast(`デモ課題を読み込みました（新規 ${addedCount}件）`);
}

// --- Settings & Export ---

function openSettingsModal() {
  const s = state.settings;
  $('settingNotifications').checked = Boolean(s.notificationsEnabled);
  $('settingTeamsToast').checked = Boolean(s.showTeamsToast);
  $('settingThemeSelect').value = s.theme || 'system';

  const hours = Array.isArray(s.notifyBeforeHours) ? s.notifyBeforeHours : [24, 3, 1];
  document.querySelectorAll('#notifyTimingChips .toggle-chip').forEach((chip) => {
    const h = Number(chip.dataset.hours);
    chip.classList.toggle('active', hours.includes(h));
  });

  $('settingsModalBackdrop').classList.add('open');
}

function closeSettingsModal() {
  $('settingsModalBackdrop').classList.remove('open');
}

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function closeMobileSidebar() {
  $('sidebar').classList.remove('mobile-open');
}

// --- Event Wiring ---

function bindEvents() {
  // ビュー切替
  document.querySelectorAll('#viewNav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeView = btn.dataset.view;
      state.selectedCourse = null;
      closeMobileSidebar();
      renderAll();
    });
  });

  $('clearCourseFilterBtn').addEventListener('click', () => {
    state.selectedCourse = null;
    renderAll();
  });

  $('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    renderTaskList();
  });

  $('sortSelect').addEventListener('change', async (e) => {
    state.sortBy = e.target.value;
    state.settings = await saveSettings({ defaultSort: state.sortBy });
    renderTaskList();
  });

  $('themeToggleBtn').addEventListener('click', async () => {
    const nextTheme = isDarkTheme() ? 'light' : 'dark';
    state.settings = await saveSettings({ theme: nextTheme });
    applyTheme(nextTheme);
    renderTaskList();
  });

  $('mobileMenuBtn').addEventListener('click', () => {
    $('sidebar').classList.toggle('mobile-open');
  });

  // タスク追加モーダル
  const openAddModal = () => {
    $('addTaskForm').reset();
    if (state.selectedCourse) {
      $('newCourseInput').value = state.selectedCourse;
    }
    $('addModalBackdrop').classList.add('open');
    setTimeout(() => $('newTitleInput').focus(), 40);
  };
  const closeAddModal = () => $('addModalBackdrop').classList.remove('open');

  $('addTaskBtn').addEventListener('click', openAddModal);
  $('closeAddModalBtn').addEventListener('click', closeAddModal);
  $('cancelAddModalBtn').addEventListener('click', closeAddModal);
  $('addModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('addModalBackdrop')) closeAddModal();
  });

  $('addTaskForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = $('newTitleInput').value.trim();
    if (!title) return;
    await createManualTask({
      title,
      course: $('newCourseInput').value,
      priority: $('newPrioritySelect').value,
      dueDate: $('newDueInput').value,
      notes: $('newNotesInput').value,
    });
    closeAddModal();
  });

  // 詳細ドロワー
  $('closeDrawerBtn').addEventListener('click', closeDrawer);
  $('drawerBackdrop').addEventListener('click', closeDrawer);

  $('drawerCheck').addEventListener('change', (e) => {
    if (state.selectedTaskId) toggleTaskCompleted(state.selectedTaskId, e.target.checked);
  });

  $('drawerTitleInput').addEventListener('change', (e) => {
    const v = e.target.value.trim();
    if (state.selectedTaskId && v) updateTask(state.selectedTaskId, { title: v });
  });

  $('drawerCourseInput').addEventListener('change', (e) => {
    if (state.selectedTaskId) {
      updateTask(state.selectedTaskId, { course: e.target.value.trim() || '未分類のクラス' });
    }
  });

  $('drawerPrioritySelect').addEventListener('change', (e) => {
    if (state.selectedTaskId) updateTask(state.selectedTaskId, { priority: e.target.value });
  });

  $('drawerDueInput').addEventListener('change', (e) => {
    if (!state.selectedTaskId) return;
    const dueIso = e.target.value ? new Date(e.target.value).toISOString() : null;
    updateTask(state.selectedTaskId, { dueDate: dueIso, notifiedLevels: [] });
  });

  let notesTimer = null;
  $('drawerNotesInput').addEventListener('input', (e) => {
    if (!state.selectedTaskId) return;
    const id = state.selectedTaskId;
    const val = e.target.value;
    clearTimeout(notesTimer);
    notesTimer = setTimeout(() => updateTask(id, { notes: val }), 350);
  });

  $('subtaskAddForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.selectedTaskId) return;
    const text = $('subtaskAddInput').value.trim();
    if (!text) return;
    const task = state.tasks.find((t) => t.id === state.selectedTaskId);
    if (!task) return;
    const subtasks = [...(task.subtasks || []), { id: generateTaskId('sub'), text, done: false }];
    $('subtaskAddInput').value = '';
    updateTask(task.id, { subtasks });
  });

  $('drawerDeleteBtn').addEventListener('click', () => {
    if (!state.selectedTaskId) return;
    if (window.confirm('この課題を ToDo リストから削除しますか？')) {
      deleteTask(state.selectedTaskId);
    }
  });

  // 設定モーダル
  $('openSettingsBtn').addEventListener('click', openSettingsModal);
  $('closeSettingsModalBtn').addEventListener('click', closeSettingsModal);
  $('doneSettingsBtn').addEventListener('click', closeSettingsModal);
  $('settingsModalBackdrop').addEventListener('click', (e) => {
    if (e.target === $('settingsModalBackdrop')) closeSettingsModal();
  });

  $('settingNotifications').addEventListener('change', async (e) => {
    state.settings = await saveSettings({ notificationsEnabled: e.target.checked });
    showToast(e.target.checked ? '締切通知を有効にしました' : '締切通知をオフにしました');
  });

  $('settingTeamsToast').addEventListener('change', async (e) => {
    state.settings = await saveSettings({ showTeamsToast: e.target.checked });
  });

  $('settingThemeSelect').addEventListener('change', async (e) => {
    state.settings = await saveSettings({ theme: e.target.value });
    applyTheme(e.target.value);
    renderTaskList();
  });

  document.querySelectorAll('#notifyTimingChips .toggle-chip').forEach((chip) => {
    chip.addEventListener('click', async () => {
      const h = Number(chip.dataset.hours);
      const current = new Set(state.settings.notifyBeforeHours || [24, 3, 1]);
      if (current.has(h)) current.delete(h);
      else current.add(h);
      const next = [...current].sort((a, b) => b - a);
      state.settings = await saveSettings({ notifyBeforeHours: next });
      chip.classList.toggle('active', current.has(h));
    });
  });

  $('exportIcsBtn').addEventListener('click', () => {
    const ics = generateICS(state.tasks);
    downloadFile('teams-assignments.ics', ics, 'text/calendar;charset=utf-8');
    showToast('カレンダーファイル (.ics) を出力しました');
  });

  $('exportJsonBtn').addEventListener('click', () => {
    const payload = JSON.stringify({ exportedAt: new Date().toISOString(), tasks: state.tasks }, null, 2);
    downloadFile('teams-todo-backup.json', payload, 'application/json');
    showToast('JSON バックアップを出力しました');
  });

  $('importJsonBtn').addEventListener('click', () => $('importJsonFile').click());
  $('importJsonFile').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const list = Array.isArray(json) ? json : Array.isArray(json.tasks) ? json.tasks : [];
      if (list.length === 0) throw new Error('タスクが見つかりません');
      const { tasks, addedCount, updatedCount } = mergeAssignments(state.tasks, list);
      state.tasks = tasks;
      await saveTasks(state.tasks);
      renderAll();
      showToast(`復元完了（追加 ${addedCount}件・更新 ${updatedCount}件）`);
    } catch (err) {
      showToast(`読み込み失敗: ${err.message}`);
    } finally {
      e.target.value = '';
    }
  });

  $('loadDemoBtn').addEventListener('click', loadDemoData);

  $('clearCompletedBtn').addEventListener('click', async () => {
    const completedCount = state.tasks.filter((t) => t.completed).length;
    if (completedCount === 0) {
      showToast('削除できる完了済み課題はありません');
      return;
    }
    if (!window.confirm(`完了済みの課題 ${completedCount} 件をすべて削除しますか？`)) return;
    state.tasks = state.tasks.filter((t) => !t.completed);
    await saveTasks(state.tasks);
    if (state.selectedTaskId && !state.tasks.some((t) => t.id === state.selectedTaskId)) {
      closeDrawer();
    }
    renderAll();
    showToast(`${completedCount} 件の完了済み課題を削除しました`);
  });

  // Escape キーでモーダル / ドロワーを閉じる
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if ($('addModalBackdrop').classList.contains('open')) closeAddModal();
    else if ($('settingsModalBackdrop').classList.contains('open')) closeSettingsModal();
    else if ($('detailDrawer').classList.contains('open')) closeDrawer();
  });
}

// --- Bootstrap ---

async function init() {
  const [tasks, settings, syncMeta] = await Promise.all([
    getTasks(),
    getSettings(),
    getSyncMeta(),
  ]);

  state.tasks = tasks;
  state.settings = settings;
  state.syncMeta = syncMeta;
  state.sortBy = settings.defaultSort || 'dueDate';

  $('sortSelect').value = state.sortBy;
  applyTheme(settings.theme || 'system');

  bindEvents();
  renderAll();

  // バックグラウンド同期時のリアルタイム再描画
  subscribeStorage(async () => {
    state.tasks = await getTasks();
    state.syncMeta = await getSyncMeta();
    renderAll();
  });

  // 残り時間カウントダウンを1分ごとに更新
  setInterval(() => {
    renderTaskList();
    renderSyncCard();
  }, 60_000);
}

init();
