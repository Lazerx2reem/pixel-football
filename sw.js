// Service worker: the installable app plays offline. Network-first: online, every game file
// comes fresh from the site (revalidated, so an unchanged file is a cheap 304) and refreshes
// its cached copy, so a published update is what the next page load runs; offline, or when the
// network takes longer than NET_WAIT, the copy in the versioned cache (FILES, all of it
// cached at install) is used. (Until v23 it was cache-first, so a returning player ran the
// old version until a second load: a friend's stale copy could not reach the online relay.)
// Registered by src/main.js (not with ?debug or ?nosw unless ?sw=1, never on file://).
//
// Releasing a change: bump VERSION. The new worker caches the files again and, once it
// takes over, deletes every older floodlight-fives cache. tools/playtest_pwa.mjs checks that
// FILES is exactly the game's files (index.html, src/**/*.js, the atlas, manifest, icons). The
// online server (server/) is not a game file and is not cached.

const VERSION = 'v35';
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
  'src/career/awards.js',
  'src/career/data.js',
  'src/career/extras.js',
  'src/career/flow.js',
  'src/career/model.js',
  'src/career/msgs_awards.js',
  'src/career/msgs_awards_mgr.js',
  'src/career/msgs_mgr.js',
  'src/career/msgs_pro_a.js',
  'src/career/msgs_pro_b.js',
  'src/career/msgs_rival.js',
  'src/career/msgs_rival_mgr.js',
  'src/career/night_draw.js',
  'src/career/page_draw.js',
  'src/career/pages.js',
  'src/career/save.js',
  'src/career/scene_bus.js',
  'src/career/scene_farewell.js',
  'src/career/scene_goal.js',
  'src/career/scene_hat.js',
  'src/career/scene_office.js',
  'src/career/scene_rival.js',
  'src/career/scene_signing.js',
  'src/career/scene_trophy.js',
  'src/career/scene_tunnel.js',
  'src/career/scenes.js',
  'src/career/schedule.js',
  'src/career/screens.js',
  'src/career/story.js',
  'src/career/story_defs.js',
  'src/career/story_screens.js',
  'src/career/story_ui.js',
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
  'src/moments/logic.js',
  'src/moments/save.js',
  'src/moments/screens.js',
  'src/moments/ui.js',
  'src/music.js',
  'src/online/net.js',
  'src/online/rollback.js',
  'src/online/rtc.js',
  'src/online/screens.js',
  'src/online/snap.js',
  'src/online/state.js',
  'src/online/ui.js',
  'src/palette.js',
  'src/procgen.js',
  'src/records.js',
  'src/renderer.js',
  'src/replay.js',
  'src/saves.js',
  'src/scene.js',
  'src/settings.js',
  'src/share.js',
  'src/sim/ai.js',
  'src/sim/defs.js',
  'src/sim/dmath.js',
  'src/sim/match.js',
  'src/sim/pens.js',
  'src/sim/freekick.js',
  'src/sim/rng.js',
  'src/stats.js',
  'src/teams/data.js',
  'src/teams/flags.js',
  'src/teams/nations.js',
  'src/teams/screens.js',
  'src/teams/teams.js',
  'src/teams/ui.js',
  'src/titlemenu.js',
  'src/touch.js',
  'src/tournament/logic.js',
  'src/tournament/screens.js',
  'src/tournament/ui.js',
  'src/training/logic.js',
  'src/training/screens.js',
  'src/training/ui.js',
  'src/ui.js',
  'src/possession.js',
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
  e.respondWith(fresh(req, key).catch(() => caches.open(CACHE)
    .then((c) => c.match(key, { ignoreSearch: true }))
    .then((hit) => hit || fetch(req))));
});

// The file from the network (revalidated past the browser's HTTP cache), its cached copy
// refreshed when it is one of the game's files; rejects when offline, on an error status, or
// after NET_WAIT ms (then the cache answers).
const NET_WAIT = 4000;
function fresh(req, key) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('slow')), NET_WAIT);
    // (a navigation Request cannot be copied with options: fetch its URL)
    fetch(req.mode === 'navigate' ? req.url : req, { cache: 'no-cache' }).then((res) => {
      clearTimeout(t);
      if (!res.ok) { reject(new Error('status ' + res.status)); return; }
      const copy = res.clone();
      caches.open(CACHE)
        .then((c) => c.match(key, { ignoreSearch: true }).then((had) => (had ? c.put(key, copy) : null)))
        .catch(() => {});
      resolve(res);
    }, (err) => { clearTimeout(t); reject(err); });
  });
}
