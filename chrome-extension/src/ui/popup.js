/**
 * Teams Assignment ToDo — Extension Popup Controller
 */

import {
  getTasks,
  saveTasks,
  getSettings,
  getSyncMeta,
  saveSyncMeta,
  isExtensionContext,
  subscribeStorage,
} from '../shared/storage.js';
import { getCourseColor } from '../shared/colors.js';
import {
  getUrgencyGroup,
  isDueWithinHours,
  formatDueCountdown,
  formatRelativeSync,
} from '../shared/format.js';
import { mergeAssignments } from '../shared/parser.js';
import { createDemoAssignments } from '../shared/demo-data.js';

const $ = (id) => document.getElementById(id);

const state = {
  tasks: [],
  syncMeta: null,
  activeTab: 'active',
  selectedCourse: '',
};

let toastTimer = null;

function showToast(msg) {
  const el = $('popupToast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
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

function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') return parsed.href;
  } catch {
    // ignore
  }
  return null;
}

function renderStats() {
  const now = new Date();
  let overdue = 0;
  let soon = 0;
  let active = 0;

  for (const t of state.tasks) {
    if (t.completed) continue;
    active += 1;
    if (getUrgencyGroup(t, now) === 'overdue') overdue += 1;
    if (isDueWithinHours(t, 24, now)) soon += 1;
  }

  $('pStatOverdue').textContent = String(overdue);
  $('pStatSoon').textContent = String(soon);
  $('pStatActive').textContent = String(active);

  $('popupSyncLabel').textContent = state.syncMeta?.lastSyncAt
    ? `最終同期: ${formatRelativeSync(state.syncMeta.lastSyncAt)}`
    : 'Teams を開くと自動同期';
}

function renderCourseSelect() {
  const select = $('popupCourseSelect');
  const courses = [...new Set(state.tasks.map((t) => t.course).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b, 'ja')
  );
  const prev = state.selectedCourse;
  select.innerHTML = '<option value="">すべての教科</option>';
  for (const c of courses) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    select.appendChild(opt);
  }
  select.value = courses.includes(prev) ? prev : '';
  state.selectedCourse = select.value;
}

function renderList() {
  const container = $('popupList');
  container.innerHTML = '';
  const now = new Date();

  if (state.tasks.length === 0) {
    const box = document.createElement('div');
    box.style.cssText =
      'text-align:center; padding:28px 14px; background:var(--bg-surface); border:1px solid var(--border-subtle); border-radius:10px;';

    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700; font-size:13.5px; margin-bottom:6px;';
    title.textContent = 'まだ課題がありません';

    const desc = document.createElement('div');
    desc.style.cssText = 'font-size:12px; color:var(--text-secondary); margin-bottom:14px; line-height:1.55;';
    desc.textContent = 'Microsoft Teams で「課題」タブを開くと自動で取り込まれます。';

    const demoBtn = document.createElement('button');
    demoBtn.className = 'btn btn-secondary btn-sm';
    demoBtn.textContent = 'デモ課題でお試し表示';
    demoBtn.addEventListener('click', async () => {
      const demo = createDemoAssignments(new Date());
      const { tasks, addedCount } = mergeAssignments(state.tasks, demo);
      state.tasks = tasks;
      await saveTasks(state.tasks);
      state.syncMeta = await saveSyncMeta({
        lastSyncAt: new Date().toISOString(),
        lastAddedCount: addedCount,
        lastSource: 'demo',
      });
      renderAll();
      showToast(`デモ課題を ${addedCount}件 読み込みました`);
    });

    box.append(title, desc, demoBtn);
    container.appendChild(box);
    return;
  }

  let items = state.tasks.filter((t) => {
    if (state.selectedCourse && t.course !== state.selectedCourse) return false;
    if (state.activeTab === 'completed') return Boolean(t.completed);
    if (t.completed) return false;
    if (state.activeTab === 'urgent') {
      return getUrgencyGroup(t, now) === 'overdue' || isDueWithinHours(t, 48, now);
    }
    return true;
  });

  items.sort((a, b) => {
    const da = a.dueDate ? new Date(a.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    const db = b.dueDate ? new Date(b.dueDate).getTime() : Number.MAX_SAFE_INTEGER;
    return da - db;
  });

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.style.cssText = 'text-align:center; padding:32px 12px; font-size:12.5px; color:var(--text-muted);';
    empty.textContent =
      state.activeTab === 'urgent'
        ? '期限間近の課題はありません'
        : state.activeTab === 'completed'
          ? '完了済みの課題はありません'
          : '未完了の課題はすべて片付いています';
    container.appendChild(empty);
    return;
  }

  for (const task of items.slice(0, 30)) {
    const card = document.createElement('div');
    card.className = `popup-card ${task.completed ? 'completed' : ''}`;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'task-check';
    cb.style.marginTop = '2px';
    cb.checked = Boolean(task.completed);
    cb.addEventListener('change', async () => {
      const nowIso = new Date().toISOString();
      state.tasks = state.tasks.map((t) =>
        t.id === task.id
          ? { ...t, completed: cb.checked, completedAt: cb.checked ? nowIso : null, updatedAt: nowIso }
          : t
      );
      await saveTasks(state.tasks);
      renderAll();
    });

    const body = document.createElement('div');
    body.className = 'popup-card-body';

    const titleEl = document.createElement('div');
    titleEl.className = 'popup-card-title';
    titleEl.textContent = task.title;
    titleEl.title = task.title;

    const meta = document.createElement('div');
    meta.className = 'popup-card-meta';

    const color = getCourseColor(task.course);
    const chip = document.createElement('span');
    chip.className = 'course-chip';
    chip.style.maxWidth = '155px';
    chip.style.background = isDarkTheme() ? color.darkBg : color.bg;
    chip.style.color = isDarkTheme() ? color.darkText : color.text;
    const dot = document.createElement('span');
    dot.className = 'course-dot';
    dot.style.background = color.dot;
    chip.append(dot, document.createTextNode(task.course || '未分類'));

    const rightWrap = document.createElement('div');
    rightWrap.style.cssText = 'display:flex; align-items:center; gap:5px;';

    if (!task.completed) {
      const cd = formatDueCountdown(task.dueDate, now);
      const due = document.createElement('span');
      due.className = `due-badge tone-${cd.tone}`;
      due.style.fontSize = '11px';
      due.textContent = cd.label;
      due.title = cd.exact;
      rightWrap.appendChild(due);
    }

    const safeUrl = sanitizeUrl(task.webUrl);
    if (safeUrl) {
      const a = document.createElement('a');
      a.href = safeUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'btn-icon';
      a.style.width = '24px';
      a.style.height = '24px';
      a.title = 'Teams で開く';
      a.innerHTML =
        '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>';
      rightWrap.appendChild(a);
    }

    meta.append(chip, rightWrap);
    body.append(titleEl, meta);
    card.append(cb, body);
    container.appendChild(card);
  }
}

function renderAll() {
  renderStats();
  renderCourseSelect();
  renderList();
}

async function triggerCurrentTabScan() {
  if (!isExtensionContext() || !chrome.tabs) {
    showToast('拡張機能として読み込むと Teams タブをスキャンできます');
    return;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = tab?.url || '';
  const isTeams =
    /teams\.microsoft\.com|teams\.cloud\.microsoft|teams\.live\.com|assignments\.onenote\.com|assignments\.microsoft\.com/i.test(
      url
    );

  if (!tab?.id || !isTeams) {
    showToast('Teams の課題ページを開いた状態で押してください');
    return;
  }

  const btn = $('scanNowBtn');
  btn.disabled = true;
  btn.textContent = 'スキャン中...';

  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'TRIGGER_DOM_SCAN' });
    state.tasks = await getTasks();
    state.syncMeta = await getSyncMeta();
    renderAll();

    if (res && (res.addedCount > 0 || res.updatedCount > 0)) {
      showToast(`同期完了（追加 ${res.addedCount}件・更新 ${res.updatedCount}件）`);
    } else if (res && res.found > 0) {
      showToast(`${res.found}件の課題を確認しました（最新です）`);
    } else {
      showToast('課題タブを開いた状態でもう一度お試しください');
    }
  } catch {
    showToast('Teams ページを再読み込みすると自動同期が有効になります');
  } finally {
    btn.disabled = false;
    btn.textContent = '今すぐ同期';
  }
}

function bindEvents() {
  document.querySelectorAll('.popup-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.dataset.tab;
      document.querySelectorAll('.popup-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderList();
    });
  });

  $('popupCourseSelect').addEventListener('change', (e) => {
    state.selectedCourse = e.target.value;
    renderList();
  });

  $('scanNowBtn').addEventListener('click', triggerCurrentTabScan);

  $('openTeamsBtn').addEventListener('click', () => {
    const url = 'https://teams.microsoft.com/';
    if (isExtensionContext() && chrome.tabs) {
      chrome.tabs.create({ url });
    } else {
      window.open(url, '_blank', 'noopener');
    }
  });

  $('openFullAppBtn').addEventListener('click', () => {
    if (isExtensionContext() && chrome.runtime) {
      chrome.runtime.sendMessage({ type: 'OPEN_DASHBOARD' });
    } else {
      window.open('app.html', '_blank');
    }
  });
}

async function init() {
  const [tasks, settings, syncMeta] = await Promise.all([
    getTasks(),
    getSettings(),
    getSyncMeta(),
  ]);
  state.tasks = tasks;
  state.syncMeta = syncMeta;
  applyTheme(settings.theme || 'system');
  bindEvents();
  renderAll();

  subscribeStorage(async () => {
    state.tasks = await getTasks();
    state.syncMeta = await getSyncMeta();
    renderAll();
  });
}

init();
