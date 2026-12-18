// Recipes: search (Marmiton, 750g on the Pi) or a pasted recipe link, results,
// recipe sheet (servings, ingredients to tick, timers on steps), carnet
// (saved recipes) and the « Reprendre » block of the home (ADR-001).
import { $, el, toast, fmtMinutes, api } from './util.js';
import { syncClear } from './clearable.js';
import * as nav from './nav.js';
import * as keyboard from './keyboard.js';
import * as timers from './timers.js';
import { findDuration, durationLabel, servingsOf, scaleLine } from './recipe-text.js';
import { startCooking } from './cook.js';
import { addToShopping } from './shopping.js';

const LAST = 'kd-last';      // last recipe opened: { recipe, favId, step } (home « Reprendre »)
let current = null;          // recipe on screen
let currentFavId = null;
let servings = null, baseServings = null;
let ticked = new Set();      // ingredient lines ticked (index « g:i »)
let favourites = [];
let results = [];
let sourceFilter = null;
let tagFilter = null;

const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const EMOJI = ['🍲', '🥘', '🍝', '🥗', '🍰', '🥧', '🍳', '🥞'];
const emojiFor = (title) => EMOJI[[...(title || '')].reduce((a, c) => a + c.charCodeAt(0), 0) % EMOJI.length];

/** Round picture of a dish; an emoji on a plate when there is no photo. */
export function plate(image, title, cls = 'plate') {
  const p = el('div', { class: cls });
  const emoji = () => { p.replaceChildren(); p.textContent = emojiFor(title); };
  if (image) {
    const img = el('img', { src: image, alt: '', loading: 'lazy', referrerPolicy: 'no-referrer' });
    img.addEventListener('error', emoji);
    p.append(img);
  } else emoji();
  return p;
}

// ---------------------------------------------------------------- last recipe (home)
export function getLast() {
  try { return JSON.parse(localStorage.getItem(LAST)); } catch { return null; }
}
export function setLast(patch) {
  const last = { ...(getLast() || {}), ...patch };
  localStorage.setItem(LAST, JSON.stringify(last));
  renderResume();
}

export function renderResume() {
  const last = getLast();
  const box = $('resume');
  const n = favourites.length;
  const carnetBtn = el('button', { type: 'button', class: 'btn ghost', textContent: `Mes recettes · ${n}`, onclick: () => openCarnet() });
  if (!last?.recipe) {
    box.replaceChildren(
      el('div', { class: 'plate', textContent: '🍲' }),
      el('div', { class: 'txt' },
        el('span', { class: 'k', textContent: 'Mon carnet' }),
        el('h3', { textContent: n ? `${n} recette${n > 1 ? 's' : ''} gardée${n > 1 ? 's' : ''}` : 'Aucune recette gardée' }),
        el('div', { class: 'meta', textContent: 'Cherche une recette ci-dessus, ou colle son lien.' }),
        el('div', { class: 'row-btns' }, carnetBtn)));
    return;
  }
  const r = last.recipe;
  const total = (r.sections || []).reduce((a, s) => a + s.steps.length, 0);
  const label = last.step != null && total ? `Reprendre · étape ${last.step + 1} sur ${total}` : 'Dernière recette';
  box.replaceChildren(
    plate(r.image, r.title),
    el('div', { class: 'txt' },
      el('span', { class: 'k', textContent: label }),
      el('h3', { class: 't', textContent: r.title }),
      el('div', { class: 'meta', textContent: [fmtMinutes(r.total_time), r.yields, r.source].filter(Boolean).join(' · ') }),
      el('div', { class: 'row-btns' },
        el('button', {
          type: 'button', class: 'btn', textContent: 'Continuer',
          onclick: () => {
            showRecipe(r, last.favId);
            nav.go('recipe');
            if (last.step != null && r.mode === 'recipe') startCooking(r, last.step);
          },
        }),
        carnetBtn)));
}

// ---------------------------------------------------------------- search
/** A recipe link typed or pasted in the search field (« https:// » optional),
 *  for sites we do not search, such as Journal des Femmes or CuisineAZ (their
 *  robots.txt forbids automated searches, their recipe pages are fine). */
export function recipeLink(text) {
  const t = text.trim();
  if (/\s/.test(t)) return null;
  const m = t.match(/^(https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,}|(?:\d{1,3}\.){3}\d{1,3})(:\d+)?(\/\S*)$/i);
  if (!m || m[4].length < 2) return null;
  return (m[1] || 'https://').toLowerCase() + m[2].toLowerCase() + (m[3] || '') + m[4];
}

function resultCard(x) {
  const b = el('button', { type: 'button', class: 'card rcard' },
    plate(x.image, x.title),
    el('div', { class: 'txt' },
      el('div', { class: 't', textContent: x.title }),
      el('div', { class: 'meta', textContent: [x.source, fmtMinutes(x.total_time)].filter(Boolean).join(' · ') })));
  b.addEventListener('click', () => openRecipe({ url: x.url, title: x.title, image: x.image }));
  return b;
}

function renderResults() {
  const shown = results.filter((x) => !sourceFilter || x.source === sourceFilter);
  $('results-grid').replaceChildren(...shown.map(resultCard));
  const sources = [...new Set(results.map((x) => x.source))];
  $('results-chips').replaceChildren(...(sources.length > 1 ? [null, ...sources] : []).map((s) =>
    el('button', {
      type: 'button', class: 'chip' + (s === sourceFilter ? ' on' : ''), textContent: s || 'Toutes',
      onclick: () => { sourceFilter = s; renderResults(); },
    })));
}

export async function search(query) {
  const q = query.trim();
  if (!q) return;
  keyboard.close();
  $('home-q').value = '';
  syncClear($('home-q'));
  const link = recipeLink(q);
  if (link) return openRecipe({ url: link, title: '' });
  $('results-title').textContent = `« ${q} »`;
  $('results-grid').replaceChildren();
  $('results-chips').replaceChildren();
  $('results-status').textContent = 'Recherche sur Marmiton et 750g…';
  results = []; sourceFilter = null;
  nav.go('results');
  try {
    const r = await api('/api/recipes/search?q=' + encodeURIComponent(q));
    results = r.results;
    renderResults();
    const down = Object.keys(r.errors || {});
    const n = results.length;
    $('results-status').textContent =
      (n ? `${n} recette${n > 1 ? 's' : ''} trouvée${n > 1 ? 's' : ''}` : 'Aucune recette trouvée') +
      (down.length ? ' · ' + down.join(', ') + ' indisponible' + (down.length > 1 ? 's' : '') : '');
  } catch (err) {
    $('results-status').textContent = 'Recherche impossible : ' + err.message;
  }
}

// ---------------------------------------------------------------- recipe sheet
function stepRow(text, n) {
  const d = findDuration(text);
  const row = el('div', { class: 'step' }, el('span', { class: 'n', textContent: String(n) }), el('span', { textContent: text }));
  if (d) {
    row.lastChild.append(' ', el('button', {
      type: 'button', class: 'chip timer', textContent: '⏱ ' + durationLabel(d.seconds),
      onclick: () => { timers.add(current?.title || 'Minuteur', d.seconds, 'recipe'); toast(`Minuteur lancé : ${durationLabel(d.seconds)}`); },
    }));
  }
  return row;
}

function renderIngredients() {
  const factor = servings && baseServings ? servings / baseServings : 1;
  const col = $('rec-ings');
  if (!col) return;
  col.replaceChildren(el('div', { class: 'ings-head' },
      el('span', { class: 'k', textContent: 'Ingrédients' }),
      el('button', { type: 'button', class: 'chip', id: 'rec-shop', textContent: '🛒 Aux courses', 'aria-label': 'Ajouter les ingrédients non cochés à la liste de courses', onclick: shopIngredients })),
    ...current.ingredient_groups.flatMap((g, gi) => [
      g.title ? el('div', { class: 'group', textContent: g.title }) : null,
      ...g.items.map((line, i) => {
        const key = gi + ':' + i;
        const b = el('button', { type: 'button', class: 'ing' + (ticked.has(key) ? ' on' : '') },
          el('span', { class: 'cb' }), el('span', { textContent: scaleLine(line, factor) }));
        b.addEventListener('click', () => { ticked.has(key) ? ticked.delete(key) : ticked.add(key); b.classList.toggle('on'); });
        return b;
      }),
    ]).filter(Boolean));
  $('rec-serv-label').textContent = `${servings} personne${servings > 1 ? 's' : ''}`;
}

// Unticked ingredients (ticked = already at home), at the chosen servings.
async function shopIngredients() {
  const factor = servings && baseServings ? servings / baseServings : 1;
  const lines = current.ingredient_groups.flatMap((g, gi) => g.items
    .filter((_, i) => !ticked.has(gi + ':' + i)).map((line) => scaleLine(line, factor)));
  if (!lines.length) return toast('Tout est coché : rien à acheter');
  try {
    const n = await addToShopping(lines, current.title);
    toast(n ? `${n} ingrédient${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} aux courses` : 'Déjà dans la liste de courses');
  } catch {
    toast('Liste de courses indisponible');
  }
}

export function showRecipe(r, favId = null) {
  current = r;
  currentFavId = favId ?? favourites.find((f) => f.url === r.url)?.id ?? null;
  ticked = new Set();
  baseServings = servingsOf(r.yields);
  servings = baseServings;
  $('rec-plate').replaceWith(Object.assign(plate(r.image, r.title, 'plate big-plate'), { id: 'rec-plate' }));
  $('rec-title').textContent = r.title;
  $('rec-meta').textContent = [r.source,
    r.prep_time && 'Prépa ' + fmtMinutes(r.prep_time),
    r.cook_time && 'Cuisson ' + fmtMinutes(r.cook_time),
    !r.prep_time && !r.cook_time && fmtMinutes(r.total_time)].filter(Boolean).join(' · ');
  $('rec-servings').hidden = !(r.mode === 'recipe' && baseServings);
  $('rec-cook').hidden = r.mode !== 'recipe';
  setSaved(!!currentFavId);
  const card = $('rec-card');
  if (r.mode === 'recipe') {
    card.className = 'card rec-card';
    let n = 0;
    card.replaceChildren(
      el('div', { class: 'scroll', id: 'rec-ings' }),
      el('div', { class: 'scroll' },
        ...r.sections.flatMap((s) => [
          el('span', { class: 'k', textContent: s.title || 'Préparation' }),
          ...s.steps.map((t) => stepRow(t, ++n)),
        ])));
    renderIngredients();
  } else {
    card.className = 'card rec-card reader scroll';
    card.replaceChildren(el('div', { class: 'reader-text' },
      el('span', { class: 'banner', textContent: 'Page sans fiche recette · lecture simple, sans pub' }),
      ...r.blocks.map((b) => (b.type === 'heading'
        ? el('h2', { textContent: b.text })
        : el('p', { textContent: (b.type === 'li' ? '• ' : '') + b.text })))));
  }
  card.scrollTop = 0;
  setLast({ recipe: r, favId: currentFavId, step: getLast()?.recipe?.url === r.url ? getLast().step : null });
}

async function openRecipe({ url, title, image, favId }) {
  current = null;
  $('rec-title').textContent = title || '';
  $('rec-meta').textContent = '';
  $('rec-plate').replaceWith(Object.assign(plate(image, title, 'plate big-plate'), { id: 'rec-plate' }));
  $('rec-servings').hidden = true;
  $('rec-card').className = 'card rec-card reader';
  $('rec-card').replaceChildren(el('div', { class: 'status', textContent: 'Chargement de la recette…' }));
  nav.go('recipe');
  try {
    if (favId) {                       // saved recipe: read from the database, works offline
      const f = await api('/api/favourites/' + favId);
      if (f.recipe) return showRecipe(f.recipe, favId);
    }
    showRecipe(await api('/api/recipes/extract?url=' + encodeURIComponent(url)), favId);
  } catch (err) {
    $('rec-card').replaceChildren(el('div', { class: 'status', textContent: 'Impossible de lire cette recette : ' + err.message }));
  }
}

function setSaved(on) {
  $('rec-save').textContent = on ? '♥ Gardée' : '♡ Garder';
  $('rec-save').classList.toggle('on', on);
}

async function save() {
  if (!current || currentFavId) return;
  const r = current;
  try {
    const res = await api('/api/favourites', {
      method: 'POST',
      body: JSON.stringify({ title: r.title, url: r.url, thumbnail: r.image, source: r.source, recipe: r }),
    });
    currentFavId = res.id ?? true;
    setSaved(true);
    toast(res.duplicate ? 'Déjà dans ton carnet' : 'Gardée dans ton carnet');
    setLast({ favId: res.id ?? null });
    loadFavourites();
  } catch (err) {
    toast('Sauvegarde impossible : ' + err.message);
  }
}

// ---------------------------------------------------------------- carnet
function renderFavourites() {
  const q = norm($('fav-filter').value);
  const group = (f) => f.tag || f.source || 'Autres';
  const list = favourites.filter((f) => (!tagFilter || group(f) === tagFilter)
    && (!q || [f.title, f.tag, f.source].some((v) => norm(v).includes(q))));
  const n = favourites.length;
  $('fav-count').textContent = `${n} recette${n > 1 ? 's' : ''}`;
  const counts = {};
  favourites.forEach((f) => { counts[group(f)] = (counts[group(f)] || 0) + 1; });
  $('fav-tags').replaceChildren(...[null, ...Object.keys(counts).sort()].map((t) => el('button', {
    type: 'button', class: 'chip' + (t === tagFilter ? ' on' : ''), title: t || 'Toutes',
    onclick: () => { tagFilter = t; renderFavourites(); },
  }, el('span', { class: 'nm', textContent: t || 'Toutes' }), t ? el('span', { class: 'n', textContent: ` · ${counts[t]}` }) : null)));
  if (!n) {
    $('fav-grid').replaceChildren(el('div', { class: 'empty' },
      'Aucune recette pour l’instant.', el('br'), 'Cherche une recette depuis l’accueil, puis touche ♡ Garder.'));
    return;
  }
  if (!list.length) {
    $('fav-grid').replaceChildren(el('div', { class: 'empty', textContent: 'Aucune recette ne correspond.' }));
    return;
  }
  $('fav-grid').replaceChildren(...list.map((f) => {
    const b = el('button', { type: 'button', class: 'card fcard' },
      plate(f.thumbnail, f.title),
      el('div', { class: 't', textContent: f.title }),
      el('div', { class: 'meta', textContent: f.tag || f.source || '' }));
    b.addEventListener('click', () => openRecipe({ url: f.url, title: f.title, image: f.thumbnail, favId: f.id }));
    return b;
  }));
}

export async function loadFavourites() {
  try {
    favourites = await api('/api/favourites');
  } catch {
    favourites = [];
  }
  renderFavourites();
  renderResume();
}

function openCarnet() {
  nav.go('carnet');
}

export function initRecipes() {
  $('home-search').addEventListener('submit', (e) => { e.preventDefault(); search($('home-q').value); });
  $('home-q').addEventListener('keyboard-go', () => search($('home-q').value));
  $('fav-filter').addEventListener('input', renderFavourites);
  $('rec-save').addEventListener('click', save);
  $('rec-cook').addEventListener('click', () => current && startCooking(current, 0));
  for (const b of document.querySelectorAll('[data-serv]')) {
    b.addEventListener('click', () => {
      servings = Math.min(50, Math.max(1, servings + Number(b.dataset.serv)));
      renderIngredients();
    });
  }
  nav.onChange((s) => {
    if (s === 'carnet') loadFavourites();
    if (s === 'home') renderResume();
  });
  loadFavourites();
}
