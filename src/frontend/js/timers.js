// Kitchen timers: several at once, kept in localStorage (a reload or a kiosk
// restart does not lose them). A finished timer rings (soft beeps through Web
// Audio) and shows a card on top of every screen until « Arrêter ».
// Shown in: the Minuteurs screen, the home timer block, the cooking mode.
import { $, el } from './util.js';

const KEY = 'kd-timers';
let timers = load();          // { id, label, total (s), end (ms) | left (ms, paused), paused, done }
const listeners = new Set();
let audio = null;
let beepTimer = null;
let customMin = 15;

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
function save() { localStorage.setItem(KEY, JSON.stringify(timers)); }

export const onChange = (fn) => listeners.add(fn);
export const list = () => timers.map((t) => ({ ...t, left: leftMs(t) }));
const leftMs = (t) => (t.done ? 0 : t.paused ? t.left : Math.max(0, t.end - Date.now()));

export function fmt(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : String(m).padStart(2, '0')) + ':' + String(r).padStart(2, '0');
}

export function add(label, seconds) {
  const t = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), label, total: seconds, end: Date.now() + seconds * 1000, paused: false, done: false };
  timers.push(t);
  save();
  changed();
  return t.id;
}
export function find(id) { return timers.find((t) => t.id === id); }
export function plusMinute(id) {
  const t = find(id); if (!t) return;
  if (t.done) { t.done = false; t.paused = false; t.end = Date.now() + 60_000; t.total = Math.max(t.total, 60); }
  else if (t.paused) t.left += 60_000;
  else t.end += 60_000;
  t.total += 60;
  save(); changed();
}
export function togglePause(id) {
  const t = find(id); if (!t || t.done) return;
  if (t.paused) { t.end = Date.now() + t.left; t.paused = false; delete t.left; }
  else { t.left = leftMs(t); t.paused = true; }
  save(); changed();
}
export function remove(id) {
  timers = timers.filter((t) => t.id !== id);
  save(); changed();
}

// ------------------------------------------------------------------ ticking
function tick() {
  let fired = false;
  for (const t of timers) {
    if (!t.done && !t.paused && t.end <= Date.now()) { t.done = true; fired = true; }
  }
  if (fired) save();
  changed();
}

function changed() {
  const l = list();
  listeners.forEach((fn) => fn(l));
  const ringing = l.filter((t) => t.done);
  showAlarm(ringing[0]);
  if (ringing.length) startBeeping(); else stopBeeping();
}

function startBeeping() {
  if (beepTimer) return;
  const beep = () => {
    try {
      audio ??= new AudioContext();
      for (const [i, f] of [[0, 880], [0.25, 660], [0.5, 880]]) {
        const o = audio.createOscillator(), g = audio.createGain();
        o.frequency.value = f; o.type = 'sine';
        g.gain.setValueAtTime(0.0001, audio.currentTime + i);
        g.gain.exponentialRampToValueAtTime(0.4, audio.currentTime + i + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + i + 0.22);
        o.connect(g).connect(audio.destination);
        o.start(audio.currentTime + i); o.stop(audio.currentTime + i + 0.25);
      }
    } catch { /* no audio: the card is still there */ }
  };
  beep();
  beepTimer = setInterval(beep, 2000);
}
function stopBeeping() { clearInterval(beepTimer); beepTimer = null; }

function showAlarm(t) {
  $('alarm').hidden = !t;
  if (!t) return;
  $('alarm').dataset.id = t.id;
  $('alarm-title').textContent = t.label;
}

// ------------------------------------------------------------------ rendering
/** Ring + time for one timer (Minuteurs screen and cooking mode). */
export function ring(t, sub) {
  const r = el('div', { class: 'ring' + (t.done ? ' done' : '') },
    el('div', {}, el('div', { class: 'rt', textContent: fmt(t.left) }), el('div', { class: 'rl', textContent: sub ?? (t.done ? 'Prêt !' : 'sur ' + fmt(t.total * 1000)) })));
  r.style.setProperty('--p', t.done ? 1 : 1 - t.left / (t.total * 1000));
  if (!t.done) r.style.setProperty('--c', 'var(--sage)');
  return r;
}

function renderScreen(l) {
  const n = l.length;
  $('tim-count').textContent = n ? `${n} en cours` : '';
  if (!n) {
    $('tim-grid').replaceChildren(el('div', { class: 'empty', textContent: 'Aucun minuteur. Choisis une durée ci-dessous, ou lance-le depuis une étape de recette.' }));
    return;
  }
  // Update in place when the same timers are shown (no flicker every 250 ms).
  const grid = $('tim-grid');
  const same = grid.dataset.ids === l.map((t) => t.id + t.done + t.paused).join();
  if (same) {
    l.forEach((t, i) => {
      const card = grid.children[i];
      card.querySelector('.rt').textContent = fmt(t.left);
      card.querySelector('.ring').style.setProperty('--p', t.done ? 1 : 1 - t.left / (t.total * 1000));
      card.querySelector('.rl').textContent = t.done ? 'Prêt !' : (t.paused ? 'en pause · ' : 'sur ') + fmt(t.total * 1000);
    });
    return;
  }
  grid.dataset.ids = l.map((t) => t.id + t.done + t.paused).join();
  grid.replaceChildren(...l.map((t) => el('div', { class: 'card tcard' + (t.done ? ' ringing' : '') },
    ring(t, t.done ? 'Prêt !' : (t.paused ? 'en pause · ' : 'sur ') + fmt(t.total * 1000)),
    el('div', { class: 'name t', textContent: t.label }),
    t.done
      ? el('div', { class: 'row-btns' },
        el('button', { type: 'button', class: 'btn soft', textContent: '+1 min', onclick: () => plusMinute(t.id) }),
        el('button', { type: 'button', class: 'btn terra', textContent: 'Arrêter', onclick: () => remove(t.id) }))
      : el('div', { class: 'row-btns' },
        el('button', { type: 'button', class: 'btn soft', textContent: '+1 min', onclick: () => plusMinute(t.id) }),
        el('button', { type: 'button', class: 'btn soft', 'aria-label': t.paused ? 'Reprendre' : 'Pause', textContent: t.paused ? '▶' : '❚❚', onclick: () => togglePause(t.id) }),
        el('button', { type: 'button', class: 'btn soft', 'aria-label': 'Supprimer', textContent: '✕', onclick: () => remove(t.id) })))));
}

function renderHomeBlock(l) {
  const running = l.filter((t) => !t.done).sort((a, b) => a.left - b.left);
  const ringing = l.find((t) => t.done);
  const first = ringing || running[0];
  $('timer-block').classList.toggle('ringing', !!ringing);
  const r = $('tb-ring');
  if (!first) {
    r.style.setProperty('--p', 0);
    $('tb-time').textContent = 'Minuteur';
    $('tb-time').classList.add('idle');
    $('tb-label').textContent = 'Lancer';
    return;
  }
  r.style.setProperty('--p', first.done ? 1 : 1 - first.left / (first.total * 1000));
  r.style.setProperty('--c', 'var(--terra)');
  $('tb-time').textContent = fmt(first.left);
  $('tb-time').classList.remove('idle');
  $('tb-label').textContent = first.label + (l.length > 1 ? ` · +${l.length - 1}` : '');
}

export function initTimers() {
  for (const b of document.querySelectorAll('[data-preset]')) {
    b.addEventListener('click', () => {
      const s = Number(b.dataset.preset);
      add((s / 60) + ' min', s);
    });
  }
  const label = () => { $('tim-custom-label').textContent = customMin + ' min'; };
  for (const b of document.querySelectorAll('[data-min]')) {
    b.addEventListener('click', () => {
      const step = customMin >= 30 ? 5 : 1;
      customMin = Math.min(240, Math.max(1, customMin + Number(b.dataset.min) * step));
      label();
    });
  }
  $('tim-custom-go').addEventListener('click', () => add(customMin + ' min', customMin * 60));
  $('alarm-stop').addEventListener('click', () => remove($('alarm').dataset.id));
  $('alarm-plus').addEventListener('click', () => plusMinute($('alarm').dataset.id));
  onChange(renderScreen);
  onChange(renderHomeBlock);
  setInterval(tick, 250);
  tick();
}
