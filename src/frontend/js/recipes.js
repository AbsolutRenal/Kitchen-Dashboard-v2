// Recipes: search (Marmiton + 750g on the Pi), recipe shown as clean text,
// favourites tab with live filter (ADR-001, spec 5.2 / 5.4).
import { $, el, thumb, toast, fmtMinutes, api } from './util.js';
import * as nav from './nav.js';
import * as keyboard from './keyboard.js';

let current = null;          // recipe on screen
let favourites = [];
let saveTimer;

// ---------------------------------------------------------------- cards
function card({ title, image, source, time, tag, emoji }, onTap) {
  const meta = [fmtMinutes(time), source].filter(Boolean).join(' · ');
  const b = el('button', { type: 'button', class: 'card' },
    thumb(image, emoji || '🍽️'),
    el('div', { class: 'txt' },
      el('div', { class: 't', textContent: title }),
      el('div', { class: 'meta', textContent: meta }),
      tag ? el('span', { class: 'tag', textContent: tag }) : null));
  b.addEventListener('click', onTap);
  return b;
}

// ---------------------------------------------------------------- search
/** A recipe link typed or pasted in the search field (« https:// » optional),
 *  for sites we do not search, such as Journal des Femmes (its robots.txt
 *  forbids automated searches, its recipe pages are fine). */
export function recipeLink(text) {
  const t = text.trim();
  if (/\s/.test(t)) return null;
  const m = t.match(/^(https?:\/\/)?((?:[\w-]+\.)+[a-z]{2,}|(?:\d{1,3}\.){3}\d{1,3})(:\d+)?(\/\S*)$/i);
  if (!m || m[4].length < 2) return null;
  return (m[1] || 'https://').toLowerCase() + m[2].toLowerCase() + (m[3] || '') + m[4];
}

async function search(query) {
  const q = query.trim();
  if (!q) return;
  keyboard.close();
  const link = recipeLink(q);
  if (link) return openRecipe({ url: link, title: '' });
  $('results-title').textContent = `« ${q} »`;
  $('results-grid').replaceChildren();
  $('results-status').hidden = false;
  $('results-status').textContent = 'Recherche sur Marmiton et 750g…';
  nav.push('page-results');
  try {
    const r = await api('/api/recipes/search?q=' + encodeURIComponent(q));
    $('results-grid').replaceChildren(...r.results.map((x) =>
      card(x, () => openRecipe({ url: x.url, title: x.title }))));
    const down = Object.keys(r.errors || {});
    const n = r.results.length;
    $('results-status').textContent =
      (n ? `${n} recette${n > 1 ? 's' : ''}` : 'Aucune recette trouvée') +
      (down.length ? ' · ' + down.join(', ') + ' indisponible' + (down.length > 1 ? 's' : '') : '');
  } catch (err) {
    $('results-status').textContent = 'Recherche impossible : ' + err.message;
  }
}

// ---------------------------------------------------------------- recipe view
function renderRecipe(r) {
  current = r;
  $('recipe-title').textContent = r.title;
  $('recipe-status').hidden = true;
  let body;
  if (r.mode === 'recipe') {
    const chips = [
      r.total_time && '⏱ ' + fmtMinutes(r.total_time),
      r.prep_time && 'Préparation ' + fmtMinutes(r.prep_time),
      r.cook_time && 'Cuisson ' + fmtMinutes(r.cook_time),
      r.yields && '👥 ' + r.yields,
    ].filter(Boolean);
    body = el('div', { class: 'recipe' },
      el('div', { class: 'left scroll' },
        r.image ? thumb(r.image, '🍽️', 'hero-img') : null,
        el('div', { class: 'chips' }, ...chips.map((t) => el('span', { class: 'chip', textContent: t }))),
        ...r.ingredient_groups.flatMap((g) => [
          el('h3', { textContent: g.title || 'Ingrédients' }),
          el('ul', { class: 'ing' }, ...g.items.map((i) => el('li', { textContent: i }))),
        ]),
        el('div', { class: 'source', textContent: 'Source : ' + r.source })),
      el('div', { class: 'right scroll' },
        ...r.sections.flatMap((s, i) => [
          el('h3', { textContent: s.title || (r.sections.length > 1 ? `Partie ${i + 1}` : 'Préparation') }),
          el('ol', { class: 'steps' }, ...s.steps.map((t) => el('li', {}, el('span', { textContent: t })))),
        ])));
  } else {
    body = el('div', { class: 'reader scroll' },
      el('p', { class: 'banner', textContent: 'Pas de fiche recette sur ce site : texte de la page en mode lecture.' }),
      ...r.blocks.map((b) => (b.type === 'heading'
        ? el('h2', { textContent: b.text })
        : el('p', { textContent: (b.type === 'li' ? '• ' : '') + b.text }))));
  }
  $('recipe-body').replaceChildren(body);
}

async function openRecipe({ url, title, favId }) {
  current = null;
  $('recipe-title').textContent = title || '';
  $('recipe-body').replaceChildren();
  $('recipe-status').hidden = false;
  $('recipe-status').textContent = 'Chargement de la recette…';
  setSaveLabel(favId ? '★ Sauvegardée' : '★ Sauvegarder');
  nav.push('page-recipe');
  try {
    if (favId) {                       // saved recipe: read from the database, works offline
      const f = await api('/api/favourites/' + favId);
      if (f.recipe) { renderRecipe(f.recipe); return; }
    }
    renderRecipe(await api('/api/recipes/extract?url=' + encodeURIComponent(url)));
  } catch (err) {
    $('recipe-status').textContent = 'Impossible de lire cette recette : ' + err.message;
  }
}

function setSaveLabel(text) {
  clearTimeout(saveTimer);
  $('recipe-save').textContent = text;
}

async function save() {
  if (!current) return;
  const r = current;
  try {
    const res = await api('/api/favourites', {
      method: 'POST',
      body: JSON.stringify({ title: r.title, url: r.url, thumbnail: r.image, source: r.source, recipe: r }),
    });
    setSaveLabel(res.duplicate ? '★ Déjà sauvegardée' : '★ Sauvegardé !');
  } catch (err) {
    setSaveLabel('★ Sauvegarder');
    toast('Sauvegarde impossible : ' + err.message);
    return;
  }
  saveTimer = setTimeout(() => setSaveLabel('★ Sauvegardée'), 2000);
}

// ---------------------------------------------------------------- favourites tab
const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function renderFavourites() {
  const q = norm($('fav-filter').value);
  const list = favourites.filter((f) => !q || [f.title, f.tag, f.source].some((v) => norm(v).includes(q)));
  const n = favourites.length;
  $('fav-count').textContent = `${n} sauvegardée${n > 1 ? 's' : ''}`;
  if (!n) {
    $('fav-grid').replaceChildren(el('div', { class: 'empty' },
      'Aucune recette pour l’instant.', el('br'),
      'Cherche une recette depuis l’Accueil, puis touche ★ Sauvegarder.'));
    return;
  }
  if (!list.length) {
    $('fav-grid').replaceChildren(el('div', { class: 'empty', textContent: 'Aucune recette ne correspond au filtre.' }));
    return;
  }
  $('fav-grid').replaceChildren(...list.map((f) => card(
    { title: f.title, image: f.thumbnail, source: f.source, time: f.total_time, tag: f.tag, emoji: f.emoji },
    () => openRecipe({ url: f.url, title: f.title, favId: f.id }))));
}

export async function loadFavourites() {
  try {
    favourites = await api('/api/favourites');
  } catch {
    favourites = [];
    toast('Favoris indisponibles : le serveur ne répond pas');
  }
  renderFavourites();
}

export function initRecipes() {
  const form = $('home-search');
  form.addEventListener('submit', (e) => { e.preventDefault(); search($('home-q').value); });
  $('home-q').addEventListener('keyboard-go', () => search($('home-q').value));
  $('fav-filter').addEventListener('input', renderFavourites);
  $('recipe-save').addEventListener('click', save);
  nav.onChange(({ tab, stack }) => {
    if (tab === 'recipes' && !stack.length) loadFavourites();
  });
}
