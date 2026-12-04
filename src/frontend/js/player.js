// Music state hub. One state object feeds the Music screen, the bubble and the
// mini player. Two back ends:
//  - Spotify: the Web Playback SDK makes this page the « Kitchen Dashboard »
//    device (needs Widevine); every command goes through the Web API, so the
//    same controls also drive the phone or a Raspotify device (ADR-002 plan B).
//  - Demo: fake tracks, to see and test the bubble without Spotify (rule C16).
const listeners = new Set();
let state = { known: false, isPlaying: false, title: '', artist: '', art: '', position: 0, duration: 0, contextUri: null, at: Date.now() };
let backend = null;
export let status = 'loading';   // loading | demo | connected | disconnected | unconfigured

export const getState = () => ({ ...state, position: livePosition() });
export function subscribe(fn) { listeners.add(fn); fn(getState()); }

function livePosition() {
  if (!state.isPlaying) return state.position;
  return Math.min(state.duration, state.position + (Date.now() - state.at));
}

function setState(patch) {
  state = { ...state, ...patch, at: Date.now() };
  const s = getState();
  listeners.forEach((fn) => fn(s));
}
// Progress is extrapolated client side, once per second (spec 7).
setInterval(() => { if (state.isPlaying) listeners.forEach((fn) => fn(getState())); }, 1000);

export const toggle = () => backend?.toggle();
export const next = () => backend?.next();
export const prev = () => backend?.prev();
export const setVolume = (pct) => backend?.setVolume(pct);
export const playContext = (uri) => backend?.play({ context_uri: uri });
export const playUris = (uris) => backend?.play({ uris });
export const playlists = () => backend?.playlists() ?? [];
export const search = (q) => backend?.search(q) ?? { tracks: [], playlists: [], artists: [] };

// ======================================================================= demo
const DEMO_COLORS = ['#b5651d', '#3d6b57', '#6b4a8a', '#8a3d3d', '#3d5a8a'];
const cover = (i, label) => 'data:image/svg+xml,' + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="${DEMO_COLORS[i % 5]}"/>` +
  `<circle cx="50" cy="50" r="26" fill="none" stroke="#e8c97a" stroke-width="3"/><text x="50" y="57" font-size="18" text-anchor="middle" fill="#f0ece4" font-family="sans-serif">${label}</text></svg>`);
const DEMO_TRACKS = [
  { title: 'Sunday Morning Jazz', artist: 'Café Quartet', duration: 215_000 },
  { title: 'Ratatouille Groove', artist: 'Les Casseroles', duration: 187_000 },
  { title: 'Slow Simmer', artist: 'Low Heat', duration: 242_000 },
  { title: 'Basil & Bossa', artist: 'Trio Verde', duration: 198_000 },
].map((t, i) => ({ ...t, art: cover(i, '♪'), uri: 'demo:track:' + i }));
const DEMO_PLAYLISTS = [
  { name: 'Cuisine du dimanche', uri: 'demo:playlist:0', count: 42 },
  { name: 'Apéro', uri: 'demo:playlist:1', count: 27 },
  { name: 'Jazz en cuisine', uri: 'demo:playlist:2', count: 63 },
].map((p, i) => ({ ...p, image: cover(i + 1, '♫') }));

function demoBackend() {
  let i = 0;
  let endTimer;
  const load = (idx, playing, contextUri = state.contextUri) => {
    i = (idx + DEMO_TRACKS.length) % DEMO_TRACKS.length;
    const t = DEMO_TRACKS[i];
    setState({ known: true, isPlaying: playing, title: t.title, artist: t.artist, art: t.art, position: 0, duration: t.duration, contextUri });
    schedule();
  };
  const schedule = () => {
    clearTimeout(endTimer);
    if (state.isPlaying) endTimer = setTimeout(() => load(i + 1, true), state.duration - livePosition());
  };
  load(0, true, DEMO_PLAYLISTS[0].uri);
  return {
    toggle() { setState({ isPlaying: !state.isPlaying, position: livePosition() }); schedule(); },
    next() { load(i + 1, true); },
    prev() { livePosition() > 3000 ? load(i, true) : load(i - 1, true); },
    setVolume() {},
    play({ context_uri, uris }) {
      if (uris) load(DEMO_TRACKS.findIndex((t) => t.uri === uris[0]), true, null);
      else load(DEMO_PLAYLISTS.findIndex((p) => p.uri === context_uri), true, context_uri);
    },
    playlists: () => DEMO_PLAYLISTS,
    search: (q) => {
      const n = q.toLowerCase();
      return {
        tracks: DEMO_TRACKS.filter((t) => (t.title + ' ' + t.artist).toLowerCase().includes(n))
          .map((t) => ({ name: t.title, sub: t.artist, image: t.art, uri: t.uri })),
        playlists: DEMO_PLAYLISTS.filter((p) => p.name.toLowerCase().includes(n))
          .map((p) => ({ name: p.name, sub: p.count + ' titres', image: p.image, uri: p.uri })),
        artists: [],
      };
    },
  };
}

// ==================================================================== spotify
function spotifyBackend(onError) {
  let token = null, tokenExp = 0, deviceId = null, sdkPlayer = null;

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
    if (!r.ok) throw new Error(body?.error?.message || 'Spotify HTTP ' + r.status);
    return body;
  }

  function fromApi(p) {               // GET /me/player → our state
    if (!p || !p.item) return setState({ known: false, isPlaying: false });
    const t = p.item;
    setState({
      known: true, isPlaying: p.is_playing, title: t.name,
      artist: (t.artists || t.show && [t.show] || []).map((a) => a.name).join(', '),
      art: t.album?.images?.[0]?.url || t.images?.[0]?.url || '',
      position: p.progress_ms || 0, duration: t.duration_ms || 0, contextUri: p.context?.uri || null,
    });
  }

  async function poll() {
    try { fromApi(await web('/me/player')); } catch (e) { if (e.message === 'not_logged_in') onError(e); }
  }
  const refreshSoon = () => setTimeout(poll, 400);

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
      setState({
        known: true, isPlaying: !s.paused, title: t.name, artist: t.artists.map((a) => a.name).join(', '),
        art: t.album.images[0]?.url || '', position: s.position, duration: s.duration, contextUri: s.context?.uri || null,
      });
    });
    for (const ev of ['initialization_error', 'authentication_error', 'account_error']) {
      sdkPlayer.addListener(ev, ({ message }) => console.warn('[spotify]', ev, message));
    }
    sdkPlayer.connect();
  };
  const s = document.createElement('script');
  s.src = 'https://sdk.scdn.co/spotify-player.js';
  document.head.append(s);

  poll();
  setInterval(poll, 5000);

  const unlock = () => sdkPlayer?.activateElement?.();   // autoplay on a real tap
  const cmd = async (fn) => { try { unlock(); await fn(); refreshSoon(); } catch (e) { onError(e); } };

  return {
    toggle: () => cmd(() => web(state.isPlaying ? '/me/player/pause' : '/me/player/play', { method: 'PUT' })),
    next: () => cmd(() => web('/me/player/next', { method: 'POST' })),
    prev: () => cmd(() => web('/me/player/previous', { method: 'POST' })),
    setVolume: (pct) => cmd(() => web('/me/player/volume?volume_percent=' + Math.round(pct), { method: 'PUT' })),
    play: (body) => cmd(() => web('/me/player/play' + (deviceId ? '?device_id=' + deviceId : ''), {
      method: 'PUT', body: JSON.stringify(body),
    })),
    async playlists() {
      const r = await web('/me/playlists?limit=50');
      // 2026 API change: playlist "tracks" became "items"; read both.
      return (r.items || []).filter(Boolean).map((p) => ({
        name: p.name, uri: p.uri, image: p.images?.[0]?.url, count: p.items?.total ?? p.tracks?.total ?? 0,
      }));
    },
    async search(q) {
      // Search is capped at 10 results per type since February 2026.
      const r = await web('/search?type=track,playlist,artist&limit=10&q=' + encodeURIComponent(q));
      return {
        tracks: (r.tracks?.items || []).filter(Boolean).map((t) => ({
          name: t.name, sub: t.artists.map((a) => a.name).join(', '), image: t.album.images.at(-1)?.url, uri: t.uri })),
        playlists: (r.playlists?.items || []).filter(Boolean).map((p) => ({
          name: p.name, sub: 'Playlist', image: p.images?.[0]?.url, uri: p.uri })),
        artists: (r.artists?.items || []).filter(Boolean).map((a) => ({
          name: a.name, sub: 'Artiste', image: a.images?.at(-1)?.url, uri: a.uri })),
      };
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
  status = 'connected';
  backend = spotifyBackend((e) => {
    if (e.message === 'not_logged_in') { status = 'disconnected'; listeners.forEach((fn) => fn(getState())); }
    onError?.(e);
  });
  return status;
}
