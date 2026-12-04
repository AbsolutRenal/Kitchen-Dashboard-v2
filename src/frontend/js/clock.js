// Clock HH:MM and French date (« Vendredi 4 décembre 2026 »), refreshed every 10 s.
import { $ } from './util.js';

const dateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

function tick() {
  const now = new Date();
  $('clock').textContent = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const d = dateFmt.format(now);
  $('date').textContent = d.charAt(0).toUpperCase() + d.slice(1);
}

export function initClock() {
  tick();
  setInterval(tick, 10_000);
}
