// The Kitchen Remote's music, seen from the kiosk: this page plays Spotify, so it
// tells the hub what plays (title, position, volume, ♥, cover) and carries out
// the remote's commands (play/pause, next, previous, volume, ♥) that the hub
// relays here. Covers go as 300×300 raw RGB565, what the remote's screen draws
// without decoding anything.
//
// The next and previous tracks go along, with their covers sent ahead: a swipe
// on the remote then shows the new track at once, instead of waiting for
// Spotify (seconds, when the sound plays on a TV) and for the cover.
import * as hub from './hub.js';
import * as player from './player.js';

const ART = 300;
const ARTS_SENT = 10;     // the hub keeps 12 covers; resend what it may have dropped
const VOLUME_HOLD = 6000; // ms a Connect device may take to report a new volume
let sent = null;          // last music_state sent
let sentAt = 0;
let liked = false;
let likedFor = null;
let volume = null;        // last volume asked by the remote
let volumeAt = 0;
let volumeWanted = null;  // asked while a request was in flight: sent when it returns
let volumeBusy = false;
let near = { next: [], prev: [] };   // up to player.NEAR each side, nearest first
let nearFor = undefined;  // track the neighbours were asked for
let artsSent = [];        // cover urls the hub has, oldest first
let artChain = Promise.resolve();

const side = (t) => t && { track: t.title || '', artist: t.artist || '', artKey: t.art || '' };

function musicState(s) {
  // A TV or a phone reports a new volume late: until it does (or gives up), say
  // what the remote asked, or its volume ring would jump back.
  const reported = s.device?.volume;
  const held = volume != null && Date.now() - volumeAt < VOLUME_HOLD && reported !== volume;
  return {
    type: 'music_state',
    playing: !!(s.known && s.isPlaying),
    track: s.known ? s.title || '' : '',
    artist: s.known ? s.artist || '' : '',
    artKey: s.known ? s.art || '' : '',
    positionMs: Math.round(s.position || 0),
    durationMs: Math.round(s.duration || 0),
    volume: held ? volume : reported ?? volume ?? 50,
    liked,
    device: s.device?.name || '',
    next: s.known ? near.next.map(side) : [],
    prev: s.known ? near.prev.map(side) : [],
  };
}

/** Sends the state when something the remote shows changed (not every second). */
function publish(force = false) {
  if (!hub.connected()) return;
  const m = musicState(player.getState());
  const same = (k) => JSON.stringify(sent[k]) === JSON.stringify(m[k]);
  const keys = ['playing', 'track', 'artist', 'artKey', 'durationMs', 'volume', 'liked', 'device', 'next', 'prev'];
  const expected = sent ? sent.positionMs + (sent.playing ? Date.now() - sentAt : 0) : 0;
  const jumped = !sent || Math.abs(m.positionMs - expected) > 3000;
  if (!force && sent && !jumped && keys.every(same)) return;
  hub.send(m);
  sent = m;
  sentAt = Date.now();
}

async function refreshLiked(uri) {
  if (uri === likedFor) return;
  likedFor = uri;
  liked = false;   // never the previous track's ♥ while Spotify answers
  const on = uri ? await player.isSaved(uri).catch(() => false) : false;
  if (uri !== likedFor) return;
  liked = on;
  publish();
}

// The tracks played before this one, as this page saw them (oldest first). It
// gives « previous »: Spotify's history only lists tracks heard 30 s or more, and
// right after going back its first entry is the track just left, not the one
// before. A wrong « previous » showed the remote a cover that then changed.
let played = [];

const behind = () => played.slice(-player.NEAR).reverse();   // nearest first

async function refreshNear(uri, force = false) {
  if (!force && uri === nearFor) return;
  const before = nearFor;
  nearFor = uri;
  if (!force) {
    const was = sent && before ? { title: sent.track, artist: sent.artist, art: sent.artKey, uri: before } : null;
    // This page reads Spotify every few hundred ms: after quick swipes it may see a
    // jump of several tracks at once, both ways. Find where the new track was.
    const back = uri ? played.map((t) => t.uri).lastIndexOf(uri) : -1;
    const ahead = uri ? near.next.findIndex((t) => t.uri === uri) : -1;
    let next = [];
    if (back >= 0) {                                    // went back one or more: what was left is ahead
      next = [...played.slice(back + 1), was, ...near.next].filter(Boolean);   // nearest first
      played = played.slice(0, back);
    } else if (ahead >= 0) {                            // went forward one or more
      played = [...played, was, ...near.next.slice(0, ahead)].filter(Boolean).slice(-30);
      next = near.next.slice(ahead + 1);
    } else if (was && uri) {                            // elsewhere (another playlist…): a fresh start ahead
      played = [...played, was].slice(-30);
    }
    // Until Spotify answers, only what is sure; never the old neighbours.
    near = { next: next.slice(0, player.NEAR), prev: behind() };
  }
  const n = uri ? await player.neighbours() : { next: [], prev: [] };
  if (uri !== nearFor) return;   // the track changed meanwhile
  // « Previous » only from what this page saw played: Spotify's history follows
  // what was heard, not what « previous » plays. Its first entry only when this
  // page has seen nothing yet (just started).
  const prev = behind();
  near = {
    next: n.next.length ? n.next : near.next,
    prev: prev.length ? prev : n.prev.slice(0, 1),
  };
  [...near.next, ...near.prev].forEach((t) => queueArt(t.art));
  publish();
}

/** Cover → square 300 px, RGB565 little endian, base64, sent once per url. */
async function sendArt(url) {
  if (!url || !hub.connected() || artsSent.includes(url)) return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = url;
  try { await img.decode(); } catch { return; }
  const c = document.createElement('canvas');
  c.width = c.height = ART;
  const g = c.getContext('2d');
  if (url.startsWith('data:image/svg')) {
    g.drawImage(img, 0, 0, ART, ART);   // SVG (demo covers): no intrinsic size, its square viewBox scales
  } else {
    const sq = Math.min(img.naturalWidth, img.naturalHeight);   // centre crop
    g.drawImage(img, (img.naturalWidth - sq) / 2, (img.naturalHeight - sq) / 2, sq, sq, 0, 0, ART, ART);
  }
  let px;
  try { px = g.getImageData(0, 0, ART, ART).data; } catch { return; }   // picture without CORS
  const out = new Uint8Array(ART * ART * 2);
  for (let i = 0, o = 0; i < px.length; i += 4, o += 2) {
    const v = ((px[i] >> 3) << 11) | ((px[i + 1] >> 2) << 5) | (px[i + 2] >> 3);
    out[o] = v & 0xff;
    out[o + 1] = v >> 8;
  }
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  hub.send({ type: 'art', key: url, size: ART, rgb565: btoa(bin) });
  artsSent = [...artsSent.filter((u) => u !== url), url].slice(-ARTS_SENT);
}

/** One cover at a time, in the order asked (the playing one first). */
function queueArt(url) {
  if (url) artChain = artChain.then(() => sendArt(url)).catch(() => {});
}

// The remote sends up to ~10 volumes a second while its ring is dragged. One
// request at a time, then only the latest value: no backlog (the sound trailing
// the finger), no request landing out of order, no 429 from Spotify.
async function applyVolume() {
  if (volumeBusy) return;
  volumeBusy = true;
  try {
    while (volumeWanted != null) {
      const v = volumeWanted;
      volumeWanted = null;
      try { await player.setVolume(v); } catch { /* the next state tells */ }
    }
  } finally { volumeBusy = false; }
  publish(true);
}

async function command({ action, value }) {
  const s = player.getState();
  try {
    if (action === 'toggle') await player.toggle();
    else if (action === 'next') await player.next();
    else if (action === 'prev') await player.prev({ track: true });
    else if (action === 'volume' && Number.isInteger(value)) {
      volume = value;   // reported at once (VOLUME_HOLD), sent when the line is free
      volumeAt = Date.now();
      volumeWanted = value;
      applyVolume();
    } else if (action === 'like' && s.trackUri) {
      const want = !liked;
      await player.setSaved(s.trackUri, want);   // its listener (below) already sets liked
      liked = want;
    }
  } catch { /* the next state tells the remote what really happened */ }
  publish(true);
}

export function initRemoteLink() {
  player.subscribe((s) => {
    const uri = s.known ? s.trackUri : null;
    queueArt(s.known ? s.art : null);
    refreshLiked(uri);
    refreshNear(uri);   // its synchronous part settles the neighbours first
    publish();
  });
  player.onSaved((uri, on) => { if (uri === likedFor) { liked = on; publish(); } });
  player.onQueue(() => refreshNear(nearFor, true));   // our own list changes what « next » plays
  hub.on('music', command);
  hub.onConnect((up) => {
    if (!up) return;
    artsSent = [];   // a restarted hub has no cover
    const s = player.getState();
    queueArt(s.known ? s.art : null);
    [...near.next, ...near.prev].forEach((t) => queueArt(t.art));
    publish(true);
  });
}
