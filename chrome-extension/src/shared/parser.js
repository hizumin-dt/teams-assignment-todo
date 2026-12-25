/**
 * Teams 課題データの解析・正規化・重複排除マージエンジン
 *
 * Microsoft Teams (Graph Education API / OneNote Assignments API) の JSON レスポンス、
 * および Teams Web UI の DOM テキスト（日本語・英語）の両方を統一スキーマに正規化する。
 */

/**
 * 安定したフィンガープリントを生成（externalId が取れない DOM スキャン時の重複判定用）
 * @param {string} course
 * @param {string} title
 * @returns {string}
 */
export function buildFingerprint(course, title) {
  const norm = (s) =>
    String(s || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\s\u3000]+/g, ' ')
      .trim();
  return `${norm(course)}::${norm(title)}`;
}

/**
 * 一意なローカルタスク ID を生成
 * @param {string} [prefix]
 * @returns {string}
 */
export function generateTaskId(prefix = 'task') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * HTML 文字列からプレーンテキストを安全に抽出する（正規表現ベースで Service Worker でも動作）
 * @param {string} html
 * @returns {string}
 */
export function stripHtml(html) {
  if (!html || typeof html !== 'string') return '';
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Teams のステータス文字列を標準ステータスに正規化する
 * @param {string | undefined | null} rawStatus
 * @returns {'assigned' | 'submitted' | 'returned' | 'excused' | 'draft'}
 */
export function normalizeTeamsStatus(rawStatus) {
  const s = String(rawStatus || '').toLowerCase().trim();
  if (!s) return 'assigned';
  if (
    s.includes('return') ||
    s.includes('graded') ||
    s.includes('返却') ||
    s.includes('採点')
  ) {
    return 'returned';
  }
  if (
    s.includes('submit') ||
    s.includes('turned') ||
    s.includes('completed') ||
    s.includes('提出済') ||
    s.includes('完了')
  ) {
    return 'submitted';
  }
  if (s.includes('excuse') || s.includes('免除')) {
    return 'excused';
  }
  if (s.includes('draft') || s.includes('下書き')) {
    return 'draft';
  }
  return 'assigned';
}

/**
 * Teams の API ステータスが完了（提出済み）扱いになるか
 * @param {string} teamsStatus
 * @returns {boolean}
 */
export function isCompletedTeamsStatus(teamsStatus) {
  return teamsStatus === 'submitted' || teamsStatus === 'returned' || teamsStatus === 'excused';
}

/**
 * 日本語・英語・ISO8601 の期限テキストを ISO 8601 文字列にパースする
 * @param {string | Date | null | undefined} rawText
 * @param {Date} [referenceDate]
 * @returns {string | null}
 */
export function parseDueDateText(rawText, referenceDate = new Date()) {
  if (!rawText) return null;
  if (rawText instanceof Date) {
    return Number.isNaN(rawText.getTime()) ? null : rawText.toISOString();
  }

  const text = String(rawText).normalize('NFKC').trim();
  if (!text) return null;

  // 1. ISO 8601 直接判定
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    const iso = new Date(text);
    if (!Number.isNaN(iso.getTime())) return iso.toISOString();
  }

  // 時刻抽出ヘルパー (HH:mm または h:mm AM/PM)
  const extractTime = (str) => {
    const ampmMatch = str.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    if (ampmMatch) {
      let hours = parseInt(ampmMatch[1], 10);
      const minutes = parseInt(ampmMatch[2], 10);
      const period = ampmMatch[3].toUpperCase();
      if (period === 'PM' && hours < 12) hours += 12;
      if (period === 'AM' && hours === 12) hours = 0;
      return { hours, minutes };
    }
    const jaAmPm = str.match(/(午前|午後)\s*(\d{1,2})[:時](\d{2})/);
    if (jaAmPm) {
      let hours = parseInt(jaAmPm[2], 10);
      const minutes = parseInt(jaAmPm[3], 10);
      if (jaAmPm[1] === '午後' && hours < 12) hours += 12;
      if (jaAmPm[1] === '午前' && hours === 12) hours = 0;
      return { hours, minutes };
    }
    const hmMatch = str.match(/(\d{1,2}):(\d{2})/);
    if (hmMatch) {
      return {
        hours: Math.min(23, parseInt(hmMatch[1], 10)),
        minutes: Math.min(59, parseInt(hmMatch[2], 10)),
      };
    }
    return { hours: 23, minutes: 59 };
  };

  const { hours, minutes } = extractTime(text);
  const baseYear = referenceDate.getFullYear();

  // 2. 相対表現: 今日 / 明日 / 昨日 / today / tomorrow / yesterday
  const lower = text.toLowerCase();
  if (/今日|本日|\btoday\b/.test(lower)) {
    const d = new Date(baseYear, referenceDate.getMonth(), referenceDate.getDate(), hours, minutes, 0, 0);
    return d.toISOString();
  }
  if (/明日|\btomorrow\b/.test(lower)) {
    const d = new Date(baseYear, referenceDate.getMonth(), referenceDate.getDate() + 1, hours, minutes, 0, 0);
    return d.toISOString();
  }
  if (/昨日|\byesterday\b/.test(lower)) {
    const d = new Date(baseYear, referenceDate.getMonth(), referenceDate.getDate() - 1, hours, minutes, 0, 0);
    return d.toISOString();
  }

  // 3. 日本語 YYYY年M月D日 または YYYY/M/D または YYYY-M-D
  const ymdJa = text.match(/(\d{4})\s*[年/\-.]\s*(\d{1,2})\s*[月/\-.]\s*(\d{1,2})\s*日?/);
  if (ymdJa) {
    const d = new Date(
      parseInt(ymdJa[1], 10),
      parseInt(ymdJa[2], 10) - 1,
      parseInt(ymdJa[3], 10),
      hours,
      minutes,
      0,
      0
    );
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  // 4. 年なし日本語 M月D日 または M/D
  const mdJa = text.match(/(?:^|[^\d])(\d{1,2})\s*[月/]\s*(\d{1,2})\s*日?/);
  if (mdJa) {
    const month = parseInt(mdJa[1], 10);
    const day = parseInt(mdJa[2], 10);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      let year = baseYear;
      const candidate = new Date(year, month - 1, day, hours, minutes, 0, 0);
      // 6ヶ月以上過去になってしまう場合は翌年とみなす（年末年始の課題対策）
      if (candidate.getTime() < referenceDate.getTime() - 180 * 24 * 60 * 60 * 1000) {
        year += 1;
      }
      const d = new Date(year, month - 1, day, hours, minutes, 0, 0);
      if (!Number.isNaN(d.getTime())) return d.toISOString();
    }
  }

  // 5. 英語月名 (Dec 28, 2026 / December 28 / 28 Dec 2026)
  const months = {
    jan: 0, january: 0,
    feb: 1, february: 1,
    mar: 2, march: 2,
    apr: 3, april: 3,
    may: 4,
    jun: 5, june: 5,
    jul: 6, july: 6,
    aug: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, october: 9,
    nov: 10, november: 10,
    dec: 11, december: 11,
  };

  const enMDY = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?/i
  );
  if (enMDY) {
    const monthIdx = months[enMDY[1].toLowerCase()];
    const day = parseInt(enMDY[2], 10);
    let year = enMDY[3] ? parseInt(enMDY[3], 10) : baseYear;
    if (!enMDY[3]) {
      const candidate = new Date(year, monthIdx, day, hours, minutes, 0, 0);
      if (candidate.getTime() < referenceDate.getTime() - 180 * 24 * 60 * 60 * 1000) {
        year += 1;
      }
    }
    const d = new Date(year, monthIdx, day, hours, minutes, 0, 0);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }

  // 6. 最終フォールバック: Date.parse
  const cleaned = text.replace(/^(期限|締切|Due|Closes?)\s*[:：]?\s*/i, '').trim();
  const parsed = new Date(cleaned);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 2020) {
    return parsed.toISOString();
  }

  return null;
}

/**
 * Teams クラス API レスポンスから { [classId]: className } マップを抽出する
 * @param {any} payload
 * @returns {Record<string, string>}
 */
export function extractClassMapFromPayload(payload) {
  const map = {};
  if (!payload || typeof payload !== 'object') return map;

  const list = Array.isArray(payload)
    ? payload
    : Array.isArray(payload.value)
      ? payload.value
      : Array.isArray(payload.classes)
        ? payload.classes
        : [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const id = item.id || item.classId || item.groupId || item.teamId;
    const name = item.displayName || item.name || item.className || item.title;
    if (id && name && typeof name === 'string') {
      map[String(id)] = name.trim();
    }
  }
  return map;
}

/**
 * 単一の Teams API 課題オブジェクトを標準フォーマットへ正規化する
 * @param {object} item
 * @param {Record<string, string>} [classMap]
 * @returns {object | null}
 */
export function normalizeApiAssignment(item, classMap = {}) {
  if (!item || typeof item !== 'object') return null;

  const title = (item.displayName || item.title || item.name || '').trim();
  if (!title) return null;

  // 下書きは学生の ToDo に含めない
  const rawStatus =
    item.submissionStatus ||
    item.submissions?.[0]?.status ||
    item.status ||
    (item.submittedDateTime ? 'submitted' : '') ||
    (item.returnedDateTime ? 'returned' : '');

  const teamsStatus = normalizeTeamsStatus(rawStatus);
  if (teamsStatus === 'draft') return null;

  const classId = item.classId || item.teamId || item.courseId || item.class?.id || '';
  const course =
    item.className ||
    item.courseName ||
    item.class?.displayName ||
    item.teamName ||
    (classId && classMap[String(classId)]) ||
    '未分類のクラス';

  const dueDate = parseDueDateText(
    item.dueDateTime || item.dueDate || item.closeDateTime || item.deadline
  );

  const instructionsRaw =
    typeof item.instructions === 'string'
      ? item.instructions
      : item.instructions?.content || item.description || '';

  const points =
    typeof item.grading?.maxPoints === 'number'
      ? item.grading.maxPoints
      : typeof item.maxPoints === 'number'
        ? item.maxPoints
        : typeof item.points === 'number'
          ? item.points
          : null;

  const externalId = item.id || item.assignmentId ? String(item.id || item.assignmentId) : null;
  const webUrl = item.webUrl || item.url || item.deepLink || null;

  return {
    externalId,
    classId: classId ? String(classId) : null,
    title,
    course: String(course).trim(),
    dueDate,
    teamsStatus,
    completed: isCompletedTeamsStatus(teamsStatus),
    instructions: stripHtml(instructionsRaw).slice(0, 1200),
    points,
    webUrl,
    source: 'teams',
  };
}

/**
 * Teams API の任意の JSON ペイロードから課題配列を再帰的に抽出・正規化する
 * @param {any} payload
 * @param {Record<string, string>} [classMap]
 * @returns {Array<object>}
 */
export function extractAssignmentsFromApiPayload(payload, classMap = {}) {
  if (!payload || typeof payload !== 'object') return [];

  // まずペイロード自体にクラス情報が含まれていればマージ
  const mergedClassMap = { ...classMap, ...extractClassMapFromPayload(payload) };

  const candidates = [];
  const collect = (node, depth = 0) => {
    if (!node || depth > 5) return;
    if (Array.isArray(node)) {
      for (const el of node) collect(el, depth + 1);
      return;
    }
    if (typeof node !== 'object') return;

    // 課題オブジェクトの特徴: dueDateTime / closeDateTime / assignDateTime / allowLateSubmissions などを持つ
    const looksLikeAssignment =
      (node.displayName || node.title) &&
      (node.dueDateTime !== undefined ||
        node.closeDateTime !== undefined ||
        node.assignDateTime !== undefined ||
        node.allowLateSubmissions !== undefined ||
        node.submissions !== undefined ||
        node.grading !== undefined);

    if (looksLikeAssignment) {
      candidates.push(node);
      return;
    }

    // コンテナ配列を探索
    const keys = ['value', 'assignments', 'items', 'data', 'results', 'upcoming', 'pastDue', 'completed'];
    for (const k of keys) {
      if (node[k]) collect(node[k], depth + 1);
    }
  };

  collect(payload, 0);

  const normalized = [];
  const seen = new Set();
  for (const raw of candidates) {
    const item = normalizeApiAssignment(raw, mergedClassMap);
    if (!item) continue;
    const dedupKey = item.externalId || buildFingerprint(item.course, item.title);
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    normalized.push(item);
  }
  return normalized;
}

/**
 * 既存の ToDo リストに Teams から取得した課題を重複排除してマージする。
 * ユーザーが追加したメモ・サブタスク・優先度・手動チェックを破壊しない。
 *
 * @param {Array<object>} existingTasks
 * @param {Array<object>} incomingAssignments
 * @param {string} [nowIso]
 * @returns {{ tasks: Array<object>, addedCount: number, updatedCount: number, skippedCount: number }}
 */
export function mergeAssignments(existingTasks, incomingAssignments, nowIso = new Date().toISOString()) {
  const tasks = existingTasks.map((t) => ({ ...t }));
  const byExternalId = new Map();
  const byFingerprint = new Map();

  tasks.forEach((task, index) => {
    if (task.externalId) byExternalId.set(String(task.externalId), index);
    byFingerprint.set(buildFingerprint(task.course, task.title), index);
  });

  let addedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const incoming of incomingAssignments) {
    if (!incoming || !incoming.title) {
      skippedCount += 1;
      continue;
    }

    const fp = buildFingerprint(incoming.course, incoming.title);
    let existingIndex =
      incoming.externalId && byExternalId.has(String(incoming.externalId))
        ? byExternalId.get(String(incoming.externalId))
        : byFingerprint.get(fp);

    if (existingIndex !== undefined) {
      const prev = tasks[existingIndex];
      const nextTeamsStatus = incoming.teamsStatus || prev.teamsStatus || 'assigned';
      const teamsSaysDone = isCompletedTeamsStatus(nextTeamsStatus);

      // Teams 側が提出済みになったら自動で完了にする。
      // 未提出の場合は、ユーザーが手動でチェックした状態を維持する。
      const nextCompleted = teamsSaysDone ? true : Boolean(prev.completed);

      // クラス名が「未分類のクラス」から具体的な教科名に解決できた場合は更新
      const nextCourse =
        incoming.course && incoming.course !== '未分類のクラス'
          ? incoming.course
          : prev.course || '未分類のクラス';

      const changed =
        prev.title !== incoming.title ||
        prev.course !== nextCourse ||
        prev.dueDate !== (incoming.dueDate ?? prev.dueDate) ||
        prev.teamsStatus !== nextTeamsStatus ||
        prev.completed !== nextCompleted ||
        (incoming.webUrl && prev.webUrl !== incoming.webUrl) ||
        (incoming.instructions && !prev.instructions);

      tasks[existingIndex] = {
        ...prev,
        externalId: incoming.externalId || prev.externalId || null,
        classId: incoming.classId || prev.classId || null,
        title: incoming.title,
        course: nextCourse,
        dueDate: incoming.dueDate ?? prev.dueDate ?? null,
        teamsStatus: nextTeamsStatus,
        completed: nextCompleted,
        completedAt: nextCompleted ? prev.completedAt || nowIso : null,
        instructions: incoming.instructions || prev.instructions || '',
        points: incoming.points ?? prev.points ?? null,
        webUrl: incoming.webUrl || prev.webUrl || null,
        lastSyncedAt: nowIso,
        updatedAt: changed ? nowIso : prev.updatedAt,
      };

      if (changed) {
        updatedCount += 1;
      } else {
        skippedCount += 1;
      }
    } else {
      const teamsStatus = incoming.teamsStatus || 'assigned';
      const completed = Boolean(incoming.completed || isCompletedTeamsStatus(teamsStatus));
      const newTask = {
        id: generateTaskId('teams'),
        externalId: incoming.externalId || null,
        classId: incoming.classId || null,
        title: incoming.title,
        course: incoming.course || '未分類のクラス',
        dueDate: incoming.dueDate || null,
        teamsStatus,
        completed,
        completedAt: completed ? nowIso : null,
        priority: 'medium',
        instructions: incoming.instructions || '',
        points: incoming.points ?? null,
        webUrl: incoming.webUrl || null,
        notes: '',
        subtasks: [],
        source: incoming.source || 'teams',
        notifiedLevels: [],
        createdAt: nowIso,
        updatedAt: nowIso,
        lastSyncedAt: nowIso,
      };

      const newIndex = tasks.length;
      tasks.push(newTask);
      if (newTask.externalId) byExternalId.set(String(newTask.externalId), newIndex);
      byFingerprint.set(buildFingerprint(newTask.course, newTask.title), newIndex);
      addedCount += 1;
    }
  }

  return { tasks, addedCount, updatedCount, skippedCount };
}
