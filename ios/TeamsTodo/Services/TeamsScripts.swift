import Foundation

/// WKWebView の全フレーム（iframe を含む）へ注入する JavaScript 群
enum TeamsScripts {
    static let messageHandlerName = "teamsTodoSync"

    /// documentStart で注入: fetch / XMLHttpRequest の Teams 課題 API レスポンスを非破壊傍受
    static let networkInterceptorJS: String = #"""
    (function() {
      if (window.__TEAMS_TODO_IOS_INTERCEPTOR__) return;
      window.__TEAMS_TODO_IOS_INTERCEPTOR__ = true;

      const RELEVANT_PATTERNS = [
        /assignments\.onenote\.com\/api\//i,
        /assignments\.microsoft\.com\/api\//i,
        /\/edu\/(?:me\/)?assignments/i,
        /\/edu\/classes/i,
        /\/education\/(?:me\/)?assignments/i,
        /\/education\/classes/i,
        /\/assignments\/(?:me|classes|submissions)/i,
        /\/api\/v\d+(?:\.\d+)?\/edu\//i
      ];

      function isRelevant(url) {
        if (!url || typeof url !== 'string') return false;
        return RELEVANT_PATTERNS.some((re) => re.test(url));
      }

      function classify(url) {
        const lower = String(url || '').toLowerCase();
        if (/\/classes(?:\?|$|\/?(?:\?|$))/.test(lower) && !lower.includes('assignment')) return 'classes';
        if (lower.includes('submission')) return 'submissions';
        return 'assignments';
      }

      function postToNative(obj) {
        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.teamsTodoSync) {
            window.webkit.messageHandlers.teamsTodoSync.postMessage(JSON.stringify(obj));
          }
        } catch (e) {}
      }

      const origFetch = window.fetch;
      if (typeof origFetch === 'function') {
        window.fetch = function(input, init) {
          const url = typeof input === 'string' ? input : (input && input.url ? input.url : '');
          const p = origFetch.apply(this, arguments);
          if (isRelevant(url)) {
            p.then((res) => {
              try {
                if (!res || !res.ok) return;
                const ct = res.headers && res.headers.get('content-type') || '';
                if (!ct.includes('json')) return;
                res.clone().json().then((json) => {
                  postToNative({
                    type: 'api_payload',
                    kind: classify(url),
                    url: String(url).slice(0, 400),
                    pageUrl: window.location.href,
                    payload: json
                  });
                }).catch(() => {});
              } catch (e) {}
            }).catch(() => {});
          }
          return p;
        };
      }

      const origOpen = XMLHttpRequest.prototype.open;
      const origSend = XMLHttpRequest.prototype.send;
      XMLHttpRequest.prototype.open = function(method, url) {
        this.__ttUrl = typeof url === 'string' ? url : String(url || '');
        return origOpen.apply(this, arguments);
      };
      XMLHttpRequest.prototype.send = function() {
        if (isRelevant(this.__ttUrl)) {
          this.addEventListener('load', function() {
            try {
              if (this.status < 200 || this.status >= 300) return;
              const ct = this.getResponseHeader('content-type') || '';
              if (!ct.includes('json')) return;
              if (this.responseText && this.responseText.length < 4000000) {
                const json = JSON.parse(this.responseText);
                postToNative({
                  type: 'api_payload',
                  kind: classify(this.__ttUrl),
                  url: String(this.__ttUrl).slice(0, 400),
                  pageUrl: window.location.href,
                  payload: json
                });
              }
            } catch (e) {}
          });
        }
        return origSend.apply(this, arguments);
      };
    })();
    """#

    /// documentEnd で注入: DOM フォールバックスキャナー + 手動スキャン関数 window.__teamsTodoScanDomNow()
    static let domScannerJS: String = #"""
    (function() {
      if (window.__TEAMS_TODO_IOS_DOM__) return;
      window.__TEAMS_TODO_IOS_DOM__ = true;

      const CARD_SELECTORS = [
        '[data-test="assignment-card"]',
        '[data-tid="assignment-card"]',
        '[data-tid*="assignment-row"]',
        '[data-tid*="assignment-item"]',
        '[class*="assignment-card"]',
        '[class*="assignmentCard"]',
        '[role="listitem"][class*="assignment"]',
        'button[aria-label*="期限"]',
        'button[aria-label*="Due"]'
      ];

      const DUE_REGEX = /(?:期限|締切|Due|Closes?|まで|今日|明日|today|tomorrow|\d{1,2}月\d{1,2}日|\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}:\d{2})/i;
      const POINTS_REGEX = /(\d+(?:\.\d+)?)\s*(?:点|pts?|points?)/i;
      let lastSig = '';
      let timer = null;

      function inferTabStatus() {
        const tab = document.querySelector('[role="tab"][aria-selected="true"]');
        const t = (tab && tab.textContent || '').toLowerCase();
        if (/完了|提出済|completed|turned in|graded/.test(t)) return 'submitted';
        return 'assigned';
      }

      function scanDom(force) {
        const defaultStatus = inferTabStatus();
        const els = new Set();
        for (const sel of CARD_SELECTORS) {
          try { document.querySelectorAll(sel).forEach((el) => els.add(el)); } catch (e) {}
        }

        const items = [];
        const seen = new Set();
        for (const el of els) {
          const aria = el.getAttribute('aria-label') || '';
          const lines = (el.innerText || '').split('\n').map((s) => s.trim()).filter((s) => s && s.length < 240);
          if (!lines.length && !aria) continue;

          const titleEl = el.querySelector('[data-test*="title"], [data-tid*="title"], [class*="title"], h3, h4, strong');
          let title = (titleEl && titleEl.textContent || '').trim();
          const courseEl = el.querySelector('[data-test*="class"], [data-tid*="class"], [class*="className"], [class*="course"]');
          let course = (courseEl && courseEl.textContent || '').trim();
          const dueEl = el.querySelector('[data-test*="due"], [data-tid*="due"], [class*="dueDate"], time');
          let dueText = (dueEl && (dueEl.getAttribute('datetime') || dueEl.textContent) || '').trim();

          if (!title && lines.length) title = lines.find((l) => !DUE_REGEX.test(l) && !POINTS_REGEX.test(l)) || lines[0];
          if (!dueText) dueText = lines.find((l) => l !== title && DUE_REGEX.test(l)) || '';
          if (!course) course = lines.find((l) => l !== title && l !== dueText && !POINTS_REGEX.test(l)) || '';

          if (!title || title.length < 2) continue;
          if (/^(課題|Assignments|今後の予定|期限切れ|完了|読み込み|もっと見る|Load more)$/i.test(title)) continue;

          const full = aria + ' ' + lines.join(' ');
          let status = defaultStatus;
          if (/返却済|採点済|returned|graded/i.test(full)) status = 'returned';
          else if (/提出済|完了|turned in|submitted|completed/i.test(full)) status = 'submitted';

          const pm = full.match(POINTS_REGEX);
          const points = pm ? parseFloat(pm[1]) : null;
          const anchor = el.tagName === 'A' ? el : el.querySelector('a[href]');

          const key = (course + '::' + title).toLowerCase();
          if (seen.has(key)) continue;
          seen.add(key);

          items.push({
            title: title,
            course: course || '未分類のクラス',
            dueText: dueText,
            teamsStatus: status,
            points: points,
            webUrl: (anchor && anchor.href) || window.location.href
          });
        }

        if (!items.length) return 0;
        const sig = items.map((i) => i.course + '|' + i.title + '|' + i.dueText + '|' + i.teamsStatus).join(';;');
        if (!force && sig === lastSig) return items.length;
        lastSig = sig;

        try {
          if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.teamsTodoSync) {
            window.webkit.messageHandlers.teamsTodoSync.postMessage(JSON.stringify({
              type: 'dom_items',
              pageUrl: window.location.href,
              items: items
            }));
          }
        } catch (e) {}
        return items.length;
      }

      window.__teamsTodoScanDomNow = function() { return scanDom(true); };

      if (document.body) {
        const obs = new MutationObserver(() => {
          clearTimeout(timer);
          timer = setTimeout(() => scanDom(false), 1800);
        });
        obs.observe(document.body, { childList: true, subtree: true });
        setTimeout(() => scanDom(false), 2600);
      }
    })();
    """#
}
