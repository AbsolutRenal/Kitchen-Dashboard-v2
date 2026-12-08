// Long press (half a second) on a track, album, playlist or artist of the
// Music list: the row lifts, the rest dims, a small menu opens beside it.
// A short tap keeps its usual effect; the click after a long press is eaten.
import { $, el, thumb, toast } from './util.js';
import * as player from './player.js';

const HOLD_MS = 500;
const SLOP = 10;              // px of movement that cancels the press
const EMOJI = { playlist: '♫', album: '◉', artist: '🎤', track: '♪' };
let press = null;             // { timer, x, y, row }
let api = null;               // { itemOf(row), openDetail(item), onLiked() }

function close() {
  $('ctx-menu').hidden = true;
  $('ctx-dim').hidden = true;
  document.querySelectorAll('.ctx-lift').forEach((n) => n.remove());
}

async function tracksOf(item) {
  if (item.kind === 'track') return [item];
  return (await player.detail(item))?.tracks || [];
}

function added(n, next) {
  if (!n) return toast('Rien à ajouter');
  toast(next ? `⤵ ${n > 1 ? n + ' titres joueront' : 'Joue'} juste après` : `☰ ${n} titre${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} à la file`);
}

async function actions(item) {
  const run = (fn) => async () => { close(); try { await fn(); } catch (e) { toast('Spotify : ' + e.message); } };
  const it = (icon, text, fn, cls = '') => el('button', { type: 'button', role: 'menuitem', class: 'ctx-it ' + cls, onclick: run(fn) },
    el('i', { textContent: icon }), el('span', { textContent: text }));
  const like = async (label, on) => it('♥', label, async () => {
    await player.setSaved(item.uri, on);
    toast(on ? '♥ Ajouté' : 'Retiré');
    api.onLiked?.(item);
  }, 'terra');
  const saved = item.kind === 'track' || item.kind === 'album' ? await player.isSaved(item.uri).catch(() => false) : false;
  const queue = (next) => async () => added(player.enqueue(await tracksOf(item), { next }), next);
  const play = (shuffle) => async () => {
    if (item.kind === 'artist' || item.kind === 'mix') {   // no Spotify context: play the songs
      const tracks = await tracksOf(item);
      return player.play({ uris: tracks.map((t) => t.uri), total: tracks.length }, { shuffle });
    }
    const d = await player.detail(item);
    return player.play({ contextUri: item.uri, total: d?.tracks?.length || 0 }, { shuffle });
  };
  if (item.kind === 'track') {
    return [
      await like(saved ? 'Retirer des titres likés' : 'Ajouter aux titres likés', !saved),
      it('⤵', 'Lire ensuite', queue(true)),
      it('☰', 'Ajouter à la file', queue(false)),
      item.goArtist ? it('🎤', 'Voir l’artiste', () => api.openDetail(item.goArtist)) : null,
      item.goAlbum ? it('◉', 'Voir l’album', () => api.openDetail(item.goAlbum)) : null,
    ];
  }
  const what = { album: 'l’album', playlist: 'la playlist', artist: 'ses titres', mix: 'la sélection' }[item.kind];
  const locked = item.kind === 'playlist' && (await player.detail(item).catch(() => null))?.locked;   // songs not given: nothing to queue
  return [
    it('▶', item.kind === 'artist' ? 'Lire ses titres' : `Lire ${what}`, play(false)),
    it('⤮', 'Lire en aléatoire', play(true)),
    locked ? null : it('☰', `Ajouter ${what} à la file`, queue(false)),
    item.kind === 'album' ? await like(saved ? 'Retirer de mes albums' : 'Ajouter à mes albums', !saved) : null,
    item.goArtist ? it('🎤', 'Voir l’artiste', () => api.openDetail(item.goArtist)) : null,
  ];
}

async function openFor(row) {
  const item = api.itemOf(row);
  if (!item) return;
  navigator.vibrate?.(15);
  const box = row.getBoundingClientRect();
  const lift = row.cloneNode(true);
  lift.classList.add('ctx-lift');
  Object.assign(lift.style, { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px', height: box.height + 'px' });
  document.body.append(lift);
  $('ctx-dim').hidden = false;
  const menu = $('ctx-menu');
  const kindLabel = { album: 'Album', playlist: 'Playlist', artist: 'Artiste', mix: 'Pour toi', track: '' }[item.kind];
  menu.replaceChildren(el('div', { class: 'ctx-hd' }, thumb(item.image, EMOJI[item.kind] || '♪'),
    el('div', { class: 'tx' }, el('b', { textContent: item.name }),
      el('span', { textContent: [kindLabel, item.kind === 'artist' ? '' : item.sub].filter(Boolean).join(' · ') }))));
  menu.hidden = false;
  menu.append(...(await actions(item)).filter(Boolean));
  // Beside the row when there is room, else over the other column; always on screen.
  const w = menu.offsetWidth, h = menu.offsetHeight;
  let left = box.right + 6 + w <= innerWidth - 6 ? box.right + 6 : box.left - w - 6;
  if (left < 6) left = Math.min(innerWidth - w - 6, box.left + 30);
  const top = Math.max(8, Math.min(innerHeight - h - 8, box.top + box.height / 2 - h / 2));
  Object.assign(menu.style, { left: left + 'px', top: top + 'px' });
}

export function initLongPress(hooks) {
  api = hooks;
  const cancel = () => { if (press) clearTimeout(press.timer); press = null; };
  document.addEventListener('pointerdown', (e) => {
    const row = e.target.closest?.('#music-list .row');
    if (!row || (e.pointerType === 'mouse' && e.button !== 0)) return;
    cancel();
    press = { x: e.clientX, y: e.clientY, row, timer: setTimeout(() => {
      press.fired = true;
      const r = press.row;
      // the click that ends this press must not play or open the row
      const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 1500);
      openFor(r);
    }, HOLD_MS) };
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (press && !press.fired && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) cancel();
  }, true);
  document.addEventListener('pointerup', () => { if (press && !press.fired) cancel(); else press = null; }, true);
  document.addEventListener('pointercancel', cancel, true);
  document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('#music-list')) e.preventDefault(); });
  $('ctx-dim').addEventListener('click', close);
}

export const closeMenu = close;
