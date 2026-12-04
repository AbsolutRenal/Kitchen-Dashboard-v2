// Injected into every third-party page (Google, Marmiton, 750g...).
// Draws the 52 px "webview" bar: ← Retour · url · ★ Sauvegarder.
// The page itself is a normal top-level page, so X-Frame-Options no longer matters.
(() => {
  if (window.top !== window) return;           // never inside iframes
  if (document.getElementById('kd-webview-bar-host')) return;

  const APP_URL = 'http://127.0.0.1:5000/';
  const BAR_H = 52;

  const host = document.createElement('div');
  host.id = 'kd-webview-bar-host';
  host.style.cssText =
    'all:initial;position:fixed;top:0;left:0;right:0;height:' + BAR_H + 'px;' +
    'z-index:2147483647;display:block;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
      .bar {
        height: ${BAR_H}px; display: flex; align-items: center; gap: 8px; padding: 4px 8px;
        background: rgba(12,10,8,0.92); border-bottom: 1px solid rgba(255,255,255,0.10);
        font: 500 14px/1 system-ui, sans-serif; color: #f0ece4;
        touch-action: manipulation;
      }
      button {
        height: 44px; min-width: 44px; padding: 0 14px; border-radius: 100px; border: 1px solid rgba(255,255,255,0.10);
        background: rgba(255,255,255,0.06); color: inherit; font: inherit; cursor: pointer; white-space: nowrap;
      }
      button:active { transform: scale(0.95); }
      .url { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
             color: rgba(240,236,228,0.55); font-weight: 400; font-size: 12px; }
      .save { background: #e8c97a; color: #1a1206; border: 0; font-weight: 600; }
    </style>
    <div class="bar" part="bar">
      <button class="back" type="button">← Retour</button>
      <div class="url"></div>
      <button class="save" type="button">★ Sauvegarder</button>
    </div>`;

  const urlEl = root.querySelector('.url');
  const saveBtn = root.querySelector('.save');
  const refreshUrl = () => { urlEl.textContent = location.href.replace(/^https?:\/\//, ''); };
  refreshUrl();

  root.querySelector('.back').addEventListener('click', () => { location.href = APP_URL; });

  const meta = (sel) => document.querySelector(sel)?.getAttribute('content')?.trim() || '';
  let resetTimer;
  const flash = (label) => {
    saveBtn.textContent = label;
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { saveBtn.textContent = '★ Sauvegarder'; }, 2000);
  };

  saveBtn.addEventListener('click', async () => {
    const fav = {
      title: meta('meta[property="og:title"]') || document.title || location.hostname,
      url: location.href,
      thumbnail: meta('meta[property="og:image"]') || null,
      source: meta('meta[property="og:site_name"]') || location.hostname.replace(/^www\./, ''),
    };
    try {
      const res = await chrome.runtime.sendMessage({ type: 'kd-save', fav });
      if (res?.ok) flash(res.duplicate ? '★ Déjà sauvegardée' : '★ Sauvegardé !');
      else flash('✕ Erreur : ' + (res?.error || 'inconnue'));
    } catch (e) {
      flash('✕ Erreur : ' + e.message);
    }
  });

  // Push the page down so the bar never hides its top. Fixed headers of some
  // sites may still overlap: that is one of the things to check on the Pi.
  const style = document.createElement('style');
  style.id = 'kd-webview-bar-offset';
  style.textContent = `html { margin-top: ${BAR_H}px !important; }`;

  const attach = () => {
    const parent = document.documentElement;
    if (!parent) return;
    if (!host.isConnected) parent.appendChild(host);
    if (!style.isConnected) (document.head || parent).appendChild(style);
  };
  // Fixed or sticky headers glued to the top of the page would sit under the
  // bar: move them down by the bar height. Scans are cheap but not free on a
  // Pi, so they only run on load and after scrolling stops.
  const shiftTopFixed = () => {
    if (!document.body) return;
    for (const el of document.body.querySelectorAll('*')) {
      if (el === host || el.dataset.kdShifted) continue;
      const cs = getComputedStyle(el);
      if ((cs.position === 'fixed' || cs.position === 'sticky') && parseFloat(cs.top) < BAR_H
          && cs.top !== 'auto' && el.getBoundingClientRect().height > 0) {
        el.dataset.kdShifted = '1';
        el.style.setProperty('top', (parseFloat(cs.top) + BAR_H) + 'px', 'important');
      }
    }
  };
  let scrollTimer;
  addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(shiftTopFixed, 400); }, { passive: true });
  addEventListener('load', () => { shiftTopFixed(); setTimeout(shiftTopFixed, 1500); });

  attach();
  document.addEventListener('DOMContentLoaded', () => { attach(); shiftTopFixed(); });
  // Single-page sites rewrite the DOM or the URL without reloading.
  setInterval(() => { attach(); refreshUrl(); }, 1000);

  // Links that would open a new window stay in this tab (kiosk has no tab bar).
  document.addEventListener('click', (e) => {
    const a = e.target instanceof Element ? e.target.closest('a[target]') : null;
    if (a && a.target !== '_self' && a.href && !a.href.startsWith('javascript:')) {
      e.preventDefault();
      location.href = a.href;
    }
  }, true);
})();
