// Navigation model (spec 5.9): 3 flat tabs, pushed pages with an explicit
// « ← Retour », and overlays (keyboard, mini player) that never change screen.
import { $ } from './util.js';

const TABS = ['home', 'recipes', 'music'];
const state = { tab: 'home', stack: [] };
const listeners = new Set();

export const currentTab = () => state.tab;
export const currentPage = () => state.stack.at(-1) || null;
export const onChange = (fn) => listeners.add(fn);

function render() {
  for (const s of document.querySelectorAll('.screen')) s.classList.toggle('active', s.dataset.screen === state.tab);
  for (const b of document.querySelectorAll('.tab')) b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  for (const p of document.querySelectorAll('.page')) p.classList.toggle('active', p.id === currentPage());
  sessionStorage.setItem('kd-tab', state.tab);
  listeners.forEach((fn) => fn({ ...state }));
}

export function showTab(tab) {
  if (!TABS.includes(tab)) return;
  state.tab = tab;
  state.stack.length = 0;
  render();
}

export function push(pageId) {
  if (currentPage() !== pageId) state.stack.push(pageId);
  render();
}

export function back() {
  state.stack.pop();
  render();
}

export function initNav() {
  for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => showTab(b.dataset.tab));
  for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', back);
  const fromHash = { '#musique': 'music', '#recettes': 'recipes', '#accueil': 'home' }[location.hash];
  if (location.hash) history.replaceState(null, '', location.pathname);
  state.tab = fromHash || sessionStorage.getItem('kd-tab') || 'home';
  render();
}
