// Clock HH:MM, French date (« Samedi 5 décembre ») and a greeting that follows
// the time of day. Refreshed every 10 s.
import { $ } from './util.js';

const dateFmt = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

function tick() {
  const now = new Date();
  const h = now.getHours();
  $('clock').textContent = String(h).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  const d = dateFmt.format(now);
  $('date').textContent = d.charAt(0).toUpperCase() + d.slice(1);
  $('hello').textContent = h >= 18 || h < 4 ? 'Bonsoir,' : 'Bonjour,';
}

export function initClock() {
  tick();
  setInterval(tick, 10_000);
}
