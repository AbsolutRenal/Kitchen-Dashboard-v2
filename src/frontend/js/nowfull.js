// « En écoute » full screen: the cover, title, artist and album, big controls,
// and what comes next. Opens from the cover on the Music screen, and by itself
// as a screen saver after 10 minutes without a touch while music plays. The
// background takes the colours of the cover; it fades at each new song.
import { $, fmtTime } from './util.js';
import * as player from './player.js';
import * as nav from './nav.js';

const IDLE_MS = 10 * 60_000;
let lastTouch = Date.now();
let artShown = null;
let nextFor = null;

const deviceLabel = (d) => (!d ? '' : d.self ? '🍳 Ce tableau de bord' : '🔊 ' + d.name);

export const isOpen = () => !$('nowfull').hidden;

export function openFull() {
  $('nowfull').hidden = false;
  render(player.getState());
  refreshNext(true);
}
export function closeFull() { $('nowfull').hidden = true; }

// Average colour of the cover → three shades for the background.
function tint(url) {
  const box = $('nowfull');
  const set = (r, g, b) => {
    const mix = (k) => `rgb(${Math.round(r * k)}, ${Math.round(g * k)}, ${Math.round(b * k)})`;
    box.style.setProperty('--nf-a', mix(0.78));
    box.style.setProperty('--nf-b', mix(0.5));
    box.style.setProperty('--nf-c', mix(0.28));
  };
  if (!url) return set(90, 120, 105);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    try {
      const c = document.createElement('canvas'); c.width = c.height = 16;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0, 16, 16);
      const d = g.getImageData(0, 0, 16, 16).data;
      let r = 0, gr = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
      const n = d.length / 4;
      set(r / n, gr / n, b / n);
    } catch { set(90, 120, 105); }   // picture without CORS: neutral sage
  };
  img.onerror = () => set(90, 120, 105);
  img.src = url;
}

async function refreshNext(force) {
  const s = player.getState();
  const key = s.trackUri + '|' + player.getUpNext().map((t) => t.uri).join(',');
  if (!force && key === nextFor) return;
  nextFor = key;
  const mine = player.getUpNext()[0];
  const t = mine || (await player.upcoming())[0];
  if (key !== nextFor) return;
  $('nf-next').textContent = t ? `Ensuite : ${t.name}${t.sub ? ' · ' + t.sub : ''}` : '';
}

function render(s) {
  if (!isOpen()) return;
  if (s.art !== artShown) {
    const first = artShown === null;
    artShown = s.art;
    const apply = () => {
      $('nf-art').style.backgroundImage = s.art ? `url("${s.art}")` : '';
      $('nf-title').textContent = s.known ? s.title : 'Rien en cours';
      $('nf-artist').textContent = s.artist || '';
      $('nf-album').textContent = s.album || '';
      $('nowfull').classList.remove('swap');
    };
    tint(s.art);
    if (first) apply(); else { $('nowfull').classList.add('swap'); setTimeout(apply, 380); }
  } else {
    $('nf-title').textContent = s.known ? s.title : 'Rien en cours';
    $('nf-artist').textContent = s.artist || '';
    $('nf-album').textContent = s.album || '';
  }
  $('nf-dev').textContent = deviceLabel(s.device);
  $('nf-progress').style.width = (s.duration ? (100 * s.position) / s.duration : 0) + '%';
  $('nf-cur').textContent = fmtTime(s.position);
  $('nf-tot').textContent = fmtTime(s.duration);
  refreshNext(false);
}

export function initNowFull() {
  $('now-art').addEventListener('click', openFull);   // the cover or its ⤢ button
  $('nf-close').addEventListener('click', closeFull);
  // A tap outside the controls, or a swipe down, closes it.
  let y0 = null;
  $('nowfull').addEventListener('pointerdown', (e) => { y0 = e.clientY; });
  $('nowfull').addEventListener('pointerup', (e) => {
    if (y0 != null && e.clientY - y0 > 80) closeFull();
    y0 = null;
  });
  $('nowfull').addEventListener('click', (e) => {
    if (!e.target.closest('.nf-ctl, .nf-head')) closeFull();
  });
  player.subscribe(render);
  player.onQueue(() => refreshNext(false));
  // Screen saver: 10 minutes without a touch while music plays (not while cooking or ringing).
  for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, () => { lastTouch = Date.now(); }, true);
  setInterval(() => {
    const s = player.getState();
    if (isOpen() || !s.known || !s.isPlaying || Date.now() - lastTouch < IDLE_MS) return;
    if (nav.current() === 'cook' || !$('alarm').hidden) return;
    openFull();
  }, 5000);
}
