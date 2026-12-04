// Service worker: the installable app plays offline. Cache-first from a versioned cache
// that holds every file the game needs (FILES). Registered by src/main.js (not with ?debug
// or ?nosw unless ?sw=1, never on file://).
//
// Releasing a change: bump VERSION. The new worker caches the files again and, once it
// takes over, deletes every older floodlight-fives cache. tools/playtest_pwa.mjs checks that
// FILES is exactly the game's files (index.html, src/**/*.js, the atlas, manifest, icons). The
// online server (server/) is not a game file and is not cached.

const VERSION = 'v21';
const CACHE = 'floodlight-fives-' + VERSION;

const FILES = [
  'index.html',
  'manifest.webmanifest',
  'icons/favicon.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'assets/atlas.json',
  'assets/atlas.png',
  'src/audio.js',
  'src/career/data.js',
  'src/career/extras.js',
  'src/career/flow.js',
  'src/career/model.js',
  'src/career/save.js',
  'src/career/schedule.js',
  'src/career/screens.js',
  'src/career/ui.js',
  'src/challenge/logic.js',
  'src/challenge/screens.js',
  'src/challenge/ui.js',
  'src/commentary.js',
  'src/config.js',
  'src/extras/files.js',
  'src/extras/screens.js',
  'src/extras/ui.js',
  'src/gl.js',
  'src/input.js',
  'src/keys.js',
  'src/main.js',
  'src/music.js',
  'src/online/net.js',
  'src/online/screens.js',
  'src/online/snap.js',
  'src/online/ui.js',
  'src/palette.js',
  'src/procgen.js',
  'src/records.js',
  'src/renderer.js',
  'src/replay.js',
  'src/saves.js',
  'src/scene.js',
  'src/settings.js',
  'src/sim/ai.js',
  'src/sim/defs.js',
  'src/sim/match.js',
  'src/sim/pens.js',
  'src/sim/rng.js',
  'src/stats.js',
  'src/teams/data.js',
  'src/teams/screens.js',
  'src/teams/teams.js',
  'src/teams/ui.js',
  'src/touch.js',
  'src/tournament/logic.js',
  'src/tournament/screens.js',
  'src/tournament/ui.js',
  'src/training/logic.js',
  'src/training/screens.js',
  'src/training/ui.js',
  'src/ui.js',
  'src/weather.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('floodlight-fives-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // A page load (with any query, or the folder itself) is index.html.
  const key = req.mode === 'navigate' ? new URL('index.html', self.registration.scope).href : req;
  e.respondWith(caches.open(CACHE)
    .then((c) => c.match(key, { ignoreSearch: true }))
    .then((hit) => hit || fetch(req)));
});
