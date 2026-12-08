// Music screen (spec 5.5) and the shared play controls (music screen, home
// player block, compact strip on the other screens).
//
// The list below the player shows one kind of thing at a time, picked with
// the chips: Playlists, Pour toi, Artistes, Albums, Titres. « Pour toi » holds
// selections made from the listening history (Spotify does not give its Daily
// Mix / Discover Weekly to apps). Empty search field: the
// user's own (« Mes … »). Text in the field: a Spotify search of that kind.
// Tapping a playlist, album or artist opens its track list, it does not play.
// Only a tapped track plays, inside the playlist / album it was tapped in.
// « ▶ Lecture » and « ⤮ Aléatoire » start the whole list in order or shuffled.
import { $, el, thumb, toast, fmtTime } from './util.js';
import * as player from './player.js';
import * as nav from './nav.js';
import { initLongPress, closeMenu } from './ctxmenu.js';
import { closeQueue } from './queue.js';

const PLAY = 'M8 5v14l11-7z';
const PAUSE = 'M6 5h4v14H6zm8 0h4v14h-4z';
const EMOJI = { playlist: '♫', album: '◉', artist: '🎤', track: '♪', mix: '✦' };
const MINE = { playlist: 'Mes playlists', album: 'Mes albums', artist: 'Mes artistes', track: 'Mes titres likés', mix: 'Pour toi' };
const NAMES = { playlist: 'Playlists', album: 'Albums', artist: 'Artistes', track: 'Titres', mix: 'Titres' };
const SCOPE = { album: 'user-library-read', track: 'user-library-read', artist: 'user-follow-read', mix: 'user-top-read' };
const searchKind = (k) => (k === 'mix' ? 'track' : k);   // « Pour toi » + text: search songs
const CACHE_MS = 5 * 60_000;

let kind = 'playlist';
let query = '';
const views = [];          // detail pages open, the last one on screen
const cache = new Map();   // key → { at, data }
let searchTimer;
let renders = 0;           // drops answers of a list that is no longer on screen

async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.data;
  const data = await fn();
  cache.set(key, { at: Date.now(), data });
  return data;
}

// ------------------------------------------------------------------ devices
const DEVICE_ICON = { Computer: '💻', Smartphone: '📱', Tablet: '📱', Speaker: '🔈', TV: '📺', CastAudio: '📡', CastVideo: '📺', Automobile: '🚗', GameConsole: '🎮' };
const deviceIcon = (d) => (d.self ? '🍳' : DEVICE_ICON[d.type] || '🔊');
const deviceName = (d) => (d.self ? 'Ce tableau de bord' : d.name);

function renderDevice(s) {
  const on = player.status === 'connected' || player.status === 'demo';
  $('dev-btn').hidden = !on;
  if (!on) return;
  const d = s.device;
  $('dev-ico').textContent = d ? deviceIcon(d) : '🔊';
  $('dev-name').textContent = d ? deviceName(d) : 'Choisir un appareil';
}

function closeDevices() {
  $('dev-pop').hidden = true;
  $('dev-btn').setAttribute('aria-expanded', 'false');
}

async function openDevices() {
  const pop = $('dev-pop');
  if (!pop.hidden) return closeDevices();
  pop.replaceChildren(el('span', { class: 'k', textContent: 'Écouter sur' }), el('div', { class: 'dev-empty', textContent: 'Recherche des appareils…' }));
  pop.hidden = false;
  $('dev-btn').setAttribute('aria-expanded', 'true');
  let list;
  try { list = await player.devices(); } catch (e) { closeDevices(); return playerError(e); }
  const current = player.getState().device;
  // This dashboard first, then the others; the one playing is marked.
  list.sort((a, b) => (b.self - a.self) || a.name.localeCompare(b.name));
  const rows = list.map((d) => {
    const here = current?.id === d.id || (!current && d.active);
    return el('button', { type: 'button', role: 'menuitem', class: 'dev-row' + (here ? ' on' : ''), 'data-id': d.id,
      onclick: () => {
        closeDevices();
        if (here) return;
        player.transfer(d);
        toast(`🔊 Le son passe sur ${d.self ? 'le tableau de bord' : d.name}`);
      } },
    el('span', { class: 'ico', textContent: deviceIcon(d) }),
    el('span', { class: 'txt' }, el('span', { class: 't', textContent: deviceName(d) }),
      el('span', { class: 'meta', textContent: here ? 'En écoute ici' : d.self ? d.name : ({ Computer: 'Ordinateur', Smartphone: 'Téléphone', Speaker: 'Enceinte', TV: 'Télévision' }[d.type] || d.type) })),
    here ? el('span', { class: 'tick', textContent: '✓' }) : null);
  });
  pop.replaceChildren(el('span', { class: 'k', textContent: 'Écouter sur' }),
    ...(rows.length ? rows : [el('div', { class: 'dev-empty', textContent: 'Aucun appareil trouvé : ouvre Spotify sur un appareil (Mac, téléphone…) pour le voir ici.' })]));
}

function renderState(s) {
  renderDevice(s);
  for (const p of document.querySelectorAll('.play-path')) p.setAttribute('d', s.isPlaying ? PAUSE : PLAY);
  const pct = s.duration ? (100 * s.position) / s.duration : 0;
  const art = s.art ? `url("${s.art}")` : '';
  for (const id of ['now-art', 'pb-art', 'strip-art']) $(id).style.backgroundImage = art;
  $('now-progress').style.width = pct + '%';
  $('now-cur').textContent = fmtTime(s.position);
  $('now-tot').textContent = fmtTime(s.duration);
  $('now-title').textContent = s.known ? s.title : 'Rien en cours';
  $('now-artist').textContent = s.known ? s.artist : 'Choisis une playlist ou un album ci-dessous';
  $('pb-title').textContent = s.known ? s.title : 'Musique';
  $('pb-artist').textContent = s.known ? s.artist : (player.status === 'connected' || player.status === 'demo' ? 'Choisir une playlist' : 'Spotify');
  $('strip-title').textContent = s.title;
  $('strip-artist').textContent = s.artist;
  $('strip').hidden = !(s.known && nav.hasStrip());
  document.body.classList.toggle('strip-on', !$('strip').hidden);
  if ((s.known ? s.trackUri : null) !== likeUri) refreshLike(s);
  $('now-shuffle').classList.toggle('on', !!s.shuffle);
  $('now-shuffle').setAttribute('aria-pressed', String(!!s.shuffle));
  for (const row of document.querySelectorAll('#music-list .row')) {
    const uri = row.dataset.uri;
    row.classList.toggle('current', !!uri && (uri === s.contextUri || uri === s.trackUri));
  }
}

// ------------------------------------------------------------------ rows
function row(item, onTap, { num } = {}) {
  const lead = num != null
    ? el('div', { class: 'num', textContent: String(num) })
    : thumb(item.image, EMOJI[item.kind] || '♪');
  const r = el('button', { type: 'button', class: 'row' },
    lead,
    el('div', { class: 'txt' }, el('div', { class: 't', textContent: item.name }), el('div', { class: 'meta', textContent: item.sub || '' })),
    item.kind === 'track' || item.kind === 'album' ? el('span', { class: 'liked', textContent: '♥', hidden: true, 'aria-label': 'Liké' }) : null,
    item.kind === 'track' && item.duration ? el('div', { class: 'dur', textContent: fmtTime(item.duration) }) : null,
    item.kind !== 'track' ? el('div', { class: 'chev', textContent: '›' }) : null);
  r.dataset.uri = item.uri;
  r.dataset.kind = item.kind;
  r.kdItem = item;          // for the long-press menu
  r.addEventListener('click', onTap);
  return r;
}

const section = (text) => el('div', { class: 'k', textContent: text });

function showMessage(...content) {
  $('music-list').replaceChildren(el('div', { class: 'connect' }, ...content));
}

function loginLink(text) {
  return location.hostname === '127.0.0.1'
    ? el('a', { href: '/api/spotify/login', textContent: text })
    : 'Ouvre le dashboard sur http://127.0.0.1:5000 pour te connecter (Spotify refuse « localhost »).';
}

function showError(prefix, e) {
  if (e.status === 401 || e.status === 403) {
    return showMessage('Spotify refuse l’accès à cette liste.', el('br'),
      'Reconnecte Spotify pour donner les nouvelles autorisations :', el('br'), loginLink('→ Se reconnecter à Spotify'));
  }
  showMessage(prefix + ' : ' + e.message);
}

/** Tracks tapped in a list of tracks (search results, liked tracks). */
function playTrack(t, list) {
  // Liked songs: from the tapped one on (a play request takes a limited list).
  if (list) return player.play({ uris: list.slice(Math.max(0, list.indexOf(t))).slice(0, 100).map((x) => x.uri), offsetUri: t.uri });
  if (t.contextUri) return player.play({ contextUri: t.contextUri, offsetUri: t.uri });   // continues with its album
  return player.play({ uris: [t.uri] });
}

// ♥ on every liked track and saved album of the list on screen.
async function markLiked() {
  const rows = [...document.querySelectorAll('#music-list .row')].filter((r) => r.querySelector('.liked'));
  if (!rows.length) return;
  let saved;
  try { saved = await player.savedMany(rows.map((r) => r.dataset.uri)); } catch { return; }
  rows.forEach((r, i) => { r.querySelector('.liked').hidden = !saved[i]; });
}

// ------------------------------------------------------------------ list view
function setMode(detail) {
  $('music-bar').hidden = detail;
  $('music-detail-head').hidden = !detail;
}

async function showList() {
  const ticket = ++renders;
  setMode(false);
  for (const b of document.querySelectorAll('#music-kinds button')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
  const q = query.trim();
  $('music-label').textContent = q ? `${NAMES[kind]} · « ${q} »` : MINE[kind];

  if (player.status === 'unconfigured') {
    return showMessage('Spotify n’est pas configuré sur cet appareil.', el('br'),
      'Ajoute les clés dans le fichier .env (voir INSTALL.md).');
  }
  if (player.status === 'disconnected') {
    return showMessage('Spotify n’est pas connecté.', el('br'), loginLink('→ Se connecter à Spotify'));
  }
  if (!q && player.missingScopes.includes(SCOPE[kind])) {
    return showMessage(`Pour afficher ${MINE[kind].toLowerCase()}, Spotify demande une nouvelle autorisation.`, el('br'),
      loginLink('→ Se reconnecter à Spotify'));
  }
  if (!$('music-list').querySelector('.row')) showMessage('Chargement…');
  let items, paged = null;
  try {
    if (q) items = await cached(`s:${searchKind(kind)}:${q.toLowerCase()}`, () => player.search(q, searchKind(kind)));
    else if (kind === 'mix') items = await cached('l:mix', () => player.library('mix'));
    else {
      // The whole library, a page at a time: more rows come as the list nears its end.
      paged = await cached(`l:${kind}`, async () => ({ kind, ...(await player.libraryPage(kind)) }));
      items = paged.items;
    }
  } catch (e) {
    if (ticket === renders) showError(q ? 'Recherche impossible' : 'Liste indisponible', e);
    return;
  }
  if (ticket !== renders) return;
  if (!items.length) return showMessage(q ? 'Aucun résultat.' : `Rien dans ${MINE[kind].toLowerCase()}.`);
  const likedList = !q && kind === 'track' ? items : null;
  const rowOf = (it) => row(it, it.kind === 'track' ? () => playTrack(it, likedList) : () => openDetail(it));
  $('music-list').replaceChildren(...items.map(rowOf));
  $('music-list').scrollTop = 0;
  more = paged ? { paged, rowOf, ticket, busy: false } : null;
  renderState(player.getState());
  markLiked();
  loadMore();
}

// Next page of the library when the list nears its end (or does not fill the screen yet).
let more = null;
async function loadMore() {
  const m = more, list = $('music-list');
  if (!m || m.busy || !m.paged.next || views.length) return;
  if (list.scrollTop + list.clientHeight < list.scrollHeight - 400) return;
  m.busy = true;
  try {
    const r = await player.libraryPage(m.paged.kind, m.paged.next);
    if (m !== more || m.ticket !== renders) return;
    m.paged.items.push(...r.items);       // the cached list grows too: coming back shows it all
    m.paged.next = r.next;
    list.append(...r.items.map(m.rowOf));
    markLiked();
  } catch { /* try again on the next scroll */ } finally { m.busy = false; }
  if (m === more) loadMore();             // still near the end: keep going
}

// ------------------------------------------------------------------ detail view
function openDetail(item) {
  views.push(item);
  showDetail();
}

async function showDetail() {
  const ticket = ++renders;
  const item = views.at(-1);
  setMode(true);
  $('detail-title').textContent = item.name;
  $('detail-sub').textContent = item.sub || '';
  $('music-label').textContent = { playlist: 'Playlist', album: 'Album', artist: 'Artiste', mix: 'Pour toi' }[item.kind];
  showMessage('Chargement…');
  let d;
  try {
    d = await cached('d:' + item.uri, () => player.detail(item));
  } catch (e) {
    if (ticket === renders) showError('Contenu indisponible', e);
    return;
  }
  if (ticket !== renders) return;
  if (d.locked) {
    $('music-label').textContent = 'Playlist';
    return showMessage('Spotify ne donne pas les titres de cette playlist',
      el('br'), '(une playlist faite par Spotify, ou celle d’un autre compte).',
      el('br'), '▶ Lecture et ⤮ Aléatoire la lancent quand même.');
  }
  item.total = d.tracks.length;
  const n = d.tracks.length;
  $('music-label').textContent = item.kind === 'artist'
    ? 'Artiste'
    : `${{ playlist: 'Playlist', album: 'Album', mix: 'Pour toi' }[item.kind]} · ${n} titre${n > 1 ? 's' : ''}`;
  const inArtist = item.kind === 'artist' || item.kind === 'mix';   // no Spotify context: a list of songs
  const tap = (t) => () => (inArtist
    ? player.play({ uris: d.tracks.map((x) => x.uri), offsetUri: t.uri })
    : player.play({ contextUri: item.uri, offsetUri: t.uri }));
  const rows = d.tracks.map((t, i) => (item.kind === 'album' ? row(t, tap(t), { num: i + 1 }) : row(t, tap(t))));
  const albums = (d.albums || []).map((a) => row(a, () => openDetail(a)));
  const content = inArtist
    ? [rows.length ? section('Titres populaires') : null, ...rows, albums.length ? section('Albums') : null, ...albums].filter(Boolean)
    : rows;
  if (!content.length) showMessage('Aucun titre lisible ici.');
  else $('music-list').replaceChildren(...content);
  $('music-list').scrollTop = 0;
  renderState(player.getState());
  markLiked();
}

function back() {
  views.pop();
  return views.length ? showDetail() : showList();
}

function playAll(shuffle) {
  const item = views.at(-1);
  if (!item) return;
  if (item.kind === 'mix') return player.play({ uris: item.tracks.map((t) => t.uri), total: item.tracks.length }, { shuffle });
  player.play({ contextUri: item.uri, total: item.total }, { shuffle });
}

const refresh = () => (views.length ? showDetail() : showList());

// ------------------------------------------------------------------ ♥ liked track
let likeUri = null, liked = false;
function paintLike() {
  for (const b of [$('now-like'), $('nf-like')]) {   // Music screen and full screen
    b.hidden = !likeUri;
    b.classList.toggle('on', liked);
    b.setAttribute('aria-pressed', String(liked));
    b.setAttribute('aria-label', liked ? 'Retirer des titres likés' : 'Ajouter aux titres likés');
  }
}
async function refreshLike(s) {
  likeUri = s.known ? s.trackUri : null;
  liked = false;
  paintLike();
  if (!likeUri) return;
  const uri = likeUri;
  const saved = await player.isSaved(uri).catch(() => false);
  if (uri === likeUri) { liked = saved; paintLike(); }
}
async function toggleLike() {
  if (!likeUri) return;
  if (player.missingScopes.includes('user-library-modify')) {   // login older than the ♥
    toast('Spotify demande une nouvelle autorisation pour les titres likés');
    if (location.hostname === '127.0.0.1') setTimeout(() => { location.href = '/api/spotify/login'; }, 1200);
    return;
  }
  const uri = likeUri, on = !liked;
  liked = on; paintLike();                       // instant feedback, undone on failure
  try {
    await player.setSaved(uri, on);
    cache.delete('l:track');
    toast(on ? '♥ Ajouté aux titres likés' : 'Retiré des titres likés');
    if (nav.current() === 'music' && kind === 'track' && !query) showList();
  } catch (e) {
    if (uri === likeUri) { liked = !on; paintLike(); }
    playerError(e);
  }
}

// ------------------------------------------------------------------ init
export function initMusic() {
  $('music-list').addEventListener('scroll', () => loadMore(), { passive: true });
  // Same buttons on the music screen, the home player block and the strip (shuffle: music screen only).
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-action]');
    if (!b) return;
    ({
      toggle: player.toggle, next: player.next, prev: player.prev,
      shuffle: () => player.setShuffle(!player.getState().shuffle),
    })[b.dataset.action]?.();
  });
  // Volume follows the finger: sent while sliding, at most every 150 ms, and once more on release.
  let volAt = 0, volTimer;
  const sendVolume = () => { clearTimeout(volTimer); volAt = Date.now(); player.setVolume(Number($('volume').value)); };
  $('volume').addEventListener('input', () => {
    const wait = 150 - (Date.now() - volAt);
    if (wait <= 0) sendVolume();
    else { clearTimeout(volTimer); volTimer = setTimeout(sendVolume, wait); }
  });
  $('volume').addEventListener('change', sendVolume);
  $('now-like').addEventListener('click', toggleLike);
  $('nf-like').addEventListener('click', toggleLike);
  $('dev-btn').addEventListener('click', openDevices);
  initLongPress({
    itemOf: (r) => r.kdItem,
    openDetail: (item) => { if (nav.current() !== 'music') nav.go('music'); openDetail(item); },
    onLiked: () => { likeUri = undefined; cache.delete('l:track'); cache.delete('l:album'); renderState(player.getState()); },
  });
  player.onSaved((uri, on) => {
    for (const r of document.querySelectorAll('.row, .q-row')) {
      if (r.dataset.uri === uri) { const h = r.querySelector('.liked'); if (h) h.hidden = !on; }
    }
    if (uri === likeUri) { liked = on; paintLike(); }
  });
  document.addEventListener('pointerdown', (e) => {
    if (!$('dev-pop').hidden && !e.target.closest('#dev-pop, #dev-btn')) closeDevices();
  });
  for (const b of document.querySelectorAll('#music-kinds button')) {
    b.addEventListener('click', () => { clearTimeout(searchTimer); kind = b.dataset.kind; query = $('music-q').value; showList(); });
  }
  $('music-q').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { query = e.target.value; showList(); }, 500);
  });
  $('music-q').addEventListener('keyboard-go', (e) => { clearTimeout(searchTimer); query = e.target.value; showList(); });
  $('music-back').addEventListener('click', back);
  $('detail-play').addEventListener('click', () => playAll(false));
  $('detail-shuffle').addEventListener('click', () => playAll(true));
  player.subscribe(renderState);
  nav.onChange((screen) => {
    if (screen === 'music') { player.forgetSaved(); refresh(); }
    else { closeDevices(); closeMenu(); closeQueue(); }
    renderState(player.getState());   // strip shown or not
  });
}

export function playerError(e) {
  if (e.message === 'not_logged_in') { cache.clear(); if (nav.current() === 'music') refresh(); return; }
  if (/no active device|NO_ACTIVE_DEVICE|Player command failed/i.test(e.message)) {
    toast('Aucun appareil Spotify actif : ouvre Spotify sur un appareil, puis relance');
  } else {
    toast('Spotify : ' + e.message);
  }
}
