// Weather block on the home (Open-Meteo through /api/weather, every 15 min).
// When it fails (Pi offline, unknown city), a short line says so and it retries
// every minute until it answers.
import { $, el } from './util.js';

const REFRESH_MS = 15 * 60_000;
const RETRY_MS = 60_000;
let timer;
// WMO weather codes → [French label, day icon, night icon]
const CODES = [
  [[0], 'Ciel dégagé', '☀️', '🌙'], [[1], 'Plutôt dégagé', '🌤️', '🌙'], [[2], 'Éclaircies', '⛅', '☁️'],
  [[3], 'Couvert', '☁️', '☁️'], [[45, 48], 'Brouillard', '🌫️', '🌫️'],
  [[51, 53, 55, 56, 57], 'Bruine', '🌦️', '🌧️'], [[61, 63, 65, 66, 67], 'Pluie', '🌧️', '🌧️'],
  [[71, 73, 75, 77, 85, 86], 'Neige', '🌨️', '🌨️'], [[80, 81, 82], 'Averses', '🌦️', '🌧️'],
  [[95, 96, 97, 99], 'Orage', '⛈️', '⛈️'],
];
export function describe(code, isDay = 1) {
  const c = CODES.find(([codes]) => codes.includes(code));
  return c ? { label: c[1], icon: isDay ? c[2] : c[3] } : { label: '', icon: '🌡️' };
}
const deg = (t) => Math.round(t) + '°';

export async function refreshWeather() {
  const box = $('weather');
  try {
    const r = await fetch('/api/weather');
    if (!r.ok) throw new Error(r.status);
    const w = await r.json();
    const now = describe(w.now.code, w.now.is_day);
    const rain = w.today.rain != null && w.today.rain >= 30 ? ` · 💧 ${w.today.rain} %` : '';
    box.replaceChildren(
      el('span', { class: 'w-icon', textContent: now.icon }),
      el('span', { class: 'w-temp', textContent: deg(w.now.temp) }),
      el('span', { class: 'w-txt' },
        el('span', { textContent: now.label }),
        el('span', { class: 'meta', textContent: `${deg(w.today.min)} / ${deg(w.today.max)}${rain} · ${w.city}` })));
    box.classList.remove('off');
    box.hidden = false;
    return true;
  } catch {
    box.replaceChildren(el('span', { class: 'meta', textContent: '🌡️ Météo indisponible pour l’instant' }));
    box.classList.add('off');
    box.hidden = false;
    return false;
  }
}

async function loop() {
  const ok = await refreshWeather();
  clearTimeout(timer);
  timer = setTimeout(loop, ok ? REFRESH_MS : RETRY_MS);
}

export function initWeather() {
  loop();
}
