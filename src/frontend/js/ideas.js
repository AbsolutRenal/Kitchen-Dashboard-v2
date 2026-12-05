// Recipe ideas from Claude (/api/ideas): what is in the fridge, a few wishes,
// the season and the saved recipes. Tapping an idea runs the normal recipe
// search, so it ends in a real recipe with cooking mode and timers.
// Without an Anthropic key on the Pi (or with 📱), the same request becomes a QR
// code holding it as text, to paste in Claude on the phone (own subscription).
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
let onDashboard = true;   // false: no API key, ideas go through the phone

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

async function askOnPhone() {
  const r = await fetch('/api/ideas/link', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fridge: $('ideas-q').value, wishes: [...wishes] }),
  });
  if (!r.ok) return message('Impossible de préparer la demande, réessaie.');
  const j = await r.json();
  const qr = el('div', { class: 'qr' });
  qr.innerHTML = j.qr_svg;   // SVG made by our own backend
  $('ideas-list').replaceChildren(el('div', { class: 'card phone-ask' }, qr,
    el('div', { class: 'phone-txt' },
      el('span', { class: 't serif', textContent: 'Scanne avec ton téléphone' }),
      el('span', { class: 'pitch', textContent: 'L’appareil photo affiche la demande : copie-la, colle-la dans Claude et envoie. Ton abonnement Claude répond, sans frais en plus.' }),
      el('span', { class: 'prompt', textContent: j.prompt }))));
}

const usd = (n) => n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $';

// What the dashboard's own requests cost (the API does not give the credit left).
export async function refreshUsage() {
  const box = $('ideas-usage');
  if (!onDashboard) { box.hidden = true; return; }
  try {
    const u = await (await fetch('/api/ideas/usage')).json();
    const n = u.month_requests;
    const parts = [el('span', { textContent: `Ce mois-ci : ${n} demande${n > 1 ? 's' : ''} · ` }),
      el('b', { textContent: '~' + usd(u.month_usd) })];
    if (u.left_usd != null) parts.push(el('br'), el('span', { textContent: 'Crédit restant : ' }), el('b', { textContent: '~' + usd(u.left_usd) }));
    box.replaceChildren(...parts);
    box.hidden = false;
  } catch {
    box.hidden = true;
  }
}

async function ask() {
  if (busy) return;
  if (!onDashboard) return askOnPhone().catch(() => message(ERRORS.offline));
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
    refreshUsage();
  }
}

export async function initIdeas() {
  renderWishes();
  try { onDashboard = (await (await fetch('/api/config')).json()).ideas; } catch { onDashboard = true; }
  if (!onDashboard) $('ideas-go').textContent = '📱 Sur mon téléphone';
  // With a key, the 📱 button still offers the phone path (Claude subscription, no API cost).
  $('ideas-phone').hidden = !onDashboard;
  $('ideas-phone').addEventListener('click', () => askOnPhone().catch(() => message(ERRORS.offline)));
  refreshUsage();
  $('ideas-form').addEventListener('submit', (e) => { e.preventDefault(); ask(); });
  $('ideas-q').addEventListener('keyboard-go', ask);
  const intro = () => message(onDashboard ? 'Dis ce qu’il y a dans ton frigo (ou rien), choisis tes envies, et demande des idées. 📱 : la même demande sur ton téléphone.'
    : 'Dis ce qu’il y a dans ton frigo (ou rien), choisis tes envies : un QR code donnera la demande à coller dans Claude sur ton téléphone.');
  // Emptying the field (✕ or backspace) clears the old ideas or QR code.
  $('ideas-q').addEventListener('input', (e) => { if (!e.target.value.trim()) intro(); });
  intro();
}
