// Music state hub. One state object feeds the music screen, the home player
// block and the compact strip. Two back ends:
//  - Spotify: the Web Playback SDK makes this page the « Kitchen Dashboard »
//    device (needs Widevine); every command goes through the Web API, so the
//    same controls also drive the phone or a Raspotify device (ADR-002 plan B).
//  - Demo: fake tracks, to see and test the player without Spotify (rule C16).
const listeners = new Set();
let state = { known: false, isPlaying: false, title: '', artist: '', album: '', art: '', position: 0, duration: 0, contextUri: null, trackUri: null, shuffle: false, device: null, at: Date.now() };
let backend = null;
export let status = 'loading';   // loading | demo | connected | disconnected | unconfigured
export let missingScopes = [];   // Spotify permissions the saved login lacks (V1 login)

export const getState = () => ({ ...state, position: livePosition() });
export function subscribe(fn) { listeners.add(fn); fn(getState()); }

function livePosition() {
  if (!state.isPlaying) return state.position;
  return Math.min(state.duration, state.position + (Date.now() - state.at));
}

function setState(patch) {
  const before = state.trackUri;
  state = { ...state, ...patch, at: Date.now() };
  if (state.trackUri !== before) trackChanged();
  const s = getState();
  listeners.forEach((fn) => fn(s));
}
// Progress is extrapolated client side, once per second (spec 7).
setInterval(() => {
  if (state.isPlaying) listeners.forEach((fn) => fn(getState()));
  tickQueue();
}, 1000);

// ============================================================ dashboard queue
// « À suivre · ajoutés par toi ». Spotify's API can add to its queue but not
// remove or reorder, so the dashboard keeps this list itself and hands Spotify
// one track at a time, a few seconds before the end of the playing one, on
// whatever device plays (Pi, TV, Mac…). Until then a track can be removed or
// moved. The one handed over (fed) is locked: it is in Spotify's queue.
const QKEY = 'kd.upnext';
const FEED_MS = 12_000;
let upNext = [];
let fed = null;            // uri handed to Spotify, not playing yet
try { ({ upNext = [], fed = null } = JSON.parse(localStorage.getItem(QKEY)) || {}); } catch { /* fresh */ }
const queueListeners = new Set();
const slim = (t) => ({ uri: t.uri, name: t.name, sub: t.sub || '', image: t.image || '', duration: t.duration || 0 });

export const getUpNext = () => upNext.slice();
export const fedUri = () => fed;
export function onQueue(fn) { queueListeners.add(fn); }
function queueChanged() {
  localStorage.setItem(QKEY, JSON.stringify({ upNext, fed }));
  queueListeners.forEach((fn) => fn(getUpNext()));
}
const firstFree = () => (fed && upNext[0]?.uri === fed ? 1 : 0);
/** Add tracks at the end, or right after the playing one (next: true). */
export function enqueue(tracks, { next = false } = {}) {
  const list = tracks.filter((t) => t?.uri && !t.uri.startsWith('spotify:local:')).map(slim);
  if (!list.length) return 0;
  const at = next ? firstFree() : upNext.length;
  upNext = [...upNext.slice(0, at), ...list, ...upNext.slice(at)];
  queueChanged();
  return list.length;
}
export function removeQueued(i) {
  if (i < firstFree() || i >= upNext.length) return;
  upNext.splice(i, 1);
  queueChanged();
}
export function moveQueued(from, to) {
  const min = firstFree();
  if (from < min || to < min || from >= upNext.length) return;
  const [t] = upNext.splice(from, 1);
  upNext.splice(Math.min(to, upNext.length), 0, t);
  queueChanged();
}
/** Tap on a song of our list: it starts at once, the songs before it are
 *  dropped. Never several « Suivant » in a row: that shows every song between. */
export async function jumpQueued(i) {
  const t = upNext[i];
  if (!backend || !t || i < 0) return;
  const handed = fed && upNext[0]?.uri === fed;
  if (i === 0 && handed) return backend.next();      // already next in Spotify's queue: one skip
  if (!handed) {                                      // hand it over, then one skip
    upNext = upNext.slice(i);
    queueChanged();
    await feed();
    return backend.next();
  }
  // Another song is already in Spotify's queue (last seconds of a song): play
  // this one directly, followed by what Spotify had next.
  const after = (await upcoming().catch(() => [])).filter((x) => x.uri !== t.uri);
  upNext = upNext.slice(i + 1);
  fed = null;
  queueChanged();
  return backend.playOrder([t.uri, ...after.map((x) => x.uri)]);
}
/** Tap on a song Spotify plays after our list: it starts at once, in its
 *  playlist / album when it is from there (the list goes on after it). */
// By uri, never by position: Spotify's queue can come back in another order
// (shuffle) between the list on screen and the tap.
export async function jumpUpcoming(uri, shown = []) {
  if (!backend || !uri) return;
  const from = shown.indexOf(uri);
  const rest = from >= 0 ? shown.slice(from) : [uri];
  upNext = fed && upNext[0]?.uri === fed ? upNext.slice(0, 1) : [];   // a handed-over song stays: Spotify will play it
  queueChanged();
  if (!state.shuffle) return backend.jump(uri, state.contextUri, uri, rest);
  // Shuffled: replaying the playlist at that song would shuffle it again. Keep
  // the order already drawn: the songs from the tapped one, as Spotify listed
  // them, then the rest of the playlist (shuffled once), as a fixed list.
  return backend.playOrder(await shuffledFrom(uri, rest));
}
async function shuffledFrom(uri, shown) {
  let known = [];
  try { known = (await backend.upcoming(20)).map((t) => t.uri).filter((u) => u !== fed); } catch { /* keep what was shown */ }
  const at = known.indexOf(uri);
  const head = at >= 0 ? known.slice(at) : shown;
  const ctx = state.contextUri?.match(/^spotify:(playlist|album):(.+)$/);
  let tail = [];
  if (ctx) {
    try {
      const d = await backend.detail({ kind: ctx[1], id: ctx[2], uri: state.contextUri });
      const skip = new Set([...head, state.trackUri]);
      tail = [...new Set(d.tracks.map((t) => t.uri))].filter((u) => !skip.has(u)).sort(() => Math.random() - 0.5);
    } catch { /* the known songs only */ }
  }
  return [...head, ...tail].slice(0, 100);
}
export function clearQueue() {
  upNext = upNext.slice(0, firstFree());
  queueChanged();
}
/** What Spotify will play after (its own queue, then the playlist), without our list. */
export async function upcoming() {
  if (!backend) return [];
  let list = [];
  try { list = await backend.upcoming(); } catch { return []; }
  if (fed) { const i = list.findIndex((t) => t.uri === fed); if (i >= 0) list.splice(i, 1); }
  return list;
}

async function feed() {
  const t = upNext[0];
  if (!t || fed || !backend) return;
  fed = t.uri;
  queueChanged();
  try { await backend.queue(t.uri); } catch (e) { fed = null; queueChanged(); throw e; }
}
function tickQueue() {
  if (!backend || fed || !upNext.length || !state.known || !state.isPlaying) return;
  if (state.duration - livePosition() > FEED_MS) return;
  feed().catch(() => {});
}
function trackChanged() {
  if (fed && state.trackUri === fed) {   // the handed-over track plays: it leaves our list
    upNext = upNext.filter((t, i) => !(i === 0 && t.uri === fed));
    fed = null;
    queueChanged();
  }
}

export const toggle = () => backend?.toggle();
// « Suivant » plays our list first: hand its first track over, then skip.
export const next = async () => {
  if (!backend) return;
  if (upNext.length && !fed) { try { await feed(); } catch { /* skip anyway */ } }
  return backend.next();
};
/** opts.track: always the previous track (the Kitchen Remote's swipe shows its cover),
 *  never « back to the start of this one ». */
export const prev = (opts) => backend?.prev(opts);
/** What successive « next » / « previous » would play: { next: [...], prev: [...] },
 *  up to NEAR each, nearest first, items { uri, title, artist, art }. « Next » plays
 *  our own list first, like next() does. */
export const NEAR = 3;
export async function neighbours() {
  const n = (await backend?.neighbours?.().catch(() => null)) || { next: [], prev: [] };
  const mine = upNext.map((t) => ({ uri: t.uri, title: t.name, artist: t.sub, art: t.image }));
  return { next: [...mine, ...n.next].slice(0, NEAR), prev: n.prev.slice(0, NEAR) };
}
export const setVolume = (pct) => backend?.setVolume(pct);
export const setShuffle = (on) => backend?.setShuffle(on);
/** Start playing. what: { contextUri } or { uris }, plus offsetUri (start at
 *  this track) and total (size of the list, for a random first track).
 *  shuffle: true / false sets the mode first; undefined keeps the current one. */
export const play = (what, { shuffle } = {}) => backend?.play(what, shuffle);
// Lists of items { kind, id, uri, name, sub, image, contextUri? }.
// kind: playlist | album | artist | track.
export const KINDS = ['playlist', 'album', 'artist', 'track'];
export const library = (kind) => backend?.library(kind) ?? [];
/** One page of the user's own playlists / albums / liked songs / artists:
 *  { items, next } — pass next back for the following page (null: the end). */
export const libraryPage = (kind, next = null) => backend?.libraryPage(kind, next) ?? { items: [], next: null };
export const search = (q, kind) => backend?.search(q, kind) ?? [];
/** Inside a playlist / album / artist: { name, sub, image, tracks, albums }. */
export const detail = (item) => backend?.detail(item);
/** « Titres likés » of the current Spotify account. */
// Kept per uri so every list can show its ♥ without asking Spotify again.
const savedCache = new Map();
const savedListeners = new Set();
export const onSaved = (fn) => savedListeners.add(fn);
export const forgetSaved = () => savedCache.clear();
const likeable = (u) => !!u && /:(track|album):/.test(u);
/** Liked (tracks) / in my albums (albums), for many uris at once: [bool]. */
export async function savedMany(uris) {
  const missing = [...new Set(uris.filter((u) => likeable(u) && !savedCache.has(u)))];
  for (let i = 0; backend && i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20);
    const res = await backend.savedMany(chunk);
    chunk.forEach((u, k) => savedCache.set(u, !!res?.[k]));
  }
  return uris.map((u) => !!savedCache.get(u));
}
export const isSaved = async (uri) => (likeable(uri) ? (await savedMany([uri]))[0] : false);
export async function setSaved(uri, on) {
  await backend?.setSaved(uri, on);
  savedCache.set(uri, on);
  savedListeners.forEach((fn) => fn(uri, on));
}
/** Spotify Connect devices: [{ id, name, type, active, self }] (self: this dashboard). */
export const devices = async () => (backend ? backend.devices() : []);
/** Send the sound to another device (one from devices()); keeps playing if it was playing. */
export const transfer = (device) => backend?.transfer(device);

// ======================================================================= demo
const DEMO_COLORS = ['#b5651d', '#3d6b57', '#6b4a8a', '#8a3d3d', '#3d5a8a'];
const cover = (i, label) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${DEMO_COLORS[i % 5]}"/>` +
  `<circle cx="50" cy="50" r="26" fill="none" stroke="#e8c97a" stroke-width="3"/><text x="50" y="57" font-size="18" text-anchor="middle" fill="#f0ece4" font-family="sans-serif">${label}</text></svg>`);
const DEMO_ARTISTS = ['Café Quartet', 'Les Casseroles', 'Low Heat', 'Trio Verde']
  .map((name, i) => ({ kind: 'artist', id: 'a' + i, uri: 'demo:artist:' + i, name, sub: 'Artiste', image: cover(i + 2, '🎤') }));
const DEMO_ALBUMS = [['Brunch Sessions', 0], ['Mijoté', 1], ['Feu doux', 2], ['Verde', 3]]
  .map(([name, a], i) => ({ kind: 'album', id: 'b' + i, uri: 'demo:album:' + i, name, artist: a, sub: DEMO_ARTISTS[a].name, image: cover(i, '◉') }));
const DEMO_TRACKS = [
  ['Sunday Morning Jazz', 0, 215], ['Ratatouille Groove', 1, 187], ['Slow Simmer', 2, 242], ['Basil & Bossa', 3, 198],
  ['Croissant Swing', 0, 176], ['Pot-au-feu Funk', 1, 205], ['Low & Slow', 2, 231], ['Pesto Samba', 3, 189],
].map(([title, al, sec], i) => ({
  kind: 'track', id: 't' + i, uri: 'demo:track:' + i, name: title, title, album: al, artist: DEMO_ARTISTS[DEMO_ALBUMS[al].artist].name,
  duration: sec * 1000, art: DEMO_ALBUMS[al].image, image: DEMO_ALBUMS[al].image, contextUri: DEMO_ALBUMS[al].uri,
}));
DEMO_TRACKS.forEach((t) => {
  t.sub = t.artist;
  t.goAlbum = DEMO_ALBUMS[t.album];
  t.goArtist = DEMO_ARTISTS[DEMO_ALBUMS[t.album].artist];
});
DEMO_ALBUMS.forEach((a) => { a.goArtist = DEMO_ARTISTS[a.artist]; });
const DEMO_PLAYLISTS = [['Cuisine du dimanche', [0, 1, 2, 3, 4, 5, 6, 7]], ['Apéro', [7, 3, 1, 5]], ['Jazz en cuisine', [0, 4, 2]]]
  .map(([name, tracks], i) => ({ kind: 'playlist', id: 'p' + i, uri: 'demo:playlist:' + i, name, tracks, sub: tracks.length + ' titres', image: cover(i + 1, '♫') }));
const DEMO_LIKED = [3, 0, 5];
// « Pour toi »: built from the listening history (Spotify: /me/top, /me/player/recently-played).
const mixOf = (id, name, sub, tracks) => ({ kind: 'mix', id, uri: 'kd:mix:' + id, name, sub, tracks, image: tracks[0]?.image || '' });
const DEMO_MIXES = [
  mixOf('now', 'Tes titres du moment', 'Ce que tu écoutes ces dernières semaines', [5, 2, 7, 0, 3].map((i) => DEMO_TRACKS[i])),
  mixOf('always', 'Tes classiques', 'Tes titres les plus écoutés depuis longtemps', [0, 3, 1, 6].map((i) => DEMO_TRACKS[i])),
  mixOf('recent', 'Écoutés récemment', 'Les derniers titres joués', [1, 4, 6].map((i) => DEMO_TRACKS[i])),
];
// A Spotify-made mix saved in the library: it plays, but its songs are not given to the app.
DEMO_PLAYLISTS.push({ kind: 'playlist', id: 'p3', uri: 'demo:playlist:3', name: 'Daily Mix 1', tracks: [2, 6, 1, 4], sub: 'Spotify', image: cover(4, '♫'), locked: true });

function demoTracksOf(uri) {
  const [, kind, n] = uri.split(':');
  if (kind === 'playlist') return DEMO_PLAYLISTS[n].tracks;
  if (kind === 'album') return DEMO_TRACKS.filter((t) => t.album === Number(n)).map((t) => Number(t.id.slice(1)));
  if (kind === 'artist') return DEMO_TRACKS.filter((t) => DEMO_ALBUMS[t.album].artist === Number(n)).map((t) => Number(t.id.slice(1)));
  return [];
}

const DEMO_DEVICES = [
  { id: 'kd', name: 'Kitchen Dashboard', type: 'Computer', self: true },
  { id: 'mac', name: 'Ordinateur du salon', type: 'Computer' },
  { id: 'phone', name: 'Téléphone', type: 'Smartphone' },
  { id: 'sono', name: 'Enceinte salon', type: 'Speaker' },
];

const DEMO_SAVED_ALBUMS = new Set();

function demoBackend() {
  let queue = [0], pos = 0, endTimer, active = 'kd';
  let queued = [];   // Spotify's own queue (track indexes), played before the list goes on
  const deviceOf = (id) => { const d = DEMO_DEVICES.find((x) => x.id === id); return { id: d.id, name: d.name, type: d.type, self: !!d.self }; };
  const show = (i, playing) => {
    const t = DEMO_TRACKS[i];
    setState({ known: true, isPlaying: playing, title: t.title, artist: t.artist, album: DEMO_ALBUMS[t.album].name, art: t.art, position: 0, duration: t.duration, trackUri: t.uri });
    schedule();
  };
  const load = (p, playing) => {
    pos = (p + queue.length) % queue.length;
    show(queue[pos], playing);
  };
  const advance = () => (queued.length ? show(queued.shift(), true) : load(pos + 1, true));
  const schedule = () => {
    clearTimeout(endTimer);
    if (state.isPlaying) endTimer = setTimeout(advance, state.duration - livePosition());
  };
  const shuffled = (list, first) => {
    const rest = list.filter((x) => x !== first).sort(() => Math.random() - 0.5);
    return [first, ...rest];
  };
  const start = (list, contextUri, firstIdx, shuffle) => {
    queue = shuffle ? shuffled(list, firstIdx) : list;
    setState({ contextUri, shuffle });
    load(queue.indexOf(firstIdx), true);
  };
  setState({ device: { ...deviceOf(active), active: true } });
  start(DEMO_PLAYLISTS[0].tracks, DEMO_PLAYLISTS[0].uri, 0, false);
  const byUri = (u) => Number(u.split(':')[2]);
  const pick = (kind, q) => {
    const all = { playlist: DEMO_PLAYLISTS, album: DEMO_ALBUMS, artist: DEMO_ARTISTS, track: DEMO_TRACKS }[kind] || [];
    const n = q.toLowerCase();
    return all.filter((x) => (x.name + ' ' + (x.sub || '')).toLowerCase().includes(n));
  };
  return {
    toggle() { setState({ isPlaying: !state.isPlaying, position: livePosition() }); schedule(); },
    next() { advance(); },
    queue(uri) { queued.push(byUri(uri)); (window.kdDemoQueued ||= []).push(uri); },
    upcoming: (n = 10) => [...queued, ...queue.slice(pos + 1), ...queue.slice(0, pos)].slice(0, n).map((i) => DEMO_TRACKS[i]),
    prev(opts) { !opts?.track && livePosition() > 3000 ? load(pos, true) : load(pos - 1, true); },
    async neighbours() {
      const near = (i) => { const t = DEMO_TRACKS[i]; return t && { uri: t.uri, title: t.title, artist: t.artist, art: t.art }; };
      const at = (k) => queue[((pos + k) % queue.length + queue.length) % queue.length];
      const ahead = [...queued, at(1), at(2), at(3)].slice(0, 3);
      return { next: ahead.map(near), prev: [at(-1), at(-2), at(-3)].map(near) };
    },
    // read by the e2e tests; takes a moment, like a PUT to a Connect device
    setVolume(pct) { (window.kdDemoVolumes ||= []).push(pct); return new Promise((ok) => setTimeout(ok, 150)); },
    setShuffle(on) { setState({ shuffle: on }); },
    // Straight to a song: inside the context at offset if it is there, else the given list.
    jump(uri, contextUri, offsetUri, uris) {
      (window.kdDemoJumps ||= []).push(uri);
      if (contextUri && offsetUri && demoTracksOf(contextUri).includes(byUri(offsetUri))) {
        // Like Spotify: a shuffled playlist started at a song is shuffled again.
        if (state.shuffle) return start(demoTracksOf(contextUri), contextUri, byUri(offsetUri), true);
        const i = queue.indexOf(byUri(offsetUri));
        if (i >= 0) return load(i, true);
      }
      queue = uris.map(byUri);
      setState({ contextUri: null });
      load(0, true);
    },
    // A fixed list in this order (shuffle off: it would reorder it).
    playOrder(uris) {
      (window.kdDemoJumps ||= []).push(uris[0]);
      queue = uris.map(byUri);
      setState({ contextUri: null, shuffle: false });
      load(0, true);
    },
    play({ contextUri, uris, offsetUri }, shuffle) {
      const sh = shuffle ?? state.shuffle;
      const list = contextUri ? demoTracksOf(contextUri) : uris.map(byUri);
      const first = offsetUri ? byUri(offsetUri) : sh ? list[Math.floor(Math.random() * list.length)] : list[0];
      start(list, contextUri || null, first, sh);
    },
    library: (kind) => (kind === 'track' ? DEMO_LIKED.map((i) => DEMO_TRACKS[i]) : kind === 'mix' ? DEMO_MIXES : pick(kind, '')),
    libraryPage(kind, next) {
      const all = kind === 'track' ? DEMO_LIKED.map((i) => DEMO_TRACKS[i]) : pick(kind, '');
      const size = window.kdDemoPage || 50, from = next || 0;   // the tests use tiny pages
      window.kdDemoPages = (window.kdDemoPages || 0) + 1;
      return { items: all.slice(from, from + size), next: from + size < all.length ? from + size : null };
    },
    savedMany: (uris) => uris.map((uri) => (uri.includes(':album:') ? DEMO_SAVED_ALBUMS.has(uri) : DEMO_LIKED.includes(byUri(uri)))),
    setSaved(uri, on) {
      if (uri.includes(':album:')) return on ? DEMO_SAVED_ALBUMS.add(uri) : DEMO_SAVED_ALBUMS.delete(uri);
      const i = byUri(uri), at = DEMO_LIKED.indexOf(i);
      if (on && at < 0) DEMO_LIKED.unshift(i);
      if (!on && at >= 0) DEMO_LIKED.splice(at, 1);
    },
    search: (q, kind) => pick(kind, q),
    devices: () => DEMO_DEVICES.map((d) => ({ ...deviceOf(d.id), active: d.id === active })),
    transfer({ id }) { active = id; (window.kdDemoTransfers ||= []).push(id); setState({ device: { ...deviceOf(id), active: true } }); },
    detail(item) {
      if (item.kind === 'mix') return { name: item.name, sub: item.sub, image: item.image, tracks: item.tracks };
      if (item.locked) return { name: item.name, sub: item.sub, image: item.image, tracks: [], locked: true };
      const tracks = demoTracksOf(item.uri).map((i) => DEMO_TRACKS[i]);
      const albums = item.kind === 'artist' ? DEMO_ALBUMS.filter((a) => a.artist === byUri(item.uri)) : [];
      return { name: item.name, sub: item.sub, image: item.image, tracks, albums };
    },
  };
}

// ==================================================================== spotify
const artistsOf = (t) => (t.artists || (t.show ? [t.show] : [])).map((a) => a.name).join(', ');
const img = (images, small) => (small ? images?.at(-1)?.url : images?.[0]?.url) || '';
const asArtist = (a) => a && { kind: 'artist', id: a.id, uri: a.uri, name: a.name, sub: 'Artiste', image: img(a.images, true) };
const asAlbum = (a) => a && {
  kind: 'album', id: a.id, uri: a.uri, name: a.name, sub: (a.artists || []).map((x) => x.name).join(', '), image: img(a.images, true),
  goArtist: a.artists?.[0]?.id ? asArtist(a.artists[0]) : null,
};
const asTrack = (t, album) => t && {
  kind: 'track', id: t.id, uri: t.uri, name: t.name, sub: artistsOf(t), duration: t.duration_ms || 0,
  image: img((t.album || album)?.images, true) || img(t.images, true), contextUri: (t.album || album)?.uri || null,
  goAlbum: (t.album || album)?.id ? asAlbum(t.album || album) : null,
  goArtist: t.artists?.[0]?.id ? asArtist(t.artists[0]) : null,
};
// 2026 API change: playlist "tracks" became "items"; read both.
const asPlaylist = (p) => p && {
  kind: 'playlist', id: p.id, uri: p.uri, name: p.name, image: img(p.images),
  sub: (p.items?.total ?? p.tracks?.total) != null ? `${p.items?.total ?? p.tracks?.total} titres` : 'Playlist',
};

function spotifyBackend(onError) {
  let token = null, tokenExp = 0, deviceId = null, sdkPlayer = null;
  let sdkWindow = null;   // this page's player: { uri, next, prev } from its track window

  async function getToken() {
    if (token && Date.now() / 1000 < tokenExp - 60) return token;
    const r = await fetch('/api/spotify/token');
    if (!r.ok) throw new Error('not_logged_in');
    const j = await r.json();
    token = j.access_token; tokenExp = j.expires_at || Date.now() / 1000 + 3000;
    return token;
  }

  async function web(path, opts = {}) {
    const r = await fetch('https://api.spotify.com/v1' + path, {
      ...opts, headers: { Authorization: 'Bearer ' + await getToken(), 'Content-Type': 'application/json' },
    });
    if (r.status === 204) return null;
    const body = await r.json().catch(() => null);
    if (!r.ok) {
      const err = new Error(body?.error?.message || 'Spotify HTTP ' + r.status);
      err.status = r.status;
      throw err;
    }
    return body;
  }
  // Page sizes were lowered for some endpoints in 2026: ask for 50, retry with 10.
  async function page(path, limit = 50) {
    const sep = path.includes('?') ? '&' : '?';
    try { return await web(`${path}${sep}limit=${limit}`); } catch (e) {
      if (e.status === 400 && limit > 10) return web(`${path}${sep}limit=10`);
      throw e;
    }
  }

  const asDevice = (d) => d && { id: d.id, name: d.name, type: d.type, active: !!d.is_active, self: !!deviceId && d.id === deviceId, volume: d.volume_percent ?? null };

  // « Pour toi »: what the API still gives about the user's listening (Spotify's
  // own Daily Mix / Discover Weekly are not given to apps). A list that fails or
  // is empty is left out; all failing is an error.
  async function mixes() {
    const uniq = (ts) => ts.filter((t, i) => t && t.uri && ts.findIndex((x) => x?.uri === t.uri) === i);
    const lists = await Promise.allSettled([
      page('/me/top/tracks?time_range=short_term').then((r) => (r.items || []).map((t) => asTrack(t))),
      page('/me/top/tracks?time_range=long_term').then((r) => (r.items || []).map((t) => asTrack(t))),
      page('/me/player/recently-played').then((r) => (r.items || []).map((x) => asTrack(x.track))),
    ]);
    const names = [
      ['now', 'Tes titres du moment', 'Ce que tu écoutes ces dernières semaines'],
      ['always', 'Tes classiques', 'Tes titres les plus écoutés depuis longtemps'],
      ['recent', 'Écoutés récemment', 'Les derniers titres joués'],
    ];
    if (lists.every((l) => l.status === 'rejected')) throw lists[0].reason;
    return lists.map((l, i) => {
      const tracks = l.status === 'fulfilled' ? uniq(l.value) : [];
      const [id, name, sub] = names[i];
      return tracks.length && { kind: 'mix', id, uri: 'kd:mix:' + id, name, sub: `${sub} · ${tracks.length} titres`, tracks, image: tracks[0].image || tracks[0].art || '' };
    }).filter(Boolean);
  }

  function fromApi(p) {               // GET /me/player → our state
    if (!p || !p.item) return setState({ known: false, isPlaying: false, device: asDevice(p?.device) || null });
    const t = p.item;
    setState({
      known: true, isPlaying: p.is_playing, title: t.name, artist: artistsOf(t), album: t.album?.name || t.show?.name || '',
      art: t.album?.images?.[0]?.url || t.images?.[0]?.url || '',
      position: p.progress_ms || 0, duration: t.duration_ms || 0, contextUri: p.context?.uri || null,
      trackUri: t.uri, shuffle: !!p.shuffle_state, device: asDevice(p.device),
    });
  }

  async function poll() {
    try { fromApi(await web('/me/player')); } catch (e) { if (e.message === 'not_logged_in') onError(e); }
  }
  // After a command, read the state again a few times: a Connect device (a TV, a
  // phone) often takes one or two seconds to apply it, and the next regular poll
  // is 5 s away. That wait was the remote's (and the music screen's) lag.
  let burst = [];
  const refreshSoon = () => {
    burst.forEach(clearTimeout);
    burst = [300, 900, 1800, 3200].map((ms) => setTimeout(poll, ms));
  };

  // The page becomes a Spotify Connect device. If Widevine is missing this
  // fails, but commands still drive any other active device.
  window.onSpotifyWebPlaybackSDKReady = () => {
    sdkPlayer = new window.Spotify.Player({
      name: 'Kitchen Dashboard',
      getOAuthToken: (cb) => getToken().then(cb).catch(() => {}),
      volume: 0.8,
    });
    sdkPlayer.addListener('ready', ({ device_id }) => { deviceId = device_id; });
    sdkPlayer.addListener('not_ready', () => { deviceId = null; });
    sdkPlayer.addListener('player_state_changed', (s) => {
      if (!s) return;
      const t = s.track_window.current_track;
      sdkWindow = { uri: t.uri, next: s.track_window.next_tracks || [], prev: (s.track_window.previous_tracks || []).slice().reverse() };
      setState({
        known: true, isPlaying: !s.paused, title: t.name, artist: t.artists.map((a) => a.name).join(', '), album: t.album?.name || '',
        art: t.album.images[0]?.url || '', position: s.position, duration: s.duration, contextUri: s.context?.uri || null,
        trackUri: t.uri, shuffle: !!s.shuffle,
      });
    });
    for (const ev of ['initialization_error', 'authentication_error', 'account_error']) {
      sdkPlayer.addListener(ev, ({ message }) => console.warn('[spotify]', ev, message));
    }
    sdkPlayer.connect();
  };

  // The SDK never reconnects by itself: after a network drop or a long idle
  // the page silently leaves Spotify's device list until the browser restarts.
  // Watchdog: once a minute, check that this page is still listed; after two
  // misses in a row (the first one may be a reconnect in progress), reconnect.
  let misses = 0;
  function reconnect() {
    if (!sdkPlayer) return;
    console.warn('[spotify] device missing, reconnecting');
    deviceId = null; misses = 0;
    try { sdkPlayer.disconnect(); } catch (e) { /* already gone */ }
    setTimeout(() => sdkPlayer.connect(), 2000);
  }
  async function watchdog() {
    if (!sdkPlayer) return;
    try {
      const { devices = [] } = (await web('/me/player/devices')) || {};
      const listed = !!deviceId && devices.some((d) => d.id === deviceId);
      misses = listed ? 0 : misses + 1;
      if (misses >= 2) reconnect();
    } catch (e) { /* offline or not logged in: try again next time */ }
  }
  setInterval(watchdog, 60000);
  window.addEventListener('online', () => setTimeout(reconnect, 3000));
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  document.head.append(s);

  poll();
  setInterval(poll, 5000);

  const unlock = () => sdkPlayer?.activateElement?.();   // autoplay on a real tap
  const cmd = async (fn) => { try { unlock(); await fn(); refreshSoon(); } catch (e) { onError(e); } };
  // Play where the sound is now (Mac, phone… chosen in the device list); this
  // page only when no device is active.
  const target = () => (state.device?.id && state.device.active ? state.device.id : deviceId);
  const dev = (sep) => (target() ? sep + 'device_id=' + target() : '');
  const shuffleCall = (on) => web(`/me/player/shuffle?state=${on}${dev('&')}`, { method: 'PUT' });
  // With shuffle on, Spotify often ignores the start song and plays a random
  // one. So: shuffle off, start at the song, shuffle back on (the song stays,
  // the rest is shuffled).
  const atSong = async (start) => {
    if (!state.shuffle) return start();
    await shuffleCall(false).catch(() => {});
    try { await start(); } finally { await shuffleCall(true).catch(() => {}); }
  };

  return {
    toggle: () => cmd(() => web(state.isPlaying ? '/me/player/pause' : '/me/player/play', { method: 'PUT' })),
    next: () => cmd(() => web('/me/player/next', { method: 'POST' })),
    prev: () => cmd(() => web('/me/player/previous', { method: 'POST' })),   // the Web API always goes to the previous track
    // Next: Spotify's queue. Previous: this page's track window when it plays,
    // else the listening history (a track skipped within 30 s is not in it).
    async neighbours() {
      const near = (t) => t?.uri && { uri: t.uri, title: t.name, artist: artistsOf(t), art: img(t.album?.images || t.images) };
      const cur = state.trackUri;
      const list = (ts) => ts.filter((t) => t?.uri && t.uri !== cur).slice(0, NEAR).map(near);
      // this page's player knows 2 each side; ask Spotify for the third
      const local = sdkWindow?.uri === cur && state.device?.self !== false;
      const [q, h] = await Promise.all([
        web('/me/player/queue').catch(() => null),
        web('/me/player/recently-played?limit=6').catch(() => null),
      ]);
      // Spotify pads a short queue by looping it (even with repeat off): stop at the
      // first track already listed, or at the playing one, as upcoming() does.
      const seen = new Set([cur]);
      const real = [];
      for (const t of q?.queue || []) { if (!t?.uri || seen.has(t.uri)) break; seen.add(t.uri); real.push(t); }
      const queued = list(real);
      return {
        next: local && sdkWindow.next.length >= queued.length ? list(sdkWindow.next) : queued,
        prev: local && sdkWindow.prev.length ? list(sdkWindow.prev) : list((h?.items || []).map((x) => x.track)),
      };
    },
    setVolume: (pct) => cmd(() => web('/me/player/volume?volume_percent=' + Math.round(pct), { method: 'PUT' })),
    setShuffle: (on) => cmd(async () => { await shuffleCall(on); setState({ shuffle: on }); }),
    // Since February 2026 saving goes through the generic /me/library (uris=…).
    savedMany: (uris) => web('/me/library/contains?uris=' + uris.map(encodeURIComponent).join(',')),
    setSaved: (uri, on) => web('/me/library?uris=' + encodeURIComponent(uri), { method: on ? 'PUT' : 'DELETE' }),
    queue: (uri) => web('/me/player/queue?uri=' + encodeURIComponent(uri) + dev('&'), { method: 'POST' }),
    async upcoming(n = 10) {
      const r = await web('/me/player/queue');
      // Spotify pads a short queue by looping it (even with repeat off): stop
      // at the first song already listed, or at the one playing.
      const seen = new Set([r?.currently_playing?.uri]);
      const out = [];
      for (const t of r?.queue || []) {
        if (!t?.uri || seen.has(t.uri)) break;
        seen.add(t.uri);
        out.push(t);
      }
      return out.slice(0, n).map((t) => asTrack(t)).filter(Boolean);
    },
    async devices() {
      const r = await web('/me/player/devices');
      return (r?.devices || []).filter((d) => d.id).map(asDevice);
    },
    transfer: (d) => cmd(async () => {
      await web('/me/player', { method: 'PUT', body: JSON.stringify({ device_ids: [d.id], play: state.isPlaying }) });
      setState({ device: { ...d, active: true } });
    }),
    // Straight to a song: in its playlist / album at that song when it is from
    // there, else as a list of the songs after it. One request, no skipping.
    jump: (uri, contextUri, offsetUri, uris) => cmd(async () => {
      const put = (body) => web('/me/player/play' + dev('?'), { method: 'PUT', body: JSON.stringify(body) });
      if (contextUri && offsetUri && !contextUri.includes(':artist:')) {
        try {
          return await atSong(() => put({ context_uri: contextUri, offset: { uri: offsetUri } }));
        } catch { /* not in that context: play the list */ }
      }
      await atSong(() => put({ uris: uris.slice(0, 50) }));
    }),
    // A fixed list in this order: shuffle off first, or Spotify reorders it.
    playOrder: (uris) => cmd(async () => {
      if (state.shuffle) await shuffleCall(false).catch(() => {});
      await web('/me/player/play' + dev('?'), { method: 'PUT', body: JSON.stringify({ uris: uris.slice(0, 100) }) });
      setState({ shuffle: false });
    }),
    play: ({ contextUri, uris, offsetUri, total }, shuffle) => cmd(async () => {
      const body = contextUri ? { context_uri: contextUri } : { uris };
      if (offsetUri) body.offset = { uri: offsetUri };
      // Shuffled start: a random first track (artist contexts take no offset).
      else if (shuffle && total > 1 && !contextUri?.includes(':artist:')) body.offset = { position: Math.floor(Math.random() * total) };
      const go = () => web('/me/player/play' + dev('?'), { method: 'PUT', body: JSON.stringify(body) });
      if (offsetUri && shuffle === undefined) return atSong(go);
      let late = false;                       // no active device yet: set the mode after starting
      if (shuffle !== undefined) await shuffleCall(shuffle).catch(() => { late = true; });
      await go();
      if (late) await shuffleCall(shuffle).catch(() => {});
      if (shuffle !== undefined) setState({ shuffle });
    }),
    // The whole library, page by page as the list scrolls (50 a page).
    async libraryPage(kind, next) {
      const path = { playlist: '/me/playlists', album: '/me/albums', track: '/me/tracks', artist: '/me/following?type=artist' }[kind];
      let r = next ? await web(next.replace('https://api.spotify.com/v1', '')) : await page(path);
      if (kind === 'artist') r = r.artists || {};
      const map = { playlist: asPlaylist, album: (x) => asAlbum(x.album), track: (x) => asTrack(x.track), artist: asArtist }[kind];
      return { items: (r.items || []).map(map).filter(Boolean), next: r.next || null };
    },
    async library(kind) {
      if (kind === 'playlist') return ((await page('/me/playlists')).items || []).map(asPlaylist).filter(Boolean);
      if (kind === 'album') return ((await page('/me/albums')).items || []).map((x) => asAlbum(x.album)).filter(Boolean);
      if (kind === 'track') return ((await page('/me/tracks')).items || []).map((x) => asTrack(x.track)).filter(Boolean);
      if (kind === 'mix') return mixes();
      const r = await page('/me/following?type=artist');
      return (r.artists?.items || []).map(asArtist).filter(Boolean);
    },
    async search(q, kind) {
      // Search is capped at 10 results per type since February 2026.
      const r = await web(`/search?type=${kind}&limit=10&q=${encodeURIComponent(q)}`);
      const items = r[kind + 's']?.items || [];
      return items.map({ playlist: asPlaylist, album: asAlbum, artist: asArtist, track: (t) => asTrack(t) }[kind]).filter(Boolean);
    },
    async detail(item) {
      if (item.kind === 'mix') return { name: item.name, sub: item.sub, image: item.image, tracks: item.tracks };
      if (item.kind === 'album') {
        const a = await web(`/albums/${item.id}`);
        let tracks = (a.tracks?.items || []).map((t) => asTrack(t, a));
        let next = a.tracks?.next;
        while (next && tracks.length < 200) {
          const more = await web(next.replace('https://api.spotify.com/v1', ''));
          tracks = tracks.concat((more.items || []).map((t) => asTrack(t, a)));
          next = more.next;
        }
        return { name: a.name, sub: asAlbum(a).sub, image: img(a.images), tracks };
      }
      if (item.kind === 'playlist') {
        let r;
        try { r = await page(`/playlists/${item.id}/items`); }
        catch (e) {
          if (e.status === 401) throw e;
          // Not the user's own playlist (Spotify's mixes, someone else's): since
          // Feb. 2026 Spotify gives its name, not its songs. It still plays.
          return { name: item.name, sub: item.sub, image: item.image, tracks: [], locked: true };
        }
        let rows = r.items || [];
        let next = r.next;
        while (next && rows.length < 300) {
          const more = await web(next.replace('https://api.spotify.com/v1', ''));
          rows = rows.concat(more.items || []);
          next = more.next;
        }
        const tracks = rows.map((x) => asTrack(x.item || x.track)).filter((t) => t && t.uri && !t.uri.startsWith('spotify:local:'));
        return { name: item.name, sub: item.sub, image: item.image, tracks };
      }
      // Artist: their popular tracks when the API still gives them, and their albums.
      const [top, albums] = await Promise.all([
        web(`/artists/${item.id}/top-tracks?market=from_token`).then((r) => r.tracks || []).catch(() => []),
        page(`/artists/${item.id}/albums?include_groups=album,single`, 20).then((r) => r.items || []).catch(() => []),
      ]);
      return { name: item.name, sub: 'Artiste', image: item.image, tracks: top.map((t) => asTrack(t)), albums: albums.map(asAlbum) };
    },
  };
}

// ======================================================================= init
export async function initPlayer({ onError }) {
  const params = new URLSearchParams(location.search);
  let cfg = { spotify: false, demo: false };
  try { cfg = await (await fetch('/api/config')).json(); } catch { /* offline: demo below */ }
  if (params.get('demo') === '1' || cfg.demo) {
    status = 'demo';
    backend = demoBackend();
    return status;
  }
  if (!cfg.spotify) { status = 'unconfigured'; return status; }
  const st = await (await fetch('/api/spotify/status')).json().catch(() => ({}));
  if (!st.logged_in) { status = 'disconnected'; return status; }
  missingScopes = st.missing_scopes || [];
  status = 'connected';
  backend = spotifyBackend((e) => {
    if (e.message === 'not_logged_in') { status = 'disconnected'; listeners.forEach((fn) => fn(getState())); }
    onError?.(e);
  });
  return status;
}
