// Reading recipe text: durations in steps (for timers), quantities (for the
// servings stepper), ingredient names (for the cooking mode chips).
// Pure functions, no DOM.

const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// « 45 min », « 1 h 30 », « 1h30 », « 10 à 15 minutes », « 2 heures », « 30 secondes »
const DURATION = /(\d+(?:[,.]\d+)?)\s*(?:(?:à|a|-|ou)\s*(\d+(?:[,.]\d+)?)\s*)?(h(?:eures?)?|min(?:utes?)?|mn|secondes?|sec)\b(?:\s*(\d{1,2})(?!\s*(?:min|mn|sec|°)))?/i;

/** First duration found in a step: { seconds, text, index } or null. */
export function findDuration(text) {
  const m = DURATION.exec(text || '');
  if (!m) return null;
  const n = parseFloat(m[1].replace(',', '.'));
  const unit = m[3].toLowerCase();
  let seconds = unit.startsWith('h') ? n * 3600 : unit.startsWith('s') ? n : n * 60;
  if (unit.startsWith('h') && m[4]) seconds += Number(m[4]) * 60;   // 1 h 30
  if (!seconds || seconds > 24 * 3600) return null;
  return { seconds: Math.round(seconds), text: m[0].trim(), index: m.index };
}

export function durationLabel(seconds) {
  const m = Math.round(seconds / 60);
  if (seconds < 60) return seconds + ' s';
  if (m < 60) return m + ' min';
  return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') : '');
}

/** « 4 personnes », « 6 parts », « 8 » → 4 / 6 / 8, or null. */
export function servingsOf(yields) {
  const m = /(\d+)/.exec(yields || '');
  const n = m ? Number(m[1]) : null;
  return n && n > 0 && n < 100 ? n : null;
}

const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3 };
const QTY = /^\s*(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?|[½¼¾⅓⅔])(\s*(?:à|-)\s*(\d+(?:[.,]\d+)?))?/;

function parseQty(s) {
  if (FRACTIONS[s]) return FRACTIONS[s];
  const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(s);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = /^(\d+)\/(\d+)$/.exec(s);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  return parseFloat(s.replace(',', '.'));
}

function fmtQty(x) {
  if (x >= 10) return String(Math.round(x));
  const whole = Math.floor(x), rest = x - whole;
  const near = (v) => Math.abs(rest - v) < 0.04;
  const frac = near(0.5) ? '½' : near(0.25) ? '¼' : near(0.75) ? '¾' : near(1 / 3) ? '⅓' : near(2 / 3) ? '⅔' : null;
  if (rest < 0.04) return String(whole);
  if (rest > 0.96) return String(whole + 1);
  if (frac) return (whole ? whole + ' ' : '') + frac;
  return (x >= 10 ? Math.round(x) : Math.round(x * 10) / 10).toString().replace('.', ',');
}

/** Ingredient line with its leading quantity multiplied by factor. */
export function scaleLine(line, factor) {
  if (!factor || factor === 1) return line;
  const m = QTY.exec(line);
  if (!m) return line;
  const a = parseQty(m[1]);
  if (!Number.isFinite(a)) return line;
  let out = fmtQty(a * factor);
  if (m[3]) out += ' à ' + fmtQty(parseFloat(m[3].replace(',', '.')) * factor);
  return line.slice(0, m.index) + line.slice(m.index).replace(m[0].trim(), out);
}

const UNITS = /^(?:kg|g|gr|grammes?|mg|l|litres?|dl|cl|ml|c\.?\s*à\s*\.?\s*(?:s|c|soupe|café)|cuill(?:è|e)res?\s*à\s*(?:soupe|café)|cs|cc|pinc[ée]es?|gousses?|tranches?|sachets?|bo[iî]tes?|unit[ée]s?|verres?|tasses?|bottes?|brins?|feuilles?|morceaux?|filets?|pots?|noix|noisettes?|zestes?|poign[ée]es?|branches?|cubes?|rouleaux?|p[aâ]tes?\s+(?=feuillet|bris|sabl))\b\.?\s*/i;

/** Main word(s) of an ingredient line: « 350 g de poivrons rouges » → « poivrons rouges ». */
export function ingredientName(line) {
  let s = (line || '').replace(QTY, '').trim();
  for (let i = 0; i < 2; i++) s = s.replace(UNITS, '').trim();
  s = s.replace(/^(?:de\s+la\s+|de\s+l'|de\s+|d'|du\s+|des\s+|la\s+|le\s+|les\s+|l')/i, '');
  s = s.split(/[,(:;]| pour | ou /)[0].trim();
  // « huile d'olive », « pomme de terre », else the first word only
  const w = s.split(/\s+/).filter(Boolean);
  if (/^d'/i.test(w[1] || '')) return w[0] + ' ' + w[1];
  if (/^de$/i.test(w[1] || '') && w[2]) return w.slice(0, 3).join(' ');
  return w[0] || '';
}

/** Ingredients that the step text mentions (names, deduplicated). */
export function ingredientsInStep(step, lines) {
  const text = ' ' + norm(step).replace(/[^a-z0-9]+/g, ' ') + ' ';
  const out = [];
  for (const line of lines) {
    const name = ingredientName(line);
    const first = norm(name).split(' ')[0] || '';
    if (first.length < 3) continue;
    const stem = first.replace(/(es|s|x)$/, '');
    if (stem.length >= 3 && text.includes(' ' + stem) && !out.some((o) => norm(o) === norm(name))) {
      out.push(name.charAt(0).toUpperCase() + name.slice(1));
    }
  }
  return out.slice(0, 6);
}
