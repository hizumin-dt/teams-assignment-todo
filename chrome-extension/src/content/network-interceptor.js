/**
 * Teams Assignment Network Interceptor (MAIN world)
 *
 * Teams Web 版および課題 iframe (assignments.onenote.com / teams.microsoft.com 等) の
 * fetch / XMLHttpRequest レスポンスを非破壊で監視し、課題・クラス一覧の JSON を
 * teams-bridge.js へ postMessage で渡す。
 *
 * 元のレスポンス・挙動には一切変更を加えない。
 */
(function initTeamsTodoInterceptor() {
  if (window.__TEAMS_TODO_INTERCEPTOR_INSTALLED__) return;
  window.__TEAMS_TODO_INTERCEPTOR_INSTALLED__ = true;

  const MESSAGE_SOURCE = 'TEAMS_TODO_INTERCEPTOR_V1';

  // Teams / OneNote Assignments / Microsoft Graph Education の関連エンドポイント判定
  const RELEVANT_URL_PATTERNS = [
    /assignments\.onenote\.com\/api\//i,
    /assignments\.microsoft\.com\/api\//i,
    /\/edu\/(?:me\/)?assignments/i,
    /\/edu\/classes/i,
    /\/education\/(?:me\/)?assignments/i,
    /\/education\/classes/i,
    /\/assignments\/(?:me|classes|submissions)/i,
    /\/api\/v\d+(?:\.\d+)?\/edu\//i,
  ];

  function isRelevantUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return RELEVANT_URL_PATTERNS.some((re) => re.test(url));
  }

  function classifyEndpoint(url) {
    const lower = String(url || '').toLowerCase();
    if (/\/classes(?:\?|$|\/?(?:\?|$))/.test(lower) && !lower.includes('assignment')) {
      return 'classes';
    }
    if (lower.includes('submission')) {
      return 'submissions';
    }
    return 'assignments';
  }

  function emitPayload(url, data) {
    try {
      if (!data || typeof data !== 'object') return;
      window.postMessage(
        {
          source: MESSAGE_SOURCE,
          kind: classifyEndpoint(url),
          url: String(url).slice(0, 500),
          pageUrl: window.location.href,
          payload: data,
          capturedAt: Date.now(),
        },
        '*'
      );
    } catch {
      // シリアライズ不能オブジェクト等は安全に無視
    }
  }

  // 1. window.fetch フック
  const originalFetch = window.fetch;
  if (typeof originalFetch === 'function') {
    window.fetch = function patchedFetch(input, init) {
      const requestUrl =
        typeof input === 'string'
          ? input
          : input && typeof input.url === 'string'
            ? input.url
            : '';

      const promise = originalFetch.apply(this, arguments);

      if (isRelevantUrl(requestUrl)) {
        promise
          .then((response) => {
            try {
              if (!response || !response.ok) return;
              const contentType = response.headers?.get('content-type') || '';
              if (!contentType.includes('json')) return;
              const cloned = response.clone();
              cloned
                .json()
                .then((json) => emitPayload(requestUrl, json))
                .catch(() => {});
            } catch {
              // ignore
            }
          })
          .catch(() => {});
      }

      return promise;
    };
  }

  // 2. XMLHttpRequest フック
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function patchedOpen(method, url) {
    this.__teamsTodoUrl = typeof url === 'string' ? url : String(url || '');
    return originalOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function patchedSend() {
    if (isRelevantUrl(this.__teamsTodoUrl)) {
      this.addEventListener('load', function onLoad() {
        try {
          if (this.status < 200 || this.status >= 300) return;
          const ct = this.getResponseHeader('content-type') || '';
          if (!ct.includes('json')) return;
          if (typeof this.responseText === 'string' && this.responseText.length < 5_000_000) {
            const parsed = JSON.parse(this.responseText);
            emitPayload(this.__teamsTodoUrl, parsed);
          }
        } catch {
          // ignore
        }
      });
    }
    return originalSend.apply(this, arguments);
  };
})();
