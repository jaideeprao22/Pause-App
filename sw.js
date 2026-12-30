// PAUSE App — Service Worker v3
// FIX 2: Proper offline support — cache-first with network fallback

const CACHE_NAME = 'pause-app-v18-research-questions-consent';

// All files to pre-cache at install time
// NH2 FIX: derive base path from SW location so caching works on any subdirectory.
// On pause.jaideeprao.com, BASE auto-resolves to '/'
const BASE = self.location.pathname.replace(/sw\.js$/, '');

const PRECACHE_ASSETS = [
  BASE,
  BASE + 'index.html',
  BASE + 'terms.html',
  BASE + 'privacy-policy.html',
  BASE + 'style.css',
  BASE + 'manifest.json',
  BASE + 'api.js',
  BASE + 'data.js',
  BASE + 'state.js',
  BASE + 'badges.js',
  BASE + 'notifications.js',
  BASE + 'assessment.js',
  BASE + 'results.js',
  BASE + 'progress.js',
  BASE + 'share.js',
  BASE + 'logbook.js',
  BASE + 'motivation.js',
  BASE + 'weekly.js',
  BASE + 'cbt.js',
  BASE + 'screentime.js',
  BASE + 'app.js',
  BASE + 'nav.js',
  BASE + 'icons/icon-72.png',
  BASE + 'icons/icon-96.png',
  BASE + 'icons/icon-128.png',
  BASE + 'icons/icon-144.png',
  BASE + 'icons/icon-152.png',
  BASE + 'icons/icon-192.png',
  BASE + 'icons/icon-384.png',
  BASE + 'icons/icon-512.png',
  BASE + 'icons/pause_logo.png'
];

// ─── INSTALL ────────────────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      // Add all assets; individual failures won't break install
      return Promise.allSettled(
        PRECACHE_ASSETS.map(url => cache.add(url).catch(err => {
          console.warn('[SW] Could not cache:', url, err);
        }))
      );
    }).then(() => self.skipWaiting())
  );
});

// ─── ACTIVATE ───────────────────────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key !== CACHE_NAME)
          .map(key => {
            console.log('[SW] Deleting old cache:', key);
            return caches.delete(key);
          })
      )
    ).then(() => self.clients.claim())
  );
});

// ─── FETCH ──────────────────────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const req = event.request;

  // Only handle GET requests on our own origin
  if (req.method !== 'GET') return;
  if (!req.url.startsWith(self.location.origin)) return;

  // Skip fonts and external CDNs — let them go to network.
  // API traffic is already excluded by the same-origin guard above (the proxy
  // lives on another origin), and must never be cached: responses are
  // per-user and authenticated.
  const skipPatterns = [
    'googleapis.com',
    'accounts.google.com',
    'fonts.googleapis.com',
    'fonts.gstatic.com',
    'cdn.jsdelivr.net',
    'cdnjs.cloudflare.com'  // Bug B FIX: Tone.js CDN — don't intercept external libraries
  ];
  if (skipPatterns.some(p => req.url.includes(p))) return;

  event.respondWith(
    caches.match(req).then(cached => {
      // Return cached version immediately if available
      if (cached) {
        // Refresh cache in background (stale-while-revalidate)
        fetch(req).then(fresh => {
          if (fresh && fresh.ok) {
            caches.open(CACHE_NAME).then(c => c.put(req, fresh));
          }
        }).catch(() => {});
        return cached;
      }

      // Not in cache — try network
      return fetch(req).then(response => {
        if (!response || !response.ok) return response;
        // Cache successful responses
        const clone = response.clone();
        caches.open(CACHE_NAME).then(c => c.put(req, clone));
        return response;
      }).catch(() => {
        // Network failed and nothing cached. Only do the SPA index.html
        // fallback for HTML navigation requests — returning an HTML body
        // for an image / script / font request gives the browser an
        // unparseable response and renders as a broken asset.
        if (req.mode === 'navigate' || req.destination === 'document') {
          console.warn('[SW] Offline, serving index.html fallback for navigation:', req.url);
          return caches.match(BASE + 'index.html');
        }
        console.warn('[SW] Offline, no cached response for:', req.url);
        return Response.error();
      });
    })
  );
});

// ─── BACKGROUND SYNC (for cloud syncing when back online) ───────────────────
self.addEventListener('sync', event => {
  if (event.tag === 'sync-assessments') {
    console.log('[SW] Background sync triggered');
    // The app's state.js handles the actual sync when back online
  }
});
