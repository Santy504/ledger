// Catering Ledger offline support. Change VERSION whenever you upload new files.
const VERSION = 'ledger-v17';
const FONTS = ['IBMPlexSans-latin-3', 'IBMPlexSans-latin-ext-2', 'HankenGrotesk-latin-1', 'HankenGrotesk-latin-ext-0', 'SplineSansMono-latin-5', 'SplineSansMono-latin-ext-4', 'ZillaSlab-latin-7', 'ZillaSlab-latin-9', 'ZillaSlab-latin-11', 'ZillaSlab-latin-ext-6', 'ZillaSlab-latin-ext-8', 'ZillaSlab-latin-ext-10'].map(f => './fonts/' + f + '.woff2');
const SHELL = ['./index.html', './config.js', './runtime.js', './supabase.js', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './nav-kit.css', './nav-kit.js', ...FONTS];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// App files open straight from the phone's saved copy (instant, works offline); a fresh copy is
// fetched in the background and used the next time the app opens. Supabase, Claude and Zoho calls are never cached.
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url); if (u.origin !== location.origin) return;
  const key = r.mode === 'navigate' ? './index.html' : r;
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(key, { ignoreSearch: true });
    const net = fetch(r).then(res => { if (res.ok && res.type === 'basic') c.put(key, res.clone()); return res; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});
