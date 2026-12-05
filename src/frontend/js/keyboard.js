// Home-made AZERTY keyboard (spec 5.8, rules C5/C6).
// - Opens when a field marked data-kb is tapped; fields use inputmode="none" so
//   no system keyboard appears, but they keep their native caret and selection.
// - Never hides the field: whatever screen holds it is lifted above the keyboard.
// - Long press on e a u i o c y shows the French accents.
// - OK closes and fires a « keyboard-go » event on the field; ✕ or a tap above
//   the keyboard closes it and keeps the text.
import { $, el } from './util.js';

const KB_HEIGHT = 220;
const LONG_PRESS_MS = 420;
const ACCENTS = {
  e: ['é', 'è', 'ê', 'ë'], a: ['à', 'â', 'æ'], u: ['ù', 'û', 'ü'], i: ['î', 'ï'],
  o: ['ô', 'ö', 'œ'], c: ['ç'], y: ['ÿ'],
};
const LAYOUTS = {
  letters: [
    ['a', 'z', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
    ['q', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'm'],
    ['{shift}', 'w', 'x', 'c', 'v', 'b', 'n', "'", '{bksp}'],
    ['{close}', '{sym}', '{space}', '{go}'],
  ],
  symbols: [
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
    ['-', '/', '.', ',', "'", '"', '!', '?', '@', '#'],
    ['{abc}', '(', ')', ';', ':', '€', '$', '%', '{bksp}'],
    ['{close}', '{abc}', '{space}', '{go}'],
  ],
};
const LABELS = {
  '{shift}': '⇧', '{bksp}': '⌫', '{close}': '✕ Fermer', '{space}': 'espace',
  '{go}': 'OK →', '{sym}': '?123', '{abc}': 'ABC',
};
const CLASSES = {
  '{shift}': 'wide', '{bksp}': 'wide', '{close}': 'wide', '{sym}': 'wide', '{abc}': 'wide',
  '{space}': 'space', '{go}': 'go',
};

let target = null;          // the field being edited
let mode = 'letters';
let shift = false;
let lifted = null;          // element we translated to keep the field visible
let popup = null;           // accent popup
const kb = () => $('keyboard');

export const isOpen = () => kb().classList.contains('open');

function render() {
  const rows = LAYOUTS[mode].map((row) => el('div', { class: 'kb-row' }, ...row.map((k) => {
    const label = LABELS[k] ?? (shift ? k.toUpperCase() : k);
    const key = el('button', { type: 'button', class: 'key ' + (CLASSES[k] || ''), textContent: label });
    key.dataset.key = k;
    if (k === '{shift}' && shift) key.classList.add('on');
    return key;
  })));
  kb().replaceChildren(...rows);
}

function insert(text) {
  if (!target) return;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  target.setRangeText(text, start, end, 'end');
  target.dispatchEvent(new Event('input', { bubbles: true }));
}

function backspace() {
  if (!target) return;
  let start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  if (start === end && start > 0) start -= 1;
  target.setRangeText('', start, end, 'end');
  target.dispatchEvent(new Event('input', { bubbles: true }));
}

function press(k) {
  switch (k) {
    case '{shift}': shift = !shift; render(); return;
    case '{bksp}': backspace(); return;
    case '{space}': insert(' '); return;
    case '{sym}': mode = 'symbols'; render(); return;
    case '{abc}': mode = 'letters'; render(); return;
    case '{close}': close(); return;
    case '{go}': {
      const field = target;
      close();
      field?.dispatchEvent(new CustomEvent('keyboard-go', { bubbles: true }));
      return;
    }
    default:
      insert(shift ? k.toUpperCase() : k);
      if (shift) { shift = false; render(); }   // shift is one-shot
  }
}

function showAccents(keyEl, base) {
  hideAccents();
  const r = keyEl.getBoundingClientRect();
  const variants = ACCENTS[base].map((a) => (shift ? a.toUpperCase() : a));
  popup = el('div', { class: 'accents' }, ...variants.map((a) => {
    const b = el('button', { type: 'button', class: 'key', textContent: a });
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      insert(a);
      if (shift) { shift = false; render(); }
      hideAccents();
    });
    return b;
  }));
  document.body.append(popup);
  const w = popup.offsetWidth;
  popup.style.left = Math.min(Math.max(4, r.left + r.width / 2 - w / 2), innerWidth - w - 4) + 'px';
  popup.style.top = (r.top - popup.offsetHeight - 6) + 'px';
}

function hideAccents() { popup?.remove(); popup = null; }

function wireKeys() {
  let timer = null;
  let longPressed = false;
  kb().addEventListener('pointerdown', (e) => {
    e.preventDefault();                       // keep focus (and caret) in the field
    const key = e.target.closest('.key');
    if (!key) return;
    key.classList.add('pressed');
    longPressed = false;
    const base = key.dataset.key?.toLowerCase();
    if (ACCENTS[base]) {
      timer = setTimeout(() => { longPressed = true; showAccents(key, base); }, LONG_PRESS_MS);
    }
  });
  const release = (e) => {
    clearTimeout(timer);
    for (const k of kb().querySelectorAll('.pressed')) k.classList.remove('pressed');
    if (e.type !== 'pointerup') return;
    const key = e.target.closest?.('.key');
    if (key && !longPressed) { hideAccents(); press(key.dataset.key); }
  };
  kb().addEventListener('pointerup', release);
  kb().addEventListener('pointercancel', release);
  kb().addEventListener('pointerleave', release);
}

/** Move whatever holds the field up so it stays above the keyboard. The field
 *  position is measured without the container's current (maybe animating)
 *  transform, so reopening quickly after a close still lifts it correctly. */
function lift() {
  const container = target.closest('#screens');
  if (lifted && lifted !== container) unlift();
  if (!container) return;
  const shift = new DOMMatrixReadOnly(getComputedStyle(container).transform).m42;
  const naturalBottom = target.getBoundingClientRect().bottom - shift;
  const limit = innerHeight - KB_HEIGHT - 12;
  if (naturalBottom > limit) {
    lifted = container;
    lifted.style.transform = `translateY(${-(naturalBottom - limit)}px)`;
  } else {
    container.style.transform = '';
  }
}

function unlift() {
  if (lifted) lifted.style.transform = '';
  lifted = null;
}

export function open(field) {
  if (target && target !== field) target.classList.remove('kb-target');
  target = field;
  mode = 'letters';
  shift = false;
  render();
  kb().classList.add('open');
  kb().setAttribute('aria-hidden', 'false');
  if (document.activeElement !== field) field.focus({ preventScroll: true });
  lift();
}

export function close() {
  hideAccents();
  kb().classList.remove('open');
  kb().setAttribute('aria-hidden', 'true');
  unlift();
  target?.blur();
  target = null;
}

export function initKeyboard() {
  render();
  wireKeys();
  document.addEventListener('focusin', (e) => {
    if (e.target.matches?.('input[data-kb]')) open(e.target);
  });
  document.addEventListener('click', (e) => {
    if (e.target.matches?.('input[data-kb]') && !isOpen()) open(e.target);
  });
  // Tap anywhere outside the keyboard and the field: close, keep the text.
  document.addEventListener('pointerdown', (e) => {
    if (!isOpen()) return;
    if (kb().contains(e.target) || popup?.contains(e.target) || e.target === target) return;
    if (e.target.matches?.('input[data-kb]')) return;
    if (e.target.closest?.('.clear-x')) return;          // emptying the field keeps the keyboard   // switching field: focusin reopens
    close();
  }, true);
}
