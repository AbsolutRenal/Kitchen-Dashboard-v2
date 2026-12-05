// Recipe ideas from Claude (/api/ideas): what is in the fridge, a few wishes,
// the season and the saved recipes. Tapping an idea runs the normal recipe
// search, so it ends in a real recipe with cooking mode and timers.
import { $, el } from './util.js';
import { search } from './recipes.js';

const WISHES = ['Rapide', 'De saison', 'Végétarien', 'Réconfortant', 'Léger', 'Pour recevoir'];
const ERRORS = {
  no_key: 'Les idées ont besoin d’une clé Anthropic : ajoute ANTHROPIC_API_KEY dans le fichier .env du Pi (voir INSTALL.md).',
  bad_key: 'La clé Anthropic du fichier .env est refusée.',
  offline: 'Pas de connexion à Internet pour demander des idées.',
  rate_limited: 'Trop de demandes d’un coup, réessaie dans une minute.',
};
let wishes = new Set(['De saison']);
let busy = false;

function renderWishes() {
  $('ideas-wishes').replaceChildren(...WISHES.map((w) => el('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(wishes.has(w)), textContent: w,
    onclick: () => { wishes.has(w) ? wishes.delete(w) : wishes.add(w); renderWishes(); },
  })));
}

const message = (text) => $('ideas-list').replaceChildren(el('div', { class: 'empty', textContent: text }));

function card(idea) {
  return el('button', { type: 'button', class: 'card idea', onclick: () => search(idea.query) },
    el('span', { class: 't serif', textContent: idea.title }),
    el('span', { class: 'pitch', textContent: idea.pitch }),
    el('span', { class: 'meta' }, `⏱ ${idea.minutes} min`, ...(idea.uses?.length ? [' · ', el('span', { class: 'uses', textContent: idea.uses.join(', ') })] : []),
      el('span', { class: 'go', textContent: 'Trouver la recette →' })));
}

async function ask() {
  if (busy) return;
  busy = true;
  $('ideas-go').disabled = true;
  message('✨ Claude cherche des idées…');
  try {
    const r = await fetch('/api/ideas', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fridge: $('ideas-q').value, wishes: [...wishes] }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) return message(ERRORS[j.error] || 'Pas d’idées cette fois, réessaie.');
    $('ideas-list').replaceChildren(...j.ideas.map(card));
  } catch {
    message(ERRORS.offline);
  } finally {
    busy = false;
    $('ideas-go').disabled = false;
  }
}

export function initIdeas() {
  renderWishes();
  $('ideas-form').addEventListener('submit', (e) => { e.preventDefault(); ask(); });
  $('ideas-q').addEventListener('keyboard-go', ask);
  message('Dis ce qu’il y a dans ton frigo (ou rien), choisis tes envies, et demande des idées.');
}
