// Light / dark theme. Automatic: dark from sunset to sunrise at the weather's
// town (Open-Meteo times, local). The switch on the home overrides it until
// the next sunrise or sunset, then the automatic mode takes over again.
// index.html applies the last theme before the first paint (no white flash).
import { $, api } from './util.js';

const NOW = 'kd.theme.now';         // 'dark' | 'light': what is shown, read by index.html
const OVERRIDE = 'kd.theme';        // { mode, until } after a tap on the switch
const SUN = 'kd.sun';               // last known { rise, set } ("HH:MM", local)
const FALLBACK = { rise: '07:30', set: '19:00' };

const minutes = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const read = (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };

function sun() {
  const s = read(SUN);
  return s?.rise && s?.set ? s : FALLBACK;
}

/** Is it night now, and when does that change next (ms)? */
export function night(at = new Date(), s = sun()) {
  const m = at.getHours() * 60 + at.getMinutes();
  const rise = minutes(s.rise), set = minutes(s.set);
  const dark = m < rise || m >= set;
  const next = new Date(at);
  next.setSeconds(0, 0);
  if (m < rise) next.setHours(0, rise);
  else if (m < set) next.setHours(0, set);
  else { next.setDate(next.getDate() + 1); next.setHours(0, rise); }
  return { dark, next: next.getTime() };
}

function wanted() {
  const o = read(OVERRIDE);
  if (o?.mode && o.until > Date.now()) return o.mode === 'dark';
  if (o) localStorage.removeItem(OVERRIDE);
  return night().dark;
}

function apply() {
  const dark = wanted();
  document.body.classList.toggle('dark', dark);
  localStorage.setItem(NOW, dark ? 'dark' : 'light');
  $('theme-sw').setAttribute('aria-checked', String(dark));
  $('theme-knob').textContent = dark ? '☾' : '☀︎';
}

async function loadSun() {
  try {
    const w = await api('/api/weather');
    if (w?.sun?.rise && w?.sun?.set) localStorage.setItem(SUN, JSON.stringify(w.sun));
  } catch { /* keep the last known times */ }
  apply();
}

export function initTheme() {
  apply();
  loadSun();
  setInterval(apply, 30_000);                 // sunset / sunrise, end of an override
  setInterval(loadSun, 6 * 3600_000);         // the times move a little each day
  $('theme-sw').addEventListener('click', () => {
    const dark = !document.body.classList.contains('dark');
    // Same as the automatic mode: nothing to remember. Else: until the next change.
    if (dark === night().dark) localStorage.removeItem(OVERRIDE);
    else localStorage.setItem(OVERRIDE, JSON.stringify({ mode: dark ? 'dark' : 'light', until: night().next }));
    apply();
  });
}
