// Cooking mode: one step at a time, in big type. The duration of the step (if
// any) is highlighted and gets a timer on the right; the ingredients the step
// mentions are shown as chips. The screen stays on (Wake Lock) while cooking.
// Progress is remembered for the home « Reprendre » block.
import { $, el, toast } from './util.js';
import * as nav from './nav.js';
import * as timers from './timers.js';
import { findDuration, durationLabel, ingredientsInStep } from './recipe-text.js';
import { setLast } from './recipes.js';

let recipe = null;
let steps = [];              // flat list of { text, section }
let i = 0;
let wakeLock = null;
const stepTimer = new Map();   // step index → timer id started from it

function flatten(r) {
  return r.sections.flatMap((s) => s.steps.map((text) => ({ text, section: s.title })));
}

function highlighted(text) {
  const d = findDuration(text);
  if (!d) return [text];
  return [text.slice(0, d.index), el('em', { textContent: d.text }), text.slice(d.index + d.text.length)];
}

function renderTimer() {
  const box = $('cook-timer');
  const d = findDuration(steps[i]?.text);
  if (!d) {
    // No duration in this step: a quick timer, in case.
    // Timers tick every 250 ms: never rebuild buttons that did not change,
    // or a tap that straddles a rebuild is lost.
    if (box.dataset.id === 'quick' + i) return;
    box.dataset.id = 'quick' + i;
    box.replaceChildren(el('span', { class: 'k', textContent: 'Minuteur' }),
      el('div', { class: 'mut small', textContent: 'Pas de durée dans cette étape.' }),
      el('div', { class: 'row-btns' }, ...[5, 10, 20].map((m) => el('button', {
        type: 'button', class: 'btn soft', textContent: m + ' min',
        onclick: () => { timers.add(recipe.title, m * 60, 'recipe'); toast(`Minuteur lancé : ${m} min`); },
      }))));
    return;
  }
  const t = stepTimer.has(i) ? timers.list().find((x) => x.id === stepTimer.get(i)) : null;
  if (!t) {
    stepTimer.delete(i);
    if (box.dataset.id === 'idle' + i) return;
    box.dataset.id = 'idle' + i;
    const idle = el('div', { class: 'ring' }, el('div', {}, el('div', { class: 'rt', textContent: timers.fmt(d.seconds * 1000) }), el('div', { class: 'rl', textContent: durationLabel(d.seconds) })));
    box.replaceChildren(idle, el('button', {
      type: 'button', class: 'btn terra', id: 'cook-start', textContent: '⏱ Lancer',
      onclick: () => { stepTimer.set(i, timers.add(`${recipe.title} · étape ${i + 1}`, d.seconds, 'recipe')); renderTimer(); },
    }));
    return;
  }
  const same = box.dataset.id === t.id + t.done + t.paused;
  if (same) {
    box.querySelector('.rt').textContent = timers.fmt(t.left);
    box.querySelector('.ring').style.setProperty('--p', t.done ? 1 : 1 - t.left / (t.total * 1000));
    return;
  }
  box.dataset.id = t.id + t.done + t.paused;
  box.replaceChildren(timers.ring(t, t.done ? 'Prêt !' : t.paused ? 'en pause' : 'en cours'),
    el('div', { class: 'row-btns' },
      el('button', { type: 'button', class: 'btn soft', textContent: '+1 min', onclick: () => timers.plusMinute(t.id) }),
      t.done
        ? el('button', { type: 'button', class: 'btn terra', textContent: 'Arrêter', onclick: () => { timers.remove(t.id); stepTimer.delete(i); renderTimer(); } })
        : el('button', { type: 'button', class: 'btn soft', textContent: t.paused ? '▶' : '❚❚', 'aria-label': t.paused ? 'Reprendre' : 'Pause', onclick: () => timers.togglePause(t.id) })));
}

function render() {
  const n = steps.length;
  const s = steps[i];
  $('cook-head').textContent = `${recipe.title} · étape ${i + 1} sur ${n}`;
  $('cook-segs').replaceChildren(...steps.map((_, k) => el('i', { class: k <= i ? 'on' : '' })));
  const text = $('cook-text');
  text.className = 'cook-text serif scroll' + (s.text.length > 260 ? ' xlong' : s.text.length > 140 ? ' long' : '');
  text.replaceChildren(...highlighted(s.text));
  text.scrollTop = 0;
  const lines = recipe.ingredient_groups.flatMap((g) => g.items);
  $('cook-ings').replaceChildren(...ingredientsInStep(s.text, lines).map((name) => el('span', { class: 'chip', textContent: name })));
  $('cook-prev').disabled = i === 0;
  $('cook-prev').textContent = i === 0 ? '← Étape' : `← Étape ${i}`;
  $('cook-next').textContent = i === n - 1 ? 'Terminé ✓' : `Étape ${i + 2} →`;
  $('cook-timer').dataset.id = '';
  renderTimer();
  setLast({ step: i });
}

async function keepAwake() {
  try {
    wakeLock = await navigator.wakeLock?.request('screen');
    $('cook-awake').hidden = !wakeLock;
  } catch {
    $('cook-awake').hidden = true;
  }
}

function release() {
  wakeLock?.release?.().catch(() => {});
  wakeLock = null;
}

export function startCooking(r, step = 0) {
  if (recipe?.url !== r.url) stepTimer.clear();
  recipe = r;
  steps = flatten(r);
  if (!steps.length) return;
  i = Math.min(Math.max(0, step), steps.length - 1);
  nav.go('cook');
  render();
  keepAwake();
}

export function initCook() {
  $('cook-prev').addEventListener('click', () => { if (i > 0) { i--; render(); } });
  $('cook-next').addEventListener('click', () => {
    if (i < steps.length - 1) { i++; render(); return; }
    setLast({ step: null });      // finished: the home shows it as the last recipe, not « reprendre »
    nav.back();
  });
  timers.onChange(() => { if (nav.current() === 'cook') renderTimer(); });
  nav.onChange((s) => { if (s === 'cook') keepAwake(); else release(); });
  // The lock is dropped when the page is hidden; take it again when back.
  document.addEventListener('visibilitychange', () => { if (!document.hidden && nav.current() === 'cook') keepAwake(); });
}
