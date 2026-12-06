// Queue sheet (☰ on the Music screen): what plays now, « À suivre · ajoutés
// par toi » (the dashboard's own list: drag ≡ to reorder, ✕ to remove), then
// what Spotify plays after. Tapping any song jumps to it. ♥ marks liked songs.
// See player.js for why the list is ours.
import { $, el, thumb, fmtTime } from './util.js';
import * as player from './player.js';

let open = false;
let shown = null;           // track on screen in « En cours »

function countBadge() {
  const n = player.getUpNext().length;
  $('queue-count').textContent = String(n);
  $('queue-count').hidden = n === 0;
  $('queue-btn').setAttribute('aria-label', n ? `File d’attente, ${n} titre${n > 1 ? 's' : ''}` : 'File d’attente');
}

const sec = (text, action) => el('div', { class: 'qs-sec' }, el('span', { textContent: text }), action || null);

async function render() {
  if (!open) return;
  const s = player.getState();
  const mine = player.getUpNext();
  const fed = player.fedUri();
  const body = $('queue-body');
  const nodes = [];
  nodes.push(sec('En cours'));
  nodes.push(s.known
    ? el('div', { class: 'q-row now' }, el('span', { class: 'h', textContent: '♫' }), thumb(s.art, '♪'),
      el('div', { class: 'tx' }, el('b', { textContent: s.title }), el('span', { textContent: s.artist })),
      el('span', { class: 'tm', textContent: `${fmtTime(s.position)} / ${fmtTime(s.duration)}` }))
    : el('div', { class: 'q-empty', textContent: 'Rien en cours.' }));
  const clear = mine.length > (fed ? 1 : 0)
    ? el('button', { type: 'button', id: 'queue-clear', textContent: 'Tout retirer', onclick: () => player.clearQueue() }) : null;
  nodes.push(sec('À suivre · ajoutés par toi', clear));
  if (!mine.length) {
    nodes.push(el('div', { class: 'q-empty', textContent: 'Appuie longuement sur un titre ou un album pour l’ajouter ici.' }));
  }
  mine.forEach((t, i) => {
    const locked = fed && i === 0 && t.uri === fed;
    const r = el('div', { class: 'q-row mine' + (locked ? ' locked' : ''), 'data-i': String(i), 'data-uri': t.uri, role: 'button',
      onclick: (e) => { if (!e.target.closest('.h, .del')) jump(() => player.jumpQueued(player.getUpNext().findIndex((x) => x.uri === t.uri))); } },
      locked ? el('span', { class: 'h', textContent: '♪' }) : el('button', { type: 'button', class: 'h', 'aria-label': 'Déplacer', 'data-noscroll': '', textContent: '≡' }),
      thumb(t.image, '♪'),
      el('div', { class: 'tx' }, el('b', { textContent: t.name }), el('span', { textContent: t.sub })),
      liked(),
      locked ? el('span', { class: 'lock', textContent: 'juste après' })
        : el('button', { type: 'button', class: 'del', 'aria-label': 'Retirer', textContent: '✕', onclick: () => player.removeQueued(i) }));
    if (!locked) r.querySelector('.h').addEventListener('pointerdown', (e) => startDrag(e, r, i));
    nodes.push(r);
  });
  body.replaceChildren(...nodes);
  const after = await player.upcoming();
  if (!open || body.lastChild !== nodes.at(-1)) return;   // re-rendered meanwhile
  if (after.length) {
    body.append(sec('Puis, sur Spotify'),
      ...after.slice(0, 8).map((t) => el('div', { class: 'q-row ro', 'data-uri': t.uri, role: 'button',
        onclick: () => jump(() => player.jumpUpcoming(t.uri, after.map((x) => x.uri))) },
        el('span', { class: 'h' }), thumb(t.image, '♪'),
        el('div', { class: 'tx' }, el('b', { textContent: t.name }), el('span', { textContent: t.sub || '' })), liked())));
  }
  markLiked();
}

const liked = () => el('span', { class: 'liked', textContent: '♥', hidden: true });
async function markLiked() {
  const rows = [...$('queue-body').querySelectorAll('.q-row[data-uri]')];
  let saved;
  try { saved = await player.savedMany(rows.map((r) => r.dataset.uri)); } catch { return; }
  rows.forEach((r, i) => { const h = r.querySelector('.liked'); if (h) h.hidden = !saved[i]; });
}

let jumping = false;
async function jump(fn) {
  if (jumping) return;
  jumping = true;
  try { await fn(); } finally { jumping = false; setTimeout(render, 500); }
}

// ≡ handle: the row follows the finger, a dashed place shows where it lands.
function startDrag(e, rowEl, from) {
  e.preventDefault();
  e.stopPropagation();
  const box = rowEl.getBoundingClientRect();
  const dy = e.clientY - box.top;
  const ghost = el('div', { class: 'q-ghost' });
  ghost.style.height = box.height + 'px';
  rowEl.after(ghost);
  Object.assign(rowEl.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px' });
  rowEl.classList.add('dragging');
  document.body.append(rowEl);
  const list = () => [...$('queue-body').querySelectorAll('.q-row.mine:not(.locked), .q-ghost')];
  const move = (m) => {
    rowEl.style.top = (m.clientY - dy) + 'px';
    for (const other of list()) {
      if (other === ghost) continue;
      const r = other.getBoundingClientRect();
      const mid = r.top + r.height / 2;
      const ghostAbove = ghost.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING;
      if (ghostAbove && m.clientY > mid) { other.after(ghost); break; }
      if (!ghostAbove && m.clientY < mid) { other.before(ghost); break; }
    }
  };
  const up = () => {
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', up, true);
    document.removeEventListener('pointercancel', up, true);
    const mineRows = [...$('queue-body').querySelectorAll('.q-row.mine, .q-ghost')];
    const to = mineRows.indexOf(ghost);
    rowEl.remove();
    ghost.remove();
    if (to >= 0 && to !== from) player.moveQueued(from, to); else render();
  };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', up, true);
  document.addEventListener('pointercancel', up, true);
}

export function openQueue() {
  open = true;
  shown = player.getState().trackUri;
  $('queue-sheet').hidden = false;
  $('queue-dim').hidden = false;
  render();
}
export function closeQueue() {
  open = false;
  $('queue-sheet').hidden = true;
  $('queue-dim').hidden = true;
}

export function initQueue() {
  $('queue-btn').addEventListener('click', openQueue);
  $('queue-close').addEventListener('click', closeQueue);
  $('queue-dim').addEventListener('click', closeQueue);
  player.onQueue(() => { countBadge(); render(); });
  player.subscribe((s) => {
    $('queue-btn').hidden = $('dev-btn').hidden;
    if (open && s.trackUri !== shown) { shown = s.trackUri; render(); }
  });
  countBadge();
}
