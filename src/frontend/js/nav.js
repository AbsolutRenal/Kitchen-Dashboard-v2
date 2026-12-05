// Navigation: one screen at a time. The home is the root; every other screen
// is pushed on a stack and has « ← » at the top left, labelled with where it
// goes back to. No tab bar (zen design in blocks).
import { $ } from './util.js';

const NAMES = { home: 'Accueil', results: 'Résultats', recipe: 'Recette', cook: 'Recette', carnet: 'Carnet', timers: 'Minuteurs', music: 'Musique', shopping: 'Courses', ideas: 'Idées' };
// Screens with room for the compact player strip at the bottom left.
const STRIP = new Set(['results', 'recipe', 'cook', 'carnet']);
const stack = ['home'];
const listeners = new Set();

export const current = () => stack.at(-1);
export const onChange = (fn) => listeners.add(fn);
export const hasStrip = () => STRIP.has(current());

function render() {
  const s = current();
  for (const el of document.querySelectorAll('.screen')) el.classList.toggle('active', el.dataset.screen === s);
  const back = $('back');
  back.hidden = s === 'home';
  back.textContent = s === 'cook' ? '✕ Quitter' : '← ' + NAMES[stack.at(-2) || 'home'];
  // A straight way home when « ← » does not already go there.
  $('home-btn').hidden = stack.length <= 2;
  document.body.dataset.screen = s;
  listeners.forEach((fn) => fn(s));
}

/** Opens a screen. Going to a screen already in the stack goes back to it. */
export function go(screen) {
  if (screen === 'home') stack.length = 1;
  else {
    const i = stack.indexOf(screen);
    if (i >= 0) stack.length = i + 1;
    else stack.push(screen);
  }
  render();
}

/** Replaces the current screen (recipe → cooking mode keeps one « back »). */
export function replace(screen) {
  if (stack.length > 1) stack.pop();
  go(screen);
}

export function back() {
  if (stack.length > 1) stack.pop();
  render();
}

export function initNav() {
  $('back').addEventListener('click', back);
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-go]');
    if (b) go(b.dataset.go);
  });
  // Spotify login comes back to /#musique.
  const fromHash = { '#musique': 'music', '#minuteurs': 'timers', '#carnet': 'carnet', '#courses': 'shopping', '#idees': 'ideas' }[location.hash];
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  if (fromHash) stack.push(fromHash);
  render();
}
