// Behaviour tests of the V1 spec rules (section 6) in real Chromium, 800×480,
// touch events. Started by tests/run-tests.sh (app on :5055, fake recipe site on :8765).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const APP = process.env.APP_URL || 'http://127.0.0.1:5055/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const results = [];
let failures = 0;
const openContexts = [];

async function newPage(url = APP + '?demo=1', { clock = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 480 }, hasTouch: true, locale: 'fr-FR' });
  const page = await ctx.newPage();
  openContexts.push(ctx);
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  if (clock) await page.clock.install();
  await page.goto(url);
  await page.waitForSelector('.screen.active');
  return page;
}
async function test(name, fn) {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { failures++; results.push(['FAIL', name, e.message.split('\n')[0] + ' @ ' + (e.stack.split('\n').find((l) => l.includes('behaviour.test')) || '').trim()]); }
  console.log(results.at(-1).join('  '));
  while (openContexts.length) await openContexts.pop().close();
}
const activeTab = (p) => p.getAttribute('.tab[aria-selected="true"]', 'data-tab');
const miniOpen = (p) => p.locator('#mini').evaluate((m) => m.classList.contains('open'));
const box = (p, sel) => p.locator(sel).boundingBox();

// clean favourites
for (const f of await (await fetch(APP + 'api/favourites')).json())
  await fetch(APP + 'api/favourites/' + f.id, { method: 'DELETE' });

// ------------------------------------------------------------ navigation
await test('C2/C3: three tabs, tab bar visible on every tab, switching works', async () => {
  const p = await newPage();
  assert.deepEqual((await p.locator('.tab').allTextContents()).map((t) => t.trim()), ['Accueil', 'Recettes', 'Musique']);
  for (const t of ['recipes', 'music', 'home']) {
    await p.tap(`.tab[data-tab=${t}]`);
    assert.equal(await activeTab(p), t);
    assert.ok(await p.locator('.nav-wrap').isVisible());
    assert.ok(await p.locator(`.screen[data-screen=${t}]`).isVisible());
  }
});

await test('everything fits 800×480, touch targets ≥ 44 px', async () => {
  const p = await newPage();
  for (const t of ['home', 'recipes', 'music']) {
    await p.tap(`.tab[data-tab=${t}]`);
    const fits = await p.evaluate(() => document.documentElement.scrollWidth <= 800 && document.documentElement.scrollHeight <= 480);
    assert.ok(fits, 'overflow on ' + t);
  }
  const small = await p.evaluate(() => [...document.querySelectorAll('.tab, .bubble, .ctl, .btn-accent, .row, .field')]
    .filter((e) => e.offsetParent && !e.closest('.mini:not(.open)') && e.getBoundingClientRect().height < 42).map((e) => e.className + ' ' + e.getBoundingClientRect().height));
  assert.deepEqual(small, []);
});

// ------------------------------------------------------------ bubble (BUG-001)
await test('BUG-001: tapping the bubble never changes tab (30 taps, edges included, every tab)', async () => {
  const p = await newPage();
  const b = await box(p, '#bubble');
  const spots = [[0.5, 0.5], [0.08, 0.5], [0.15, 0.25], [0.15, 0.75], [0.5, 0.08], [0.5, 0.92], [0.92, 0.5], [0.3, 0.3], [0.7, 0.7], [0.2, 0.5]];
  for (const t of ['home', 'recipes', 'music']) {
    await p.tap(`.tab[data-tab=${t}]`);
    for (const [fx, fy] of spots) {
      const before = await miniOpen(p);
      await p.touchscreen.tap(b.x + b.width * fx, b.y + b.height * fy);
      await p.waitForTimeout(30);
      assert.equal(await activeTab(p), t, `tab changed after tap at ${fx},${fy} on ${t}`);
      assert.equal(await miniOpen(p), !before, `mini did not toggle at ${fx},${fy}`);
    }
  }
});

await test('BUG-001: bubble and Musique tab are separate hit targets', async () => {
  const p = await newPage();
  await p.locator('#bubble').evaluate((e) => Promise.all(e.getAnimations().map((a) => a.finished)));   // appear transition done
  const b = await box(p, '#bubble');
  const hit = await p.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.id, { x: b.x + 2, y: b.y + b.height / 2 });
  assert.equal(hit, 'bubble');
});

await test('C9/C16: bubble hidden without any track, visible with one; paused state visible', async () => {
  const p = await newPage(APP);            // no Spotify keys, no demo
  assert.equal(await p.locator('#bubble').evaluate((e) => e.classList.contains('visible')), false);
  const d = await newPage();               // demo: a track is playing
  assert.equal(await d.locator('#bubble').evaluate((e) => e.classList.contains('visible')), true);
  await d.tap('#bubble');
  await d.tap('#mini [data-action=toggle]');
  assert.equal(await d.locator('#bubble').evaluate((e) => e.classList.contains('paused')), true);
  assert.ok(await d.locator('#bubble .paused-icon').isVisible());
});

await test('C10/C13/C14: mini player opens in place, under the bubble, nothing behind moves or darkens', async () => {
  const p = await newPage();
  const before = await p.screenshot({ clip: { x: 0, y: 440, width: 300, height: 40 } });
  const screensBefore = await p.locator('#screens').evaluate((e) => getComputedStyle(e).transform);
  await p.tap('#bubble');
  await p.waitForTimeout(300);
  const b = await box(p, '#bubble'), m = await box(p, '#mini');
  assert.ok(Math.abs(m.y - (b.y + b.height + 10)) <= 1, 'mini 10 px under the bubble');
  assert.ok(Math.abs(m.x + m.width - (b.x + b.width)) <= 1, 'right edges aligned');
  assert.equal(m.width, 200);
  assert.equal(await p.locator('#screens').evaluate((e) => getComputedStyle(e).transform), screensBefore);
  const after = await p.screenshot({ clip: { x: 0, y: 440, width: 300, height: 40 } });
  assert.ok(before.equals(after), 'area outside the card unchanged (no blur, no dimming)');
  assert.equal(await p.locator('#mini').evaluate((e) => getComputedStyle(e).backdropFilter), 'none');
  assert.equal(await activeTab(p), 'home');
});

await test('C10: mini player shows track, progress, prev / play-pause / next, icon follows state', async () => {
  const p = await newPage();
  await p.tap('#bubble');
  assert.equal(await p.textContent('#mini-title'), 'Sunday Morning Jazz');
  assert.equal(await p.locator('#mini .ctl').count(), 3);
  const icon = () => p.getAttribute('#mini .play-path', 'd');
  const playing = await icon();
  await p.tap('#mini [data-action=toggle]');
  assert.notEqual(await icon(), playing);
  await p.tap('#mini [data-action=next]');
  assert.equal(await p.textContent('#mini-title'), 'Ratatouille Groove');
  assert.equal(await miniOpen(p), true, 'controls do not close the card');
});

await test('C11: a tap outside closes the mini player', async () => {
  const p = await newPage();
  await p.tap('#bubble');
  await p.touchscreen.tap(100, 400);
  assert.equal(await miniOpen(p), false);
  await p.tap('#bubble');
  await p.tap('#bubble');                  // retap on the bubble also closes
  assert.equal(await miniOpen(p), false);
});

await test('C15: closes silently after 10 s idle; a tap inside restarts the 10 s', async () => {
  const p = await newPage(APP + '?demo=1', { clock: true });
  await p.tap('#bubble');
  await p.clock.runFor(8000);
  assert.equal(await miniOpen(p), true);
  await p.tap('#mini .title');
  await p.clock.runFor(8000);
  assert.equal(await miniOpen(p), true, 'still open 8 s after the inner tap');
  await p.clock.runFor(2500);
  assert.equal(await miniOpen(p), false);
  assert.equal(await p.locator('#mini [class*=count], #mini progress').count(), 0, 'no countdown element');
});

await test('changing tab closes the mini player and the keyboard', async () => {
  const p = await newPage();
  await p.tap('#bubble');
  await p.tap('.tab[data-tab=recipes]');
  assert.equal(await miniOpen(p), false);
  await p.tap('#fav-filter');
  await p.tap('.tab[data-tab=home]');
  assert.equal(await p.locator('#keyboard').evaluate((k) => k.classList.contains('open')), false);
});

// ------------------------------------------------------------ keyboard
const kbOpen = (p) => p.locator('#keyboard').evaluate((k) => k.classList.contains('open'));
const key = (p, label) => p.locator('#keyboard .key', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).first();

await test('C5: the keyboard never hides the field (home, recipes filter, music search)', async () => {
  const p = await newPage();
  for (const [tab, field] of [['home', '#home-q'], ['recipes', '#fav-filter'], ['music', '#music-q']]) {
    await p.tap(`.tab[data-tab=${tab}]`);
    await p.tap(field);
    await p.waitForTimeout(400);
    assert.equal(await kbOpen(p), true, 'keyboard open on ' + tab);
    const f = await box(p, field), k = await box(p, '#keyboard');
    assert.ok(f.y + f.height <= k.y, `${field} bottom ${f.y + f.height} > keyboard top ${k.y}`);
    assert.ok(f.y >= 0, field + ' pushed off screen');
    await key(p, '✕ Fermer').tap();
  }
});

await test('C5: reopening the keyboard right after closing it still lifts the field', async () => {
  const p = await newPage();
  for (let i = 0; i < 3; i++) {
    await p.tap('#home-q');
    await key(p, '✕ Fermer').tap();
    await p.waitForTimeout(80);                       // mid-animation
  }
  await p.tap('#home-q');
  await p.waitForTimeout(400);
  const f = await box(p, '#home-q'), k = await box(p, '#keyboard');
  assert.ok(f.y + f.height <= k.y, `field bottom ${f.y + f.height} > keyboard top ${k.y}`);
});

await test('C5: typing, shift one-shot, accents by long press, symbols, backspace', async () => {
  const p = await newPage();
  await p.tap('#home-q');
  for (const l of ['p', 'o']) await key(p, l).tap();
  await key(p, '⇧').tap();
  await key(p, 'M').tap();
  await key(p, 'm').tap();                         // back to lower case
  const e = key(p, 'e');
  const eb = await e.boundingBox();
  await e.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true });
  await p.waitForTimeout(550);
  await e.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true });
  await p.locator('.accents .key', { hasText: 'é' }).tap();
  await key(p, '?123').tap();
  await key(p, '4').tap();
  await key(p, 'ABC').first().tap();
  await key(p, '⌫').tap();
  assert.equal(await p.inputValue('#home-q'), 'poMmé');
  assert.ok(eb);
});

await test('C5: OK closes the keyboard and runs the search; ✕ and a tap above close and keep the text', async () => {
  const p = await newPage();
  await p.tap('#home-q');
  await key(p, '✕ Fermer').tap();
  assert.equal(await kbOpen(p), false);
  await p.tap('#home-q');
  await key(p, 'a').tap();
  await p.touchscreen.tap(400, 120);                  // above the keyboard
  assert.equal(await kbOpen(p), false);
  assert.equal(await p.inputValue('#home-q'), 'a');
  assert.equal(await p.locator('#screens').evaluate((e) => e.style.transform), '', 'content back in place');
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-q');
  await key(p, 'OK →').tap();
  assert.equal(await kbOpen(p), false);
  await p.waitForSelector('#page-results.active');
});

// ------------------------------------------------------------ recipes
await test('search → results → recipe as text inside the dashboard → save → back', async () => {
  const p = await newPage();
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-search .btn-accent');
  await p.waitForFunction(() => document.querySelectorAll('#results-grid .card').length === 4, null, { timeout: 8000 });
  assert.match(await p.textContent('#results-status'), /4 recettes · SiteEnPanne indisponible/);
  assert.equal(await p.locator('.nav-wrap').evaluate((n) => {
    const r = n.getBoundingClientRect(); return document.elementFromPoint(r.x + 20, r.y + 20).closest('.page') !== null;
  }), true, 'pushed page covers the tab bar');
  await p.locator('#results-grid .card').first().tap();
  await p.waitForSelector('#page-recipe.active .recipe', { timeout: 8000 });
  assert.equal(await p.textContent('#recipe-title'), 'Ratatouille');
  assert.equal(await p.locator('.ing li').count(), 11);
  assert.equal(await p.locator('.steps li').count(), 11);
  assert.ok((await p.locator('.chip').allTextContents()).includes('⏱ 1 h 20'));
  await p.tap('#recipe-save');
  await p.waitForFunction(() => document.getElementById('recipe-save').textContent === '★ Sauvegardé !');
  await p.locator('#page-recipe [data-back]').tap();
  assert.equal(await p.locator('#results-grid .card').count(), 4, 'results kept after Retour');
  await p.locator('#page-results [data-back]').tap();
  assert.equal(await activeTab(p), 'home');
  assert.equal(new URL(p.url()).pathname, '/', 'never left the dashboard');
});

await test('Recettes tab: saved recipe listed, accent-insensitive filter, reopens from the database, back to Recettes', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=recipes]');
  await p.waitForSelector('#fav-grid .card');
  assert.match(await p.textContent('#fav-count'), /1 sauvegardée/);
  assert.match(await p.textContent('#fav-grid .card .meta'), /1 h 20 · Marmiton/);
  await p.fill('#fav-filter', 'RATATOUILLÉ');
  await p.dispatchEvent('#fav-filter', 'input');
  assert.equal(await p.locator('#fav-grid .card').count(), 1);
  await p.fill('#fav-filter', 'tiramisu');
  await p.dispatchEvent('#fav-filter', 'input');
  assert.equal(await p.locator('#fav-grid .card').count(), 0);
  await p.fill('#fav-filter', '');
  await p.dispatchEvent('#fav-filter', 'input');
  const extract = [];
  p.on('request', (r) => r.url().includes('/api/recipes/extract') && extract.push(r.url()));
  await p.locator('#fav-grid .card').first().tap();
  await p.waitForSelector('#page-recipe.active .recipe');
  assert.deepEqual(extract, [], 'no new download for a saved recipe');
  assert.equal(await p.textContent('#recipe-save'), '★ Sauvegardée');
  await p.locator('#page-recipe [data-back]').tap();
  assert.equal(await activeTab(p), 'recipes');
});

await test('page without recipe data opens in reader mode', async () => {
  const p = await newPage();
  await p.fill('#home-q', 'tarte');
  await p.tap('#home-search .btn-accent');
  await p.waitForFunction(() => document.querySelectorAll('#results-grid .card').length === 4);
  await p.locator('#results-grid .card').nth(3).tap();
  await p.waitForSelector('#page-recipe.active .reader');
  assert.match(await p.textContent('.reader'), /4 pommes golden/);
});

await test('a recipe link typed in the home search opens the recipe (Journal des Femmes, not searched)', async () => {
  const p = await newPage();
  await p.fill('#home-q', 'http://127.0.0.1:8765/r/journaldesfemmes.html');
  await p.tap('#home-search .btn-accent');
  await p.waitForSelector('#page-recipe.active .recipe', { timeout: 8000 });
  assert.ok((await p.textContent('#recipe-title')).length > 3);
  assert.ok(await p.locator('.ing li').count() > 2);
  assert.ok(await p.locator('.steps li').count() > 2);
  assert.equal(await p.isVisible('#page-results'), false, 'no results page for a link');
});

// ------------------------------------------------------------ music
const rowTexts = (p) => p.locator('#music-list .row .t').allTextContents();

await test('Music tab: Mes playlists by default; tapping a playlist opens its tracks and plays nothing', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=music]');
  await p.waitForSelector('#music-list .row');
  assert.equal(await p.textContent('#music-label'), 'Mes playlists');
  assert.equal(await p.locator('#music-list .row').count(), 3);
  const before = await p.textContent('#now-title');
  await p.locator('#music-list .row', { hasText: 'Apéro' }).tap();
  await p.waitForSelector('#music-detail-head:not([hidden])');
  assert.equal(await p.textContent('#detail-title'), 'Apéro');
  assert.equal(await p.textContent('#music-label'), 'Playlist · 4 titres');
  assert.deepEqual(await rowTexts(p), ['Pesto Samba', 'Basil & Bossa', 'Ratatouille Groove', 'Pot-au-feu Funk']);
  assert.equal(await p.textContent('#now-title'), before, 'opening a playlist does not play it');
  assert.equal(await p.isVisible('#music-q'), false, 'search bar replaced by the playlist header');
  await p.tap('#music-back');
  assert.equal(await p.textContent('#music-label'), 'Mes playlists');
});

await test('Music tab: a tapped track plays inside the playlist it was tapped in; Lecture plays it in order', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=music]');
  await p.locator('#music-list .row', { hasText: 'Apéro' }).tap();
  await p.locator('#music-list .row', { hasText: 'Ratatouille Groove' }).tap();
  assert.equal(await p.textContent('#now-title'), 'Ratatouille Groove');
  assert.equal(await p.textContent('#music-list .row.current .t'), 'Ratatouille Groove');
  await p.tap('#now [data-action=next]');
  assert.equal(await p.textContent('#now-title'), 'Pot-au-feu Funk', 'the playlist goes on after the tapped track');
  await p.tap('#detail-play');
  assert.equal(await p.textContent('#now-title'), 'Pesto Samba', 'Lecture starts at the first track');
  assert.equal(await p.getAttribute('#now-shuffle', 'aria-pressed'), 'false');
});

await test('Music tab: Aléatoire starts the playlist shuffled; shuffle is in the Music tab, not in the mini player', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=music]');
  await p.locator('#music-list .row', { hasText: 'Cuisine du dimanche' }).tap();
  await p.tap('#detail-shuffle');
  assert.equal(await p.getAttribute('#now-shuffle', 'aria-pressed'), 'true');
  const order = [await p.textContent('#now-title')];
  for (let i = 0; i < 7; i++) { await p.tap('#now [data-action=next]'); order.push(await p.textContent('#now-title')); }
  assert.equal(new Set(order).size, 8, 'every track once');
  assert.equal(await p.locator('#mini [data-action=shuffle]').count(), 0);
  await p.tap('#now-shuffle');
  assert.equal(await p.getAttribute('#now-shuffle', 'aria-pressed'), 'false');
});

await test('Music tab: Albums, Artistes, Titres chips show mine; an artist opens tracks and albums; Retour goes back step by step', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=music]');
  await p.tap('#music-kinds [data-kind=album]');
  assert.equal(await p.textContent('#music-label'), 'Mes albums');
  assert.equal(await p.locator('#music-list .row').count(), 4);
  await p.tap('#music-kinds [data-kind=track]');
  assert.equal(await p.textContent('#music-label'), 'Mes titres likés');
  assert.deepEqual(await rowTexts(p), ['Basil & Bossa', 'Sunday Morning Jazz', 'Pot-au-feu Funk']);
  await p.tap('#music-kinds [data-kind=artist]');
  assert.equal(await p.textContent('#music-label'), 'Mes artistes');
  await p.locator('#music-list .row', { hasText: 'Café Quartet' }).tap();
  assert.deepEqual(await p.locator('#music-list .label').allTextContents(), ['Titres populaires', 'Albums']);
  await p.locator('#music-list .row', { hasText: 'Brunch Sessions' }).tap();
  assert.equal(await p.textContent('#detail-title'), 'Brunch Sessions');
  assert.deepEqual(await p.locator('#music-list .num').allTextContents(), ['1', '2']);
  await p.tap('#music-back');
  assert.equal(await p.textContent('#detail-title'), 'Café Quartet');
  await p.tap('#music-back');
  assert.equal(await p.textContent('#music-label'), 'Mes artistes');
});

await test('Music tab: search by kind (Titres / Playlists); a track found plays at once', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=music]');
  await p.tap('#music-kinds [data-kind=track]');
  await p.fill('#music-q', 'basil');
  await p.dispatchEvent('#music-q', 'keyboard-go');
  await p.waitForFunction(() => document.getElementById('music-label').textContent === 'Titres · « basil »');
  assert.deepEqual(await rowTexts(p), ['Basil & Bossa']);
  await p.locator('#music-list .row').first().tap();
  assert.equal(await p.textContent('#now-title'), 'Basil & Bossa');
  await p.fill('#music-q', 'apéro');
  await p.tap('#music-kinds [data-kind=playlist]');
  await p.waitForFunction(() => document.getElementById('music-label').textContent === 'Playlists · « apéro »');
  assert.deepEqual(await rowTexts(p), ['Apéro']);
});

await test('Music tab without Spotify explains what to do (no crash)', async () => {
  const p = await newPage(APP);
  await p.tap('.tab[data-tab=music]');
  assert.match(await p.textContent('#music-list'), /pas configuré/);
});

await test('French date and clock on the home screen', async () => {
  const p = await newPage();
  assert.match(await p.textContent('#clock'), /^\d\d:\d\d$/);
  assert.match(await p.textContent('#date'), /^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \d+ \S+ \d{4}$/);
});

await test('lists scroll by dragging, also when the screen sends mouse events (Pi); a drag does not tap', async () => {
  const p = await newPage();
  await p.tap('.tab[data-tab=music]');
  await p.evaluate(() => {
    const l = document.getElementById('music-list');
    for (let i = 0; i < 40; i++) {
      const b = document.createElement('button'); b.className = 'row'; b.textContent = 'ligne ' + i;
      b.onclick = () => { window.tapped = (window.tapped || 0) + 1; };
      l.append(b);
    }
  });
  const b = await box(p, '#music-list');
  const x = b.x + b.width / 2;
  // touch screen seen as a mouse
  await p.mouse.move(x, b.y + b.height - 15);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) await p.mouse.move(x, b.y + b.height - 15 - 15 * i);
  await p.mouse.up();
  const top = await p.$eval('#music-list', (e) => e.scrollTop);
  assert.ok(top >= 140, 'mouse drag scrolled ' + top);
  assert.equal(await p.evaluate(() => window.tapped || 0), 0, 'the drag opened a row');
  // a plain click still works
  await p.waitForTimeout(400);
  await p.mouse.click(x, b.y + 30);
  assert.equal(await p.evaluate(() => window.tapped || 0), 1);
  // real touch: the browser's own scrolling
  await p.$eval('#music-list', (e) => { e.scrollTop = 0; });
  const s = await p.context().newCDPSession(p);
  const pt = (y) => [{ x, y }];
  await s.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(b.y + b.height - 15) });
  for (let i = 1; i <= 10; i++) await s.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(b.y + b.height - 15 - 15 * i) });
  await s.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await p.waitForTimeout(300);
  assert.ok(await p.$eval('#music-list', (e) => e.scrollTop) > 50, 'touch swipe scrolled');
});

await test('no JavaScript errors on any page used above', async () => {
  const p = await newPage();
  for (const t of ['recipes', 'music', 'home']) await p.tap(`.tab[data-tab=${t}]`);
  assert.deepEqual(p.errors, []);
});

await browser.close();
console.log(`${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
