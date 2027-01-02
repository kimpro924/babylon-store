/* 바빌론 매점 PWA Service Worker — 앱 셸만 가볍게 캐시, API·주문 데이터는 항상 네트워크 직통
   HTML·manifest는 HTTP 캐시(max-age=600)까지 건너뛰고 항상 최신본(no-store)을 받는다.
   v23(v24): 카톡형 백그라운드 웹 푸시 — push 이벤트로 알림 표시 + notificationclick 으로 앱 창 포커스/열기 */
var CACHE_NAME = 'babylon-maejeom-shell-v39';
var SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon.png'
];
var SCOPE_PATH = new URL('./', self.location.href).pathname;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return Promise.all(SHELL.map(function (u) {
        /* install 때도 HTTP 캐시를 건너뛰고 새 셸을 받는다 */
        return fetch(new Request(u, { cache: 'reload' }))
          .then(function (res) {
            if (res && res.ok) return cache.put(u, res);
          })
          .catch(function () {});
      }));
    })
      .catch(function () {})
      .then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) {
        return Promise.all(keys.filter(function (k) { return k !== CACHE_NAME; })
          .map(function (k) { return caches.delete(k); }));
      })
      .then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('fetch', function (event) {
  var req = event.request;
  if (req.method !== 'GET') return; // POST(주문·정산 등)는 절대 캐시하지 않는다
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // Apps Script API(script.google.com)는 항상 네트워크 직통

  var path = url.pathname;
  var isShellPage = req.mode === 'navigate' ||
    path === SCOPE_PATH ||
    path === SCOPE_PATH + 'index.html' ||
    path === SCOPE_PATH + 'manifest.json';

  if (isShellPage) {
    /* HTML·manifest는 브라우저 HTTP 캐시(max-age=600)를 건너뛰고 항상 네트워크 최신본 직통 */
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then(function (res) {
          if (res && res.ok) {
            var copy = res.clone();
            caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); }).catch(function () {});
          }
          return res;
        })
        .catch(function () {
          return caches.match(req).then(function (hit) {
            if (hit) return hit;
            if (req.mode === 'navigate') return caches.match('./index.html');
            return new Response('오프라인 상태예요.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
          });
        })
    );
    return;
  }

  // 나머지 앱 셸(아이콘 등)은 네트워크 우선 → 오프라인일 때만 캐시 폴백
  event.respondWith(
    fetch(req)
      .then(function (res) {
        if (res && res.ok) {
          var copy = res.clone();
          caches.open(CACHE_NAME).then(function (cache) { cache.put(req, copy); }).catch(function () {});
        }
        return res;
      })
      .catch(function () {
        return caches.match(req).then(function (hit) {
          if (hit) return hit;
          return new Response('오프라인 상태예요.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        });
      })
  );
});

/* ════════════ v23(v24): 카톡형 백그라운드 웹 푸시 ════════════ */
/* 페이로드: { title, body, url, tag, icon, data? } — Cloudflare Worker /send · /chat/notify 가 암호화해 보낸다 */
self.addEventListener('push', function (event) {
  var payload = {};
  try {
    if (event.data) payload = event.data.json() || {};
  } catch (e) {
    try { payload = { body: event.data.text() }; } catch (e2) { payload = {}; }
  }
  if (!payload || typeof payload !== 'object') payload = {};
  var title = payload.title || '바빌론 매점';
  var body = payload.body || '';
  var url = payload.url || './';
  var tag = payload.tag || 'babylon-notify';
  var icon = payload.icon || './icons/icon-192.png';
  var extra = (payload.data && typeof payload.data === 'object') ? payload.data : {};
  var options = {
    body: body,
    tag: tag,
    icon: icon,
    badge: payload.badge || icon,
    vibrate: [600, 120, 600, 120, 600],
    renotify: true,
    data: { url: url, extra: extra }
  };
  event.waitUntil(
    self.registration.showNotification(title, options).catch(function () {})
  );
  /* v26.6: 열려 있는 모든 앱 창(PC·폰)에 즉시 갱신 신호 — 푸시 받은 순간 새로고침 */
  var syncMsg = {
    type: 'BABYLON_PUSH_SYNC',
    data: { title: title, body: body, tag: tag, url: url, kind: (extra && extra.kind) ? String(extra.kind) : '' }
  };
  try {
    event.waitUntil(
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
        for (var i = 0; i < list.length; i++) {
          try { if (list[i] && typeof list[i].postMessage === 'function') list[i].postMessage(syncMsg); } catch (e) {}
        }
      }).catch(function () {})
    );
  } catch (eSync) {}
});

/* 알림 탭 → 열려 있는 앱 창 포커스, 없으면 앱 열기 */
self.addEventListener('notificationclick', function (event) {
  try { event.notification.close(); } catch (e) {}
  var d = (event.notification && event.notification.data) || {};
  var url = d.url || './';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        var c = list[i];
        if (c && c.url && c.url.indexOf(self.registration.scope) === 0) {
          try {
            if (typeof c.focus === 'function') return c.focus().then(function () { return c; }).catch(function () { return c; });
          } catch (e) { return c; }
          return c;
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(url);
      return null;
    })
  );
});
