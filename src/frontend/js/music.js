// Music tab (spec 5.5) and the shared play controls (Music tab + mini player).
import { $, el, thumb, toast, fmtTime } from './util.js';
import * as player from './player.js';
import * as nav from './nav.js';

const PLAY = 'M8 5v14l11-7z';
const PAUSE = 'M6 5h4v14H6zm8 0h4v14h-4z';
let playlistsCache = null;
let searchTimer;

function renderState(s) {
  for (const p of document.querySelectorAll('.play-path')) p.setAttribute('d', s.isPlaying ? PAUSE : PLAY);
  const pct = s.duration ? (100 * s.position) / s.duration : 0;
  for (const prefix of ['now', 'mini']) {
    $(prefix + '-art').style.backgroundImage = s.art ? `url("${s.art}")` : '';
    $(prefix + '-progress').style.width = pct + '%';
    $(prefix + '-cur').textContent = fmtTime(s.position);
    $(prefix + '-tot').textContent = fmtTime(s.duration);
  }
  $('now-title').textContent = s.known ? s.title : 'Rien en cours';
  $('now-artist').textContent = s.known ? s.artist : 'Choisis une playlist ci-dessous';
  $('mini-title').textContent = s.title;
  $('mini-artist').textContent = s.artist;
  for (const row of document.querySelectorAll('#music-list .row')) {
    row.classList.toggle('current', !!s.contextUri && row.dataset.uri === s.contextUri);
  }
}

function row({ name, sub, image, uri }, emoji, onTap) {
  const r = el('button', { type: 'button', class: 'row' },
    thumb(image, emoji),
    el('div', { class: 'txt' }, el('div', { class: 't', textContent: name }), el('div', { class: 'meta', textContent: sub || '' })));
  r.dataset.uri = uri;
  r.addEventListener('click', onTap);
  return r;
}

function showMessage(...content) {
  $('music-list').replaceChildren(el('div', { class: 'connect' }, ...content));
}

async function showPlaylists() {
  $('music-label').textContent = 'Vos playlists';
  if (player.status === 'unconfigured') {
    return showMessage('Spotify n’est pas configuré sur cet appareil.', el('br'),
      'Ajoute les clés dans le fichier .env (voir INSTALL.md).');
  }
  if (player.status === 'disconnected') {
    const onLoopback = location.hostname === '127.0.0.1';
    return showMessage('Spotify n’est pas connecté.', el('br'),
      onLoopback
        ? el('a', { href: '/api/spotify/login', textContent: '→ Se connecter à Spotify' })
        : 'Ouvre le dashboard sur http://127.0.0.1:5000 pour te connecter (Spotify refuse « localhost »).');
  }
  try {
    playlistsCache ??= await player.playlists();
    if (!playlistsCache.length) return showMessage('Aucune playlist dans ce compte.');
    $('music-list').replaceChildren(...playlistsCache.map((p) =>
      row({ ...p, sub: `${p.count} titres` }, '♫', () => player.playContext(p.uri))));
    renderState(player.getState());
  } catch (e) {
    showMessage('Playlists indisponibles : ' + e.message);
  }
}

async function runSearch(q) {
  if (!q.trim()) return showPlaylists();
  $('music-label').textContent = `Résultats pour « ${q.trim()} »`;
  try {
    const r = await player.search(q.trim());
    const rows = [
      ...r.tracks.map((t) => row(t, '♪', () => player.playUris([t.uri]))),
      ...r.playlists.map((p) => row(p, '♫', () => player.playContext(p.uri))),
      ...r.artists.map((a) => row(a, '🎤', () => player.playContext(a.uri))),
    ];
    if (rows.length) $('music-list').replaceChildren(...rows);
    else showMessage('Aucun résultat.');
  } catch (e) {
    showMessage('Recherche impossible : ' + e.message);
  }
}

export function initMusic() {
  // Same buttons in the Music tab and in the mini player.
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-action]');
    if (!b) return;
    ({ toggle: player.toggle, next: player.next, prev: player.prev })[b.dataset.action]?.();
  });
  $('volume').addEventListener('change', (e) => player.setVolume(Number(e.target.value)));
  $('music-q').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(e.target.value), 500);
  });
  $('music-q').addEventListener('keyboard-go', (e) => { clearTimeout(searchTimer); runSearch(e.target.value); });
  player.subscribe(renderState);
  nav.onChange(({ tab }) => { if (tab === 'music' && !$('music-q').value) showPlaylists(); });
  if (nav.currentTab() === 'music') showPlaylists();
}

export function playerError(e) {
  if (e.message === 'not_logged_in') { playlistsCache = null; if (nav.currentTab() === 'music') showPlaylists(); return; }
  if (/no active device|NO_ACTIVE_DEVICE|Player command failed/i.test(e.message)) {
    toast('Aucun appareil Spotify actif : lance une playlist depuis l’onglet Musique');
  } else {
    toast('Spotify : ' + e.message);
  }
}
