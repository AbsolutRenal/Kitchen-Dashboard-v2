// Light / dark theme, switched on the home. Kept in localStorage so the
// dashboard comes back in the same mode after a restart (index.html applies it
// before the first paint).
import { $ } from './util.js';

const KEY = 'kd.theme';

function paint() {
  const dark = document.body.classList.contains('dark');
  $('theme-sw').setAttribute('aria-checked', String(dark));
  $('theme-knob').textContent = dark ? '☾' : '☀︎';
}

export function initTheme() {
  paint();
  $('theme-sw').addEventListener('click', () => {
    const dark = document.body.classList.toggle('dark');
    localStorage.setItem(KEY, dark ? 'dark' : 'light');
    paint();
  });
}
