// Shopping list: ingredients added from a recipe sheet or typed, kept on the
// Pi, ticked while shopping, and sent to the phone as a QR code (plain text:
// the camera shows it, no network or app needed).
import { $, el, toast } from './util.js';
import * as nav from './nav.js';
import * as hub from './hub.js';

let items = [];

async function api(path = '', opts = {}) {
  const r = await fetch('/api/shopping' + path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

/** Adds lines to the list; returns how many were new. */
export async function addToShopping(lines, recipe = null) {
  const r = await api('', { method: 'POST', body: JSON.stringify({ items: lines, recipe }) });
  items = r.items;
  render();
  return r.added;
}

const toBuy = () => items.filter((i) => !i.done);

function renderCount() {
  const n = toBuy().length;
  $('home-shop-link').textContent = n ? `🛒 Courses · ${n}` : '🛒 Courses';
  $('shop-count').textContent = n ? `${n} article${n > 1 ? 's' : ''}` : 'Liste vide';
}

function row(it) {
  return el('div', { class: 'shop-row' + (it.done ? ' on' : '') },
    el('button', {
      type: 'button', class: 'ing' + (it.done ? ' on' : ''), 'aria-pressed': String(it.done),
      onclick: async () => { items = await api('/' + it.id, { method: 'PATCH', body: JSON.stringify({ done: !it.done }) }); render(); },
    }, el('span', { class: 'cb' }), el('span', { textContent: it.text })),
    el('button', {
      type: 'button', class: 'ctl small', 'aria-label': 'Retirer ' + it.text, textContent: '✕',
      onclick: async () => { items = await api('/' + it.id, { method: 'DELETE' }); render(); },
    }));
}

function render() {
  renderCount();
  if (nav.current() !== 'shopping') return;
  const list = $('shop-list');
  if (!items.length) {
    list.replaceChildren(el('div', { class: 'empty', textContent: 'Rien à acheter. Ajoute les ingrédients d’une recette avec « 🛒 Ajouter aux courses », ou écris un article ci-dessus.' }));
  } else {
    const groups = new Map();
    for (const it of toBuy()) groups.set(it.recipe || 'Divers', [...(groups.get(it.recipe || 'Divers') || []), it]);
    const done = items.filter((i) => i.done);
    list.replaceChildren(...[...groups].flatMap(([name, its]) => [el('span', { class: 'k', textContent: name }), ...its.map(row)]),
      ...(done.length ? [el('span', { class: 'k', textContent: `Dans le panier · ${done.length}` }), ...done.map(row)] : []));
  }
  $('shop-clear').hidden = !items.some((i) => i.done);
  // The QR code follows the list (the browser refetches on a new URL).
  const qr = $('shop-qr');
  qr.hidden = !toBuy().length;
  $('shop-qr-empty').hidden = !!toBuy().length;
  if (toBuy().length) qr.src = '/api/shopping/qr.svg?v=' + encodeURIComponent(toBuy().map((i) => i.id).join('-'));
}

async function addTyped() {
  const f = $('shop-q');
  const text = f.value.trim();
  if (!text) return;
  f.value = '';
  f.dispatchEvent(new Event('input', { bubbles: true }));
  await addToShopping([text]);
}

export async function loadShopping() {
  try { items = await api(); } catch { items = []; }
  render();
}

export function initShopping() {
  $('shop-add').addEventListener('submit', (e) => { e.preventDefault(); addTyped(); });
  $('shop-q').addEventListener('keyboard-go', addTyped);
  $('shop-clear').addEventListener('click', async () => { items = await api('?done=1', { method: 'DELETE' }); render(); toast('Articles cochés retirés'); });
  nav.onChange((s) => { if (s === 'shopping') render(); });
  // Items dictated to the Kitchen Remote (or undone there) land in the same list:
  // follow the hub's count, and say what was added.
  hub.on('shopping_added', (m) => { toast(`🎙 Ajouté : ${(m.items || []).join(', ')}`); loadShopping(); });
  hub.on('state', (st) => { if (st.shopping && st.shopping.count !== toBuy().length) loadShopping(); });
  loadShopping();
}
