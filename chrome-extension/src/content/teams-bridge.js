/**
 * Teams Assignment Content Bridge (ISOLATED world)
 *
 * 1. network-interceptor.js から postMessage で届く API ペイロードを Service Worker へ中継
 * 2. フォールバックとして Teams 課題画面の DOM から課題カードを解析（MutationObserver + 手動スキャン）
 * 3. 同期結果を Teams 画面の右下に控えめなトーストで通知
 */
(function initTeamsTodoBridge() {
  if (window.__TEAMS_TODO_BRIDGE_INSTALLED__) return;
  window.__TEAMS_TODO_BRIDGE_INSTALLED__ = true;

  const MESSAGE_SOURCE = 'TEAMS_TODO_INTERCEPTOR_V1';
  let lastDomSignature = '';
  let domScanTimer = null;

  // --- 1. Network Interceptor からの受信 ---
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== MESSAGE_SOURCE) return;

    chrome.runtime
      .sendMessage({
        type: 'SYNC_API_PAYLOAD',
        kind: msg.kind,
        url: msg.url,
        pageUrl: msg.pageUrl || window.location.href,
        payload: msg.payload,
      })
      .then((res) => {
        if (res && res.showToast && (res.addedCount > 0 || res.updatedCount > 0)) {
          showSyncToast(res.addedCount, res.updatedCount);
        }
      })
      .catch(() => {});
  });

  // --- 2. DOM フォールバックスキャナー ---
  const CARD_SELECTORS = [
    '[data-test="assignment-card"]',
    '[data-tid="assignment-card"]',
    '[data-tid*="assignment-row"]',
    '[data-tid*="assignment-item"]',
    '[class*="assignment-card"]',
    '[class*="assignmentCard"]',
    '[role="listitem"][class*="assignment"]',
    'button[aria-label*="期限"]',
    'button[aria-label*="Due"]',
  ];

  const DUE_LINE_REGEX = /(?:期限|締切|Due|Closes?|まで|今日|明日|today|tomorrow|\d{1,2}月\d{1,2}日|\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}:\d{2})/i;
  const POINTS_REGEX = /(\d+(?:\.\d+)?)\s*(?:点|pts?|points?)/i;

  function inferTabStatus() {
    const selectedTab = document.querySelector('[role="tab"][aria-selected="true"]');
    const tabText = (selectedTab?.textContent || '').toLowerCase();
    if (/完了|提出済|completed|turned in|graded/.test(tabText)) {
      return 'submitted';
    }
    return 'assigned';
  }

  function extractFromCardElement(el, defaultStatus) {
    const ariaLabel = el.getAttribute('aria-label') || '';
    const rawLines = (el.innerText || '')
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && s.length < 240);

    if (rawLines.length === 0 && !ariaLabel) return null;

    // タイトル候補（専用セレクタ優先、なければ最初の非ラベル行）
    const titleEl = el.querySelector(
      '[data-test*="title"], [data-tid*="title"], [class*="title"], h3, h4, strong'
    );
    let title = (titleEl?.textContent || '').trim();

    const courseEl = el.querySelector(
      '[data-test*="class"], [data-tid*="class"], [class*="className"], [class*="course"]'
    );
    let course = (courseEl?.textContent || '').trim();

    const dueEl = el.querySelector(
      '[data-test*="due"], [data-tid*="due"], [class*="dueDate"], time'
    );
    let dueText = (dueEl?.getAttribute('datetime') || dueEl?.textContent || '').trim();

    // ヒューリスティック補完
    if (!title && rawLines.length > 0) {
      title = rawLines.find((line) => !DUE_LINE_REGEX.test(line) && !POINTS_REGEX.test(line)) || rawLines[0];
    }

    if (!dueText) {
      dueText = rawLines.find((line) => line !== title && DUE_LINE_REGEX.test(line)) || '';
    }

    if (!course) {
      course =
        rawLines.find(
          (line) =>
            line !== title &&
            line !== dueText &&
            !POINTS_REGEX.test(line) &&
            !/^(期限切れ|未提出|提出済み|返却済み|Past due|Completed|Turned in)$/i.test(line)
        ) || '';
    }

    // ステータス判定
    const fullText = `${ariaLabel} ${rawLines.join(' ')}`;
    let teamsStatus = defaultStatus;
    if (/返却済|採点済|returned|graded/i.test(fullText)) {
      teamsStatus = 'returned';
    } else if (/提出済|完了|turned in|submitted|completed/i.test(fullText)) {
      teamsStatus = 'submitted';
    }

    // 配点抽出
    const pointsMatch = fullText.match(POINTS_REGEX);
    const points = pointsMatch ? parseFloat(pointsMatch[1]) : null;

    // リンク抽出
    const anchor = el.tagName === 'A' ? el : el.querySelector('a[href]');
    const webUrl = anchor?.href || window.location.href;

    if (!title || title.length < 2) return null;
    // ナビゲーションボタン等の誤検出除外
    if (/^(課題|Assignments|今後の予定|期限切れ|完了|読み込み|もっと見る|Load more)$/i.test(title)) {
      return null;
    }

    return {
      title,
      course: course || '未分類のクラス',
      dueText,
      teamsStatus,
      points,
      webUrl,
      source: 'teams',
    };
  }

  function scanDomForAssignments() {
    const defaultStatus = inferTabStatus();
    const matchedElements = new Set();

    for (const selector of CARD_SELECTORS) {
      try {
        document.querySelectorAll(selector).forEach((el) => matchedElements.add(el));
      } catch {
        // invalid selector guard
      }
    }

    const items = [];
    const seen = new Set();
    for (const el of matchedElements) {
      const parsed = extractFromCardElement(el, defaultStatus);
      if (!parsed) continue;
      const key = `${parsed.course}::${parsed.title}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(parsed);
    }
    return items;
  }

  function runDomSync(force = false) {
    const items = scanDomForAssignments();
    if (items.length === 0) return Promise.resolve({ found: 0, addedCount: 0, updatedCount: 0 });

    const signature = items.map((i) => `${i.course}|${i.title}|${i.dueText}|${i.teamsStatus}`).join(';;');
    if (!force && signature === lastDomSignature) {
      return Promise.resolve({ found: items.length, addedCount: 0, updatedCount: 0, cached: true });
    }
    lastDomSignature = signature;

    return chrome.runtime
      .sendMessage({
        type: 'SYNC_DOM_ASSIGNMENTS',
        items,
        pageUrl: window.location.href,
      })
      .then((res) => {
        if (res && res.showToast && (res.addedCount > 0 || res.updatedCount > 0)) {
          showSyncToast(res.addedCount, res.updatedCount);
        }
        return { found: items.length, ...(res || {}) };
      })
      .catch(() => ({ found: items.length, addedCount: 0, updatedCount: 0 }));
  }

  // MutationObserver で SPA 遷移や課題一覧の遅延レンダリングを監視
  const observer = new MutationObserver(() => {
    clearTimeout(domScanTimer);
    domScanTimer = setTimeout(() => {
      runDomSync(false);
    }, 1800);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
    // 初回ロード後にも軽くスキャン
    setTimeout(() => runDomSync(false), 2500);
  }

  // ポップアップからの「今すぐスキャン」リクエストに応答
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'TRIGGER_DOM_SCAN') {
      runDomSync(true).then((result) => sendResponse(result));
      return true; // async response
    }
  });

  // --- 3. Teams 画面上の控えめな同期トースト (トップフレームのみ表示) ---
  function showSyncToast(addedCount, updatedCount) {
    if (window.top !== window) return; // iframe 内では重複表示しない
    const existing = document.getElementById('teams-todo-sync-toast');
    if (existing) existing.remove();

    const parts = [];
    if (addedCount > 0) parts.push(`${addedCount}件の課題を自動追加`);
    if (updatedCount > 0) parts.push(`${updatedCount}件を更新`);
    if (parts.length === 0) return;

    const toast = document.createElement('div');
    toast.id = 'teams-todo-sync-toast';
    toast.setAttribute('role', 'status');
    toast.style.cssText = [
      'position:fixed',
      'right:20px',
      'bottom:20px',
      'z-index:2147483647',
      'display:flex',
      'align-items:center',
      'gap:10px',
      'padding:11px 16px',
      'border-radius:10px',
      'background:#0f172a',
      'color:#f8fafc',
      'font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans","BIZ UDPGothic",sans-serif',
      'font-size:13px',
      'font-weight:500',
      'box-shadow:0 10px 28px rgba(15,23,42,0.28)',
      'border:1px solid rgba(255,255,255,0.12)',
      'opacity:0',
      'transform:translateY(8px)',
      'transition:opacity 0.22s ease, transform 0.22s ease',
    ].join(';');

    const dot = document.createElement('span');
    dot.style.cssText =
      'width:8px;height:8px;border-radius:50%;background:#14b8a6;flex-shrink:0;';

    const text = document.createElement('span');
    text.textContent = `Teams ToDo: ${parts.join('・')}`;

    toast.appendChild(dot);
    toast.appendChild(text);
    document.body.appendChild(toast);

    requestAnimationFrame(() => {
      toast.style.opacity = '1';
      toast.style.transform = 'translateY(0)';
    });

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      setTimeout(() => toast.remove(), 260);
    }, 3600);
  }
})();
