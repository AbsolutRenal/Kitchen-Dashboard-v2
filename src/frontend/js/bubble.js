// Music bubble + mini player (spec 5.6 / 5.7, rules C9 to C16, BUG-001).
// A tap on the bubble only opens or closes the mini player, in place. It never
// changes tab: the bubble is its own <button>, and nothing here touches nav.
import { $ } from './util.js';
import * as player from './player.js';

const IDLE_MS = 10_000;
let idleTimer;

const isOpen = () => $('mini').classList.contains('open');

function place() {
  const b = $('bubble').getBoundingClientRect();
  const mini = $('mini');
  mini.style.top = (b.bottom + 10) + 'px';
  mini.style.left = (b.right - mini.offsetWidth) + 'px';
}

function armIdle() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(close, IDLE_MS);       // silent: no visible countdown (C15)
}

export function open() {
  if (!$('bubble').classList.contains('visible')) return;
  place();
  $('mini').classList.add('open');
  $('bubble').classList.add('open');
  $('bubble').setAttribute('aria-expanded', 'true');
  armIdle();
}

export function close() {
  clearTimeout(idleTimer);
  $('mini').classList.remove('open');
  $('bubble').classList.remove('open');
  $('bubble').setAttribute('aria-expanded', 'false');
}

export const toggle = () => (isOpen() ? close() : open());

export function initBubble() {
  $('bubble').addEventListener('click', toggle);

  // Every tap inside the card restarts the 10 s.
  $('mini').addEventListener('pointerdown', armIdle);
  // Tap anywhere else closes it. The tap still reaches what was under it.
  document.addEventListener('pointerdown', (e) => {
    if (!isOpen()) return;
    if ($('mini').contains(e.target) || $('bubble').contains(e.target)) return;
    close();
  }, true);

  player.subscribe((s) => {
    const bubble = $('bubble');
    bubble.classList.toggle('visible', s.known);              // C16: visible as soon as a track is known
    bubble.classList.toggle('paused', s.known && !s.isPlaying);
    bubble.style.backgroundImage = s.art ? `url("${s.art}")` : '';
    if (!s.known) close();
  });
}
