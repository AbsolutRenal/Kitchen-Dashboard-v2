// The Kitchen Remote's music, seen from the kiosk: this page plays Spotify, so it
// tells the hub what plays (title, position, volume, ♥, cover) and carries out
// the remote's commands (play/pause, next, previous, volume, ♥) that the hub
// relays here. The cover goes as 300×300 raw RGB565, what the remote's screen
// draws without decoding anything.
import * as hub from './hub.js';
import * as player from './player.js';

const ART = 300;
let sent = null;          // last music_state sent
let sentAt = 0;
let artFor = null;        // cover url last sent
let liked = false;
let likedFor = null;
let volume = null;        // last volume asked by the remote (Spotify's SDK does not report it)

function musicState(s) {
  return {
    type: 'music_state',
    playing: !!(s.known && s.isPlaying),
    track: s.known ? s.title || '' : '',
    artist: s.known ? s.artist || '' : '',
    positionMs: Math.round(s.position || 0),
    durationMs: Math.round(s.duration || 0),
    volume: s.device?.volume ?? volume ?? 50,
    liked,
    device: s.device?.name || '',
  };
}

/** Sends the state when something the remote shows changed (not every second). */
function publish(force = false) {
  if (!hub.connected()) return;
  const m = musicState(player.getState());
  const keys = ['playing', 'track', 'artist', 'durationMs', 'volume', 'liked', 'device'];
  const expected = sent ? sent.positionMs + (sent.playing ? Date.now() - sentAt : 0) : 0;
  const jumped = !sent || Math.abs(m.positionMs - expected) > 3000;
  if (!force && sent && !jumped && keys.every((k) => sent[k] === m[k])) return;
  hub.send(m);
  sent = m;
  sentAt = Date.now();
}

async function refreshLiked(uri) {
  if (uri === likedFor) return;
  likedFor = uri;
  liked = uri ? await player.isSaved(uri).catch(() => false) : false;
  publish();
}

/** Cover → square 300 px, RGB565 little endian, base64. */
async function sendArt(url, force = false) {
  if (!hub.connected() || (!force && url === artFor)) return;
  artFor = url;
  if (!url) return;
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
    const side = Math.min(img.naturalWidth, img.naturalHeight);   // centre crop
    g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, ART, ART);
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
  if (url === artFor) hub.send({ type: 'art', key: url, size: ART, rgb565: btoa(bin) });
}

async function command({ action, value }) {
  const s = player.getState();
  try {
    if (action === 'toggle') await player.toggle();
    else if (action === 'next') await player.next();
    else if (action === 'prev') await player.prev();
    else if (action === 'volume' && Number.isInteger(value)) { volume = value; await player.setVolume(value); }
    else if (action === 'like' && s.trackUri) {
      await player.setSaved(s.trackUri, !liked);
      liked = !liked;
    }
  } catch { /* the next state tells the remote what really happened */ }
  publish(true);
}

export function initRemoteLink() {
  player.subscribe((s) => {
    publish();
    refreshLiked(s.known ? s.trackUri : null);
    sendArt(s.known ? s.art : null);
  });
  player.onSaved((uri, on) => { if (uri === likedFor) { liked = on; publish(); } });
  hub.on('music', command);
  hub.onConnect((up) => {
    if (!up) return;
    const s = player.getState();
    publish(true);
    sendArt(s.known ? s.art : null, true);
  });
}
