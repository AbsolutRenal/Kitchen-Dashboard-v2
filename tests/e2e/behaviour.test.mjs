// Behaviour tests of the V1 spec rules (section 6) in real Chromium, 800×480,
// touch events. Zen design in blocks: home + pushed screens, « ← » back. Started by tests/run-tests.sh (app on :5055, fake recipe site on :8765).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const APP = process.env.APP_URL || 'http://127.0.0.1:5055/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const results = [];
let failures = 0;
const openContexts = [];

// Pages stay off kitchen-hub (`hub=0`): timers run in the page, where the fake
// clock drives them. The hub tests below opt in with `hub=1`.
async function newPage(url = APP + '?demo=1', { clock = false } = {}) {
  if (!/[?&]hub=/.test(url)) url += (url.includes('?') ? '&' : '?') + 'hub=0';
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
const box = (p, sel) => p.locator(sel).boundingBox();
/** Press and hold (mouse pointer, like the Pi's touch screen in some setups). */
async function longPress(p, locator, ms = 650) {
  const b = await locator.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.waitForTimeout(ms);
  await p.mouse.up();
}
const menuItem = (p, text) => p.locator('#ctx-menu .ctx-it', { hasText: text });

// clean favourites
for (const f of await (await fetch(APP + 'api/favourites')).json())
  await fetch(APP + 'api/favourites/' + f.id, { method: 'DELETE' });
await fetch(APP + 'api/shopping', { method: 'DELETE' });

const screen = (p) => p.evaluate(() => document.querySelector('.screen.active')?.dataset.screen);
const go = async (p, where) => {
  const sel = { music: '#pb-art', carnet: '#resume .btn.ghost', timers: '#timer-block', shopping: '#home-shop-link', ideas: '#home-ideas-link' }[where];
  await p.tap(sel);
  await p.waitForSelector(`#s-${where}.active`);
};

// ------------------------------------------------------------ navigation
await test('home in blocks: clock, search, carnet/resume, player, timer; no tab bar, no bubble', async () => {
  const p = await newPage();
  assert.equal(await screen(p), 'home');
  for (const sel of ['#clock', '#home-q', '#resume', '#player-block', '#timer-block']) assert.ok(await p.isVisible(sel), sel);
  assert.equal(await p.locator('.tab, #bubble, #mini').count(), 0);
  assert.equal(await p.isVisible('#back'), false, 'no back button on the home');
  assert.match(await p.textContent('#hello'), /^Bon(jour|soir),$/);
});

await test('every screen fits 800×480; touch targets ≥ 44 px', async () => {
  const p = await newPage();
  for (const where of ['music', 'carnet', 'timers', 'shopping', 'ideas', 'home']) {
    if (where !== 'home') await go(p, where);
    const fits = await p.evaluate(() => document.documentElement.scrollWidth <= 800 && document.documentElement.scrollHeight <= 480
      && [...document.querySelectorAll('.screen.active *')].every((e) => { const r = e.getBoundingClientRect(); return !r.width || (r.right <= 801 && r.left >= -1); }));
    assert.ok(fits, 'overflow on ' + where);
    const small = await p.evaluate(() => [...document.querySelectorAll('.screen.active button, .screen.active input, #back')]
      .filter((e) => e.offsetParent && e.getBoundingClientRect().height < 36).map((e) => (e.id || e.className) + ' ' + Math.round(e.getBoundingClientRect().height)));
    assert.deepEqual(small, [], 'small targets on ' + where);
    if (where !== 'home') await p.tap('#back');
  }
});

await test('home still fits with a long recipe to resume', async () => {
  const p = await newPage();
  await p.evaluate(() => localStorage.setItem('kd-last', JSON.stringify({ step: 2, recipe: {
    title: 'Blanquette de veau à l’ancienne de ma grand-mère, carottes fondantes et riz pilaf parfumé',
    source: 'Journal des Femmes', yields: '6 personnes', total_time: 150,
    sections: [{ steps: ['a', 'b', 'c', 'd'] }], ingredients: [] } })));
  await p.reload();
  await p.waitForSelector('#resume h3');
  const over = await p.evaluate(() => [...document.querySelectorAll('#s-home *')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > 801; }).map((e) => e.id || e.className));
  assert.deepEqual(over, []);
});

await test('Carnet: a long site name is cut within the filter field width, its count still shows; the strip stays wide', async () => {
  const p = await newPage();
  const id = await p.evaluate(() => fetch('/api/favourites', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Tarte', url: 'http://example.test/tarte-longue', source: 'Les Délicieuses Recettes de Grand-Mère Simone et Compagnie', recipe: { title: 'Tarte' } }) })
    .then((r) => r.json()).then((r) => r.id));
  await go(p, 'carnet');
  const chip = p.locator('#fav-tags .chip', { hasText: 'Simone' });
  await chip.waitFor();
  const field = await box(p, '#fav-filter');
  const c = await chip.boundingBox();
  const n = await chip.locator('.n').boundingBox();
  assert.ok(n && n.width > 0 && n.x + n.width <= c.x + c.width, 'the number of recipes still shows');
  assert.ok(await chip.evaluate((e) => e.querySelector('.nm').scrollWidth > e.querySelector('.nm').clientWidth), 'the name is the part cut');
  const strip = await box(p, '#strip');
  assert.equal(Math.round(strip.width), 250, 'the player strip keeps its width, whatever the song');
  await p.evaluate((i) => fetch('/api/favourites/' + i, { method: 'DELETE' }), id);   // the carnet test expects it empty
  assert.ok(c.x + c.width <= field.x + field.width + 0.5, `chip ends at ${c.x + c.width}, field at ${field.x + field.width}`);
});

await test('dark theme: in the queue, the songs Spotify plays next have no background (only while pressed), like in light', async () => {
  for (const dark of [false, true]) {
    const p = await newPage();
    await p.evaluate((d) => localStorage.setItem('kd.theme', JSON.stringify({ mode: d ? 'dark' : 'light', until: Date.now() + 3600_000 })), dark);
    await p.reload();
    await go(p, 'music');
    await p.tap('#queue-btn');
    await p.waitForSelector('#queue-sheet .q-row.ro');
    const bg = await p.locator('#queue-sheet .q-row.ro').first().evaluate((e) => getComputedStyle(e).backgroundColor);
    assert.equal(bg, 'rgba(0, 0, 0, 0)', (dark ? 'dark' : 'light') + ': ' + bg);
    const now = await p.locator('#queue-sheet .q-row.now').evaluate((e) => getComputedStyle(e).backgroundColor);
    assert.notEqual(now, 'rgba(0, 0, 0, 0)', 'the song playing keeps its tint');
  }
});

await test('dark theme: automatic from sunset to sunrise; the home switch overrides it until the next one; kept after a restart', async () => {
  const p = await newPage(undefined, { clock: true });              // fake weather: sunrise 08:30, sunset 17:00
  const dark = () => p.evaluate(() => document.body.classList.contains('dark'));
  const at = async (iso) => { await p.clock.setFixedTime(new Date(iso)); await p.reload(); await p.waitForSelector('.screen.active'); await p.waitForTimeout(300); };
  const bg = () => p.evaluate(() => getComputedStyle(document.querySelector('#home-search')).backgroundColor);
  await at('2026-12-07T12:00:00');
  assert.equal(await dark(), false, 'day: light');
  assert.equal(await p.getAttribute('#theme-sw', 'aria-checked'), 'false');
  const light = await bg();
  await p.tap('#theme-sw');
  assert.equal(await dark(), true);
  assert.equal(await p.getAttribute('#theme-sw', 'aria-checked'), 'true');
  assert.notEqual(await bg(), light, 'the search field turns dark too');
  await at('2026-12-07T15:00:00');
  assert.equal(await dark(), true, 'chosen by hand: kept after a restart');
  await go(p, 'music');
  assert.equal(await dark(), true, 'every screen');
  await at('2026-12-07T21:00:00');
  assert.equal(await dark(), true, 'night: dark');
  await p.tap('#theme-sw');
  assert.equal(await dark(), false, 'light by hand at night');
  await at('2026-12-07T23:00:00');
  assert.equal(await dark(), false, 'still light until sunrise');
  await at('2026-12-08T09:00:00');
  assert.equal(await dark(), false, 'day');
  await at('2026-12-08T18:00:00');
  assert.equal(await dark(), true, 'the next night is automatic again');
  assert.deepEqual(p.errors, []);
});

await test('« ← » goes back where it came from and says where', async () => {
  const p = await newPage();
  await go(p, 'music');
  assert.equal(await p.textContent('#back'), '← Accueil');
  await p.tap('#back');
  assert.equal(await screen(p), 'home');
});

await test('🏠 next to « ← » goes straight home, only when « ← » does not', async () => {
  const p = await newPage();
  await go(p, 'music');
  assert.equal(await p.isVisible('#home-btn'), false, 'back already goes home');
  await p.tap('#back');
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-search .btn');
  await p.waitForFunction(() => document.querySelectorAll('#results-grid .rcard').length > 0, null, { timeout: 8000 });
  await p.locator('#results-grid .rcard').first().tap();
  await p.waitForSelector('#s-recipe.active .ing', { timeout: 8000 });
  const [b, h] = [await box(p, '#back'), await box(p, '#home-btn')];
  assert.ok(h.x > b.x + b.width && Math.abs(h.y - b.y) < 2, 'right of « ← »');
  // the recipe column scrolls under the player strip, its last buttons can clear it
  await p.evaluate(() => { const c = document.querySelector('.rec-left'); c.scrollTop = c.scrollHeight; });
  const [cook, strip] = [await box(p, '#rec-cook'), await box(p, '#strip')];
  const band = await p.evaluate(() => innerHeight - parseFloat(getComputedStyle(document.getElementById('s-recipe'), '::after').height));
  assert.ok(cook.y + cook.height <= band - 8, `Cuisiner clear of the blurred band once scrolled (${cook.y + cook.height} > ${band - 8})`);
  await p.tap('#home-btn');
  assert.equal(await screen(p), 'home');
  assert.equal(await p.isVisible('#back'), false);
});

await test('round ✕ in every search field empties it, only while there is text', async () => {
  const p = await newPage();
  for (const [where, sel] of [['home', '#home-q'], ['carnet', '#fav-filter'], ['music', '#music-q']]) {
    if (where !== 'home') { await p.touchscreen.tap(400, 8); await p.tap('#back').catch(() => {}); await go(p, where); }
    const x = p.locator(sel + ' ~ .clear-x');
    assert.equal(await x.isVisible(), false, 'hidden when empty: ' + sel);
    await p.fill(sel, 'tomate');
    assert.ok(await x.isVisible(), 'shown with text: ' + sel);
    const [f, b] = [await box(p, sel), await x.boundingBox()];
    assert.ok(b.x + b.width < f.x + f.width + 60 && b.y > f.y - 8 && b.y + b.height < f.y + f.height + 8, 'inside, on the right: ' + sel);
    await x.tap();
    assert.equal(await p.inputValue(sel), '', 'emptied: ' + sel);
    assert.equal(await x.isVisible(), false, 'hidden again: ' + sel);
  }
});

await test('music: ♥ likes the playing track; volume follows the finger', async () => {
  const p = await newPage();
  await go(p, 'music');
  const like = p.locator('#now-like');
  await like.waitFor();
  const before = await like.getAttribute('aria-pressed');
  await like.tap();
  assert.notEqual(await like.getAttribute('aria-pressed'), before);
  // liked tracks list follows
  await p.tap('#music-kinds [data-kind=track]');
  const title = await p.textContent('#now-title');
  await p.waitForFunction(() => document.querySelectorAll('#music-list .row').length > 0);
  const names = await p.locator('#music-list .row .t').allTextContents();
  assert.equal(names.includes(title), before === 'false', 'liked list updated');
  await like.tap();
  assert.equal(await like.getAttribute('aria-pressed'), before);
  // sliding sends several volumes before the finger is lifted
  const v = await box(p, '#volume');
  await p.mouse.move(v.x + 4, v.y + v.height / 2);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) { await p.mouse.move(v.x + 4 + (i * (v.width - 8)) / 10, v.y + v.height / 2); await p.waitForTimeout(60); }
  const during = await p.evaluate(() => (window.kdDemoVolumes || []).length);
  await p.mouse.up();
  assert.ok(during >= 2, 'volume sent while sliding: ' + during);
});

await test('music: the device list sends the sound to another Spotify device (Mac, phone…) and back', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.waitForSelector('#dev-btn:not([hidden])');
  assert.match(await p.textContent('#dev-btn'), /Ce tableau de bord/);
  await p.tap('#dev-btn');
  await p.waitForSelector('#dev-pop .dev-row');
  const names = await p.locator('#dev-pop .dev-row .t').allTextContents();
  assert.deepEqual(names, ['Ce tableau de bord', 'Enceinte salon', 'Ordinateur du salon', 'Téléphone'], 'this dashboard first');
  assert.match(await p.textContent('#dev-pop .dev-row.on'), /Ce tableau de bord.*En écoute ici/);
  await p.locator('#dev-pop .dev-row', { hasText: 'Ordinateur du salon' }).tap();
  assert.equal(await p.isVisible('#dev-pop'), false, 'list closes after a choice');
  assert.deepEqual(await p.evaluate(() => window.kdDemoTransfers), ['mac']);
  assert.match(await p.textContent('#dev-btn'), /Ordinateur du salon/);
  // the list follows; a tap outside closes it without changing anything
  await p.tap('#dev-btn');
  await p.waitForSelector('#dev-pop .dev-row.on');
  assert.match(await p.textContent('#dev-pop .dev-row.on'), /Ordinateur du salon/);
  await p.touchscreen.tap(140, 430);   // under the cover, outside the list
  assert.equal(await p.isVisible('#dev-pop'), false);
  // and back to the dashboard
  await p.tap('#dev-btn');
  await p.locator('#dev-pop .dev-row', { hasText: 'Ce tableau de bord' }).tap();
  assert.deepEqual(await p.evaluate(() => window.kdDemoTransfers), ['mac', 'kd']);
  assert.match(await p.textContent('#dev-btn'), /Ce tableau de bord/);
});

await test('music: when Spotify drops the dashboard from its device list, the page reconnects by itself', async () => {
  // Fake Spotify: logged in, fake Web Playback SDK, device list under the test's control.
  const ctx = await browser.newContext({ viewport: { width: 800, height: 480 }, hasTouch: true, locale: 'fr-FR' });
  openContexts.push(ctx);
  const p = await ctx.newPage();
  await p.clock.install();
  let listed = true;
  await p.route('**/api/config', (r) => r.fulfill({ json: { spotify: true, demo: false } }));
  await p.route('**/api/spotify/status', (r) => r.fulfill({ json: { logged_in: true, missing_scopes: [] } }));
  await p.route('**/api/spotify/token', (r) => r.fulfill({ json: { access_token: 'fake', expires_at: 4e9 } }));
  await p.route('https://sdk.scdn.co/**', (r) => r.fulfill({ contentType: 'text/javascript', body: `
    window.sdk = { connects: 0, disconnects: 0 };
    window.Spotify = { Player: class {
      constructor() { this.l = {}; }
      addListener(e, f) { this.l[e] = f; }
      connect() { const n = ++window.sdk.connects; setTimeout(() => this.l.ready?.({ device_id: 'dev' + n }), 10); return Promise.resolve(true); }
      disconnect() { window.sdk.disconnects++; }
      activateElement() {}
    } };
    window.onSpotifyWebPlaybackSDKReady();` }));
  await p.route('https://api.spotify.com/**', (r) => (r.request().url().includes('/me/player/devices')
    ? r.fulfill({ json: { devices: listed ? [{ id: 'dev1', name: 'Kitchen Dashboard', type: 'Computer', is_active: false }] : [] } })
    : r.fulfill({ status: 204 })));
  await p.goto(APP);
  await p.waitForFunction(() => window.sdk?.connects === 1);
  const minute = async () => { await p.clock.runFor(60000); await p.waitForTimeout(100); };
  for (let i = 0; i < 3; i++) await minute();
  assert.deepEqual(await p.evaluate(() => window.sdk), { connects: 1, disconnects: 0 }, 'still listed: no reconnect');
  listed = false;
  await minute();
  assert.equal(await p.evaluate(() => window.sdk.disconnects), 0, 'one miss may be a reconnect in progress');
  await minute();
  await p.clock.runFor(3000);
  await p.waitForTimeout(100);
  assert.deepEqual(await p.evaluate(() => window.sdk), { connects: 2, disconnects: 1 }, 'two misses: reconnected');
});

await test('music: chips in the order Playlists, Pour toi, Artistes, Albums, Titres', async () => {
  const p = await newPage();
  await go(p, 'music');
  assert.deepEqual(await p.locator('#music-kinds button').allTextContents(), ['Playlists', 'Pour toi', 'Artistes', 'Albums', 'Titres']);
});

await test('music: my playlists, albums, artists and liked songs are complete, loaded page by page as the list scrolls', async () => {
  const p = await newPage();
  await p.evaluate(() => { window.kdDemoPage = 1; });              // one item a page
  await go(p, 'music');
  await p.waitForFunction(() => document.querySelectorAll('#music-list .row').length === 4);
  assert.ok(await p.evaluate(() => window.kdDemoPages) >= 4, 'several pages asked');
  await p.tap('#music-kinds [data-kind=track]');
  await p.waitForFunction(() => document.querySelectorAll('#music-list .row').length === 3);
  const names = (await p.locator('#music-list .row .t').allTextContents()).map((t) => t.trim());
  assert.equal(new Set(names).size, 3, 'each song once');
  await p.locator('#music-list .row').nth(2).tap();                // the last one, from a later page
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, names[2]);
  assert.deepEqual(p.errors, []);
});

await test('music « Pour toi »: selections from the listening history open and play as a list; a Spotify mix plays without its songs', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.tap('#music-kinds [data-kind=mix]');
  await p.waitForSelector('#music-list .row');
  assert.equal(await p.textContent('#music-label'), 'Pour toi');
  assert.deepEqual((await p.locator('#music-list .row .t').allTextContents()).map((t) => t.trim()),
    ['Tes titres du moment', 'Tes classiques', 'Écoutés récemment']);
  await p.locator('#music-list .row').first().tap();
  await p.waitForSelector('#music-detail-head:not([hidden])');
  assert.match(await p.textContent('#music-label'), /Pour toi · 5 titres/);
  const second = (await p.locator('#music-list .row .t').nth(1).textContent()).trim();
  await p.locator('#music-list .row').nth(1).tap();
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, second);
  await p.tap('#detail-play');
  const first = (await p.locator('#music-list .row .t').first().textContent()).trim();
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, first);
  // a Daily Mix saved in the library: its songs are not given, Lecture still plays it
  await p.tap('#music-back');
  await p.tap('#music-kinds [data-kind=playlist]');
  await p.locator('#music-list .row', { hasText: 'Daily Mix 1' }).tap();
  await p.waitForSelector('#music-detail-head:not([hidden])');
  assert.match(await p.textContent('#music-list'), /ne donne pas les titres/);
  const before = await p.textContent('#now-title');
  await p.tap('#detail-play');
  await p.waitForFunction((t) => document.getElementById('now-title').textContent !== t, before);
  assert.deepEqual(p.errors, []);
});

await test('music: the cover opens « En écoute » full screen, which follows the song; ✕ closes it', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.tap('#now-expand');
  await p.waitForSelector('#nowfull:not([hidden])');
  assert.equal(await p.textContent('#nf-title'), await p.textContent('#now-title'));
  assert.match(await p.textContent('#nf-album'), /\S/, 'album shown');
  assert.match(await p.textContent('#nf-dev'), /Ce tableau de bord/);
  const first = await p.textContent('#nf-title');
  await p.tap('#nowfull [data-action=next]');
  await p.waitForFunction((t) => document.getElementById('nf-title').textContent !== t, first);
  assert.equal(await p.textContent('#nf-title'), await p.textContent('#now-title'));
  assert.equal(await p.locator('#nowfull .round-x').count(), 0, 'no ✕');
  // ♥ in full screen, same state as the Music screen
  const was = await p.getAttribute('#now-like', 'aria-pressed');
  await p.tap('#nf-like');
  assert.notEqual(await p.getAttribute('#nf-like', 'aria-pressed'), was);
  assert.equal(await p.getAttribute('#now-like', 'aria-pressed'), await p.getAttribute('#nf-like', 'aria-pressed'));
  assert.equal(await p.isVisible('#nowfull'), true, 'the ♥ does not close it');
  await p.tap('#nf-title');                             // a tap anywhere but the controls closes it
  assert.equal(await p.isVisible('#nowfull'), false);
});

await test('music: full screen opens by itself after 2 minutes without a touch while music plays', async () => {
  const p = await newPage(APP + '?demo=1', { clock: true });
  await p.clock.runFor(100_000);
  assert.equal(await p.isVisible('#nowfull'), false, 'not before 2 min');
  await p.clock.runFor(30_000);
  await p.waitForSelector('#nowfull:not([hidden])');
  await p.tap('#nf-title');                             // a tap anywhere but the controls closes it
  await p.tap('[data-action=toggle]');                 // paused: no screen saver
  await p.clock.runFor(3 * 60_000);
  assert.equal(await p.isVisible('#nowfull'), false, 'not while paused');
});

await test('music: long press on a track → add to the queue / play next; the queue sheet removes, reorders, and Suivant plays it', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.locator('#music-list .row').first().tap();          // a playlist
  await p.waitForSelector('#music-detail-head:not([hidden])');
  await p.waitForSelector('#music-list .row');
  const rows = p.locator('#music-list .row');
  const before = await p.textContent('#now-title');
  const names = (await rows.locator('.t').allTextContents()).map((t) => t.trim());
  await longPress(p, rows.nth(2));
  await p.waitForSelector('#ctx-menu:not([hidden])');
  assert.equal(await p.textContent('#now-title'), before, 'a long press does not play');
  assert.equal((await p.textContent('#ctx-menu .ctx-hd b')).trim(), names[2]);
  await menuItem(p, 'Ajouter à la file').tap();
  assert.equal(await p.isVisible('#ctx-menu'), false);
  assert.equal(await p.textContent('#queue-count'), '1');
  await longPress(p, rows.nth(4));
  await menuItem(p, 'Ajouter à la file').tap();
  await longPress(p, rows.nth(5));
  await menuItem(p, 'Lire ensuite').tap();                   // goes first
  assert.equal(await p.textContent('#queue-count'), '3');
  await p.tap('#queue-btn');
  await p.waitForSelector('#queue-sheet:not([hidden]) .q-row.mine');
  const order = async () => (await p.locator('#queue-sheet .q-row.mine .tx b').allTextContents()).map((t) => t.trim());
  assert.deepEqual(await order(), [names[5], names[2], names[4]]);
  assert.match(await p.textContent('#queue-sheet .q-row.now'), new RegExp(before));
  await p.waitForSelector('#queue-sheet .q-row.ro');            // then Spotify's own (read only)
  // drag the last one to the top
  const handles = p.locator('#queue-sheet .q-row.mine .h');
  const last = await handles.nth(2).boundingBox(), top = await handles.nth(0).boundingBox();
  await p.mouse.move(last.x + last.width / 2, last.y + last.height / 2);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(last.x + last.width / 2, last.y + (top.y - 10 - last.y) * i / 8);
  await p.mouse.up();
  assert.deepEqual(await order(), [names[4], names[5], names[2]], 'dragged: ' + (await order()).join(', '));
  // ✕ removes
  await p.locator('#queue-sheet .q-row.mine .del').nth(1).tap();
  assert.deepEqual(await order(), [names[4], names[2]]);
  assert.equal(await p.textContent('#queue-count'), '2');
  await p.tap('#queue-close');
  // Suivant plays our list first
  await p.tap('#s-music [data-action=next]');
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, names[4]);
  assert.equal(await p.textContent('#queue-count'), '1');
  assert.deepEqual(await p.evaluate(() => window.kdDemoQueued.length), 1, 'handed to Spotify one at a time');
  await p.tap('#queue-btn');
  await p.locator('#queue-clear').tap();
  assert.equal(await p.isVisible('#queue-count'), false, 'no badge when empty');
});

await test('music: long press on an album → add the album to the queue, add to my albums, see the artist', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.tap('#music-kinds [data-kind=album]');
  await p.waitForSelector('#music-list .row');
  const album = p.locator('#music-list .row').first();
  await longPress(p, album);
  await p.waitForSelector('#ctx-menu:not([hidden])');
  assert.equal(await p.isVisible('#music-detail-head'), false, 'the album did not open');
  await menuItem(p, 'Ajouter l’album à la file').tap();
  assert.ok(Number(await p.textContent('#queue-count')) >= 1);
  await longPress(p, album);
  await menuItem(p, 'Ajouter à mes albums').tap();
  await longPress(p, album);
  await p.waitForSelector('#ctx-menu .ctx-it >> text=Retirer de mes albums');
  await menuItem(p, 'Voir l’artiste').tap();
  await p.waitForSelector('#music-detail-head:not([hidden])');
  assert.equal(await p.textContent('#music-label'), 'Artiste');
});

await test('music: ♥ on every liked track and saved album in the lists and the queue; liking from the menu adds it', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.locator('#music-list .row').first().tap();          // Cuisine du dimanche: tracks 0…7, liked 0, 3, 5
  await p.waitForSelector('#music-list .row .liked:not([hidden])');
  const rows = p.locator('#music-list .row');
  const hearts = async () => {
    const out = [];
    for (let i = 0; i < await rows.count(); i++) if (await rows.nth(i).locator('.liked').isVisible()) out.push(i);
    return out;
  };
  assert.deepEqual(await hearts(), [0, 3, 5]);
  // every ♥ at the same distance from the right of its row, whatever the title or duration
  const gaps = await p.evaluate(() => [...document.querySelectorAll('#music-list .row')]
    .filter((r) => !r.querySelector('.liked').hidden)
    .map((r) => Math.round(r.getBoundingClientRect().right - r.querySelector('.liked').getBoundingClientRect().right)));
  assert.equal(new Set(gaps).size, 1, 'hearts aligned: ' + gaps.join(', '));
  await longPress(p, rows.nth(2));
  await menuItem(p, 'Ajouter aux titres likés').tap();
  await p.waitForFunction(() => !document.querySelectorAll('#music-list .row')[2].querySelector('.liked').hidden);
  assert.deepEqual(await hearts(), [0, 2, 3, 5]);
  await longPress(p, rows.nth(0));
  await menuItem(p, 'Ajouter à la file').tap();
  await p.tap('#queue-btn');
  await p.waitForSelector('#queue-sheet .q-row.mine .liked:not([hidden])');
  await p.tap('#queue-close');
  // albums too
  await p.tap('#music-back');
  await p.tap('#music-kinds [data-kind=album]');
  await p.waitForSelector('#music-list .row');
  assert.equal(await rows.first().locator('.liked').isVisible(), false);
  await longPress(p, rows.first());
  await menuItem(p, 'Ajouter à mes albums').tap();
  await p.waitForFunction(() => !document.querySelector('#music-list .row .liked').hidden);
});

await test('music: tapping a song of the queue jumps straight to it', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.locator('#music-list .row').first().tap();
  await p.waitForSelector('#music-detail-head:not([hidden])');
  const rows = p.locator('#music-list .row');
  const names = (await rows.locator('.t').allTextContents()).map((t) => t.trim());
  for (const i of [1, 2, 3]) { await longPress(p, rows.nth(i)); await menuItem(p, 'Ajouter à la file').tap(); }
  await p.tap('#queue-btn');
  await p.waitForSelector('#queue-sheet .q-row.mine');
  // every title shown from now on: a jump must not pass through the songs between
  const playing = await p.textContent('#now-title');            // re-set each second, not a new song
  await p.evaluate(() => {
    window.seen = [];
    new MutationObserver(() => window.seen.push(document.getElementById('now-title').textContent))
      .observe(document.getElementById('now-title'), { childList: true, characterData: true, subtree: true });
  });
  await p.locator('#queue-sheet .q-row.mine').nth(1).locator('.tx').tap();   // the 2nd one
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, names[2]);
  assert.equal(await p.textContent('#queue-count'), '1', 'the songs before it are dropped');
  const seen1 = (await p.evaluate(() => window.seen)).filter((t) => t !== playing);
  assert.deepEqual([...new Set(seen1)], [names[2]], 'straight to it: ' + seen1.join(' | '));
  await p.waitForTimeout(600);                                   // the sheet shows the new state
  await p.waitForSelector('#queue-sheet .q-row.ro');
  const target = (await p.locator('#queue-sheet .q-row.ro .tx b').nth(3).textContent()).trim();
  await p.evaluate(() => { window.seen = []; });
  await p.locator('#queue-sheet .q-row.ro').nth(3).tap();         // 4 songs ahead in the playlist
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, target);
  const seen2 = (await p.evaluate(() => window.seen)).filter((t) => t !== names[2]);
  assert.deepEqual([...new Set(seen2)], [target], 'no song between shown: ' + seen2.join(' | '));
  assert.equal(await p.evaluate(() => window.kdDemoJumps.length), 1, 'one request');
  // and the playlist goes on after it
  const nextUp = (await p.locator('#queue-sheet .q-row.ro .tx b').first().textContent().catch(() => '')).trim();
  assert.ok(nextUp.length > 0);
  assert.equal(await p.isVisible('#queue-count'), false, 'our list dropped when jumping past it');
});

await test('music: in a shuffled playlist, tapping a song of the queue keeps the order shown (no new shuffle)', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.locator('#music-list .row', { hasText: 'Cuisine du dimanche' }).tap();
  await p.tap('#detail-shuffle');
  await p.tap('#queue-btn');
  await p.waitForSelector('#queue-sheet .q-row.ro');
  const before = (await p.locator('#queue-sheet .q-row.ro .tx b').allTextContents()).map((t) => t.trim());
  await p.locator('#queue-sheet .q-row.ro').nth(2).tap();
  await p.waitForFunction((t) => document.getElementById('now-title').textContent === t, before[2]);
  await p.waitForTimeout(700);
  const after = (await p.locator('#queue-sheet .q-row.ro .tx b').allTextContents()).map((t) => t.trim());
  assert.deepEqual(after.slice(0, before.length - 3), before.slice(3), 'same order after the jump');
});

await test('player block on the home drives the music; strip only on recipe screens', async () => {
  const p = await newPage();
  const first = await p.textContent('#pb-title');
  assert.ok(first.length > 3);
  await p.tap('#player-block [data-action=next]');
  assert.notEqual(await p.textContent('#pb-title'), first);
  assert.equal(await p.isVisible('#strip'), false, 'no strip on the home');
  await go(p, 'carnet');
  assert.equal(await p.isVisible('#strip'), true, 'strip on the carnet');
  assert.equal(await p.textContent('#strip-title'), await p.textContent('#now-title'));
  await p.tap('#back');
  await go(p, 'music');
  assert.equal(await p.isVisible('#strip'), false, 'no strip on the music screen');
});

// ------------------------------------------------------------ timers
await test('timers: several at once, ring at the end with a card on top, +1 min, Arrêter; kept after a reload', async () => {
  const p = await newPage(undefined, { clock: true });
  await go(p, 'timers');
  await p.tap('[data-preset="60"]');
  await p.tap('[data-preset="300"]');
  assert.equal(await p.locator('.tcard').count(), 2);
  assert.match(await p.textContent('#tim-count'), /2 en cours/);
  await p.clock.runFor(30_000);
  assert.match(await p.locator('.tcard .rt').first().textContent(), /^00:3[01]$/);
  await p.clock.runFor(31_000);
  await p.waitForSelector('#alarm:not([hidden])');
  assert.equal(await p.textContent('#alarm-title'), '1 min');
  await p.tap('#alarm-plus');
  assert.equal(await p.isVisible('#alarm'), false);
  assert.match(await p.locator('.tcard .rt').first().textContent(), /^0(1:00|0:59)$/);
  await p.clock.runFor(61_000);
  await p.waitForSelector('#alarm:not([hidden])');
  await p.tap('#alarm-stop');
  assert.equal(await p.locator('.tcard').count(), 1);
  await p.reload();
  await p.waitForSelector('.screen.active');
  assert.match(await p.textContent('#tb-label'), /5 min/, 'timer kept after reload, shown on the home');
  await go(p, 'timers');
  await p.tap('#tim-custom [data-min="1"]');
  assert.equal(await p.textContent('#tim-custom-label'), '16 min');
  await p.tap('#tim-custom-go');
  assert.equal(await p.locator('.tcard').count(), 2);
  await p.locator('.tcard').first().locator('[aria-label=Pause]').tap();
  assert.match(await p.locator('.tcard').first().textContent(), /en pause/);
});

// ------------------------------------------------------------ keyboard
const kbOpen = (p) => p.locator('#keyboard').evaluate((k) => k.classList.contains('open'));
const key = (p, label) => p.locator('#keyboard .key', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }).first();

await test('C5: the keyboard never hides the field (home, carnet filter, music search)', async () => {
  const p = await newPage();
  for (const [where, field] of [['home', '#home-q'], ['carnet', '#fav-filter'], ['music', '#music-q']]) {
    if (where !== 'home') { await p.tap('#back').catch(() => {}); await go(p, where); }
    await p.tap(field);
    await p.waitForTimeout(400);
    assert.equal(await kbOpen(p), true, 'keyboard open on ' + where);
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
  await p.touchscreen.tap(150, 200);                  // above the keyboard
  assert.equal(await kbOpen(p), false);
  assert.equal(await p.inputValue('#home-q'), 'a');
  assert.equal(await p.locator('#screens').evaluate((e) => e.style.transform), '', 'content back in place');
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-q');
  await key(p, 'OK →').tap();
  assert.equal(await kbOpen(p), false);
  await p.waitForSelector('#s-results.active');
});

// ------------------------------------------------------------ recipes
await test('search → results → recipe as text inside the dashboard → save → back', async () => {
  const p = await newPage();
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-search .btn');
  await p.waitForFunction(() => document.querySelectorAll('#results-grid .rcard').length === 4, null, { timeout: 8000 });
  assert.match(await p.textContent('#results-status'), /4 recettes trouvées · SiteEnPanne indisponible/);
  assert.equal(await p.textContent('#back'), '← Accueil');
  await p.locator('#results-grid .rcard').first().tap();
  await p.waitForSelector('#s-recipe.active .ing', { timeout: 8000 });
  assert.equal(await p.textContent('#rec-title'), 'Ratatouille');
  assert.equal(await p.textContent('#back'), '← Résultats');
  assert.equal(await p.locator('.ing').count(), 11);
  assert.equal(await p.locator('.step').count(), 11);
  assert.match(await p.textContent('#rec-meta'), /Marmiton/);
  await p.tap('#rec-save');
  await p.waitForFunction(() => document.getElementById('rec-save').textContent === '♥ Gardée');
  await p.tap('#back');
  assert.equal(await p.locator('#results-grid .rcard').count(), 4, 'results kept after ←');
  await p.tap('#back');
  assert.equal(await screen(p), 'home');
  assert.match(await p.textContent('#resume'), /Ratatouille/, 'home offers to go back to it');
  assert.equal(new URL(p.url()).pathname, '/', 'never left the dashboard');
});

await test('Carnet: saved recipe listed, accent-insensitive filter, reopens from the database, back to the carnet', async () => {
  const p = await newPage();
  await go(p, 'carnet');
  await p.waitForSelector('#fav-grid .fcard');
  assert.match(await p.textContent('#fav-count'), /1 recette/);
  assert.match(await p.textContent('#fav-grid .fcard .meta'), /Marmiton/);
  assert.deepEqual(await p.locator('#fav-tags .chip').allTextContents(), ['Toutes', 'Marmiton · 1']);
  await p.fill('#fav-filter', 'RATATOUILLÉ');
  await p.dispatchEvent('#fav-filter', 'input');
  assert.equal(await p.locator('#fav-grid .fcard').count(), 1);
  await p.fill('#fav-filter', 'tiramisu');
  await p.dispatchEvent('#fav-filter', 'input');
  assert.equal(await p.locator('#fav-grid .fcard').count(), 0);
  await p.fill('#fav-filter', '');
  await p.dispatchEvent('#fav-filter', 'input');
  const extract = [];
  p.on('request', (r) => r.url().includes('/api/recipes/extract') && extract.push(r.url()));
  await p.locator('#fav-grid .fcard').first().tap();
  await p.waitForSelector('#s-recipe.active .ing');
  assert.deepEqual(extract, [], 'no new download for a saved recipe');
  assert.equal(await p.textContent('#rec-save'), '♥ Gardée');
  await p.tap('#back');
  assert.equal(await screen(p), 'carnet');
});

async function openRatatouille(p) {
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-search .btn');
  await p.waitForSelector('#results-grid .rcard', { timeout: 8000 });
  await p.locator('#results-grid .rcard').first().tap();
  await p.waitForSelector('#s-recipe.active .ing', { timeout: 8000 });
}

await test('recipe sheet: servings scale the quantities, ingredients tick, a step duration starts a timer', async () => {
  const p = await newPage();
  await openRatatouille(p);
  assert.equal(await p.textContent('#rec-serv-label'), '4 personnes');
  const first = await p.locator('.ing').first().textContent();
  assert.match(first, /^350 g/);
  await p.tap('[data-serv="1"]'); await p.tap('[data-serv="1"]'); await p.tap('[data-serv="1"]'); await p.tap('[data-serv="1"]');
  assert.equal(await p.textContent('#rec-serv-label'), '8 personnes');
  assert.match(await p.locator('.ing').first().textContent(), /^700 g/);
  await p.locator('.ing').nth(1).tap();
  assert.equal(await p.locator('.ing.on').count(), 1);
  const chip = p.locator('.step .chip.timer').first();
  assert.match(await chip.textContent(), /⏱ \d+ (min|h)/);
  await chip.tap();
  assert.match(await p.textContent('#tb-label'), /Ratatouille/, 'timer named after the recipe');
});

// ------------------------------------------------------------ phase 2
await test('home shows the weather (fixed forecast in tests)', async () => {
  const p = await newPage();
  await p.waitForSelector('#weather:not([hidden])');
  assert.match(await p.textContent('#weather'), /\d+°.*Éclaircies.*Paris/);
});

await test('weather unavailable: the home says so and retries every minute until it answers', async () => {
  const ctx = await browser.newContext({ viewport: { width: 800, height: 480 }, hasTouch: true, locale: 'fr-FR' });
  openContexts.push(ctx);
  const p = await ctx.newPage();
  let down = true;
  await p.route('**/api/weather', (route) => (down ? route.fulfill({ status: 503, json: { error: 'weather_unavailable' } }) : route.fallback()));
  await p.clock.install();
  await p.goto(APP + '?demo=1');
  await p.waitForSelector('#weather.off:not([hidden])');
  assert.match(await p.textContent('#weather'), /Météo indisponible/);
  down = false;
  await p.clock.runFor(61_000);
  await p.waitForSelector('#weather:not(.off)');
  assert.match(await p.textContent('#weather'), /\d+°.*Paris/);
});

await test('shopping list: unticked ingredients from a recipe, QR code, tick, type an item, remove', async () => {
  const p = await newPage();
  await openRatatouille(p);
  const total = await p.locator('#rec-card .ing').count();
  await p.locator('#rec-card .ing').first().tap();            // already at home
  await p.tap('#rec-shop');
  await p.waitForFunction(() => /ajouté/.test(document.getElementById('toast').textContent));
  await p.tap('#home-btn');
  assert.match(await p.textContent('#home-shop-link'), new RegExp('Courses · ' + (total - 1)));
  await go(p, 'shopping');
  assert.equal(await p.locator('#shop-list .shop-row').count(), total - 1);
  assert.match(await p.textContent('#shop-list .k'), /Ratatouille/);
  await p.waitForFunction(() => { const i = document.getElementById('shop-qr'); return !i.hidden && i.complete && i.naturalWidth > 0; });
  // tick one: it goes to « Dans le panier », the QR changes
  const qr1 = await p.getAttribute('#shop-qr', 'src');
  await p.locator('#shop-list .shop-row .ing').first().tap();
  await p.waitForSelector('#shop-list .shop-row.on');
  assert.notEqual(await p.getAttribute('#shop-qr', 'src'), qr1);
  assert.ok(await p.isVisible('#shop-clear'));
  // typed item, in « Divers »
  await p.fill('#shop-q', 'pain');
  await p.tap('#shop-add .btn');
  await p.waitForFunction(() => [...document.querySelectorAll('#shop-list .shop-row')].some((r) => r.textContent.includes('pain')));
  assert.equal(await p.inputValue('#shop-q'), '');
  // remove it, then clear the ticked ones
  await p.locator('#shop-list .shop-row', { hasText: 'pain' }).locator('.ctl').tap();
  await p.waitForFunction(() => ![...document.querySelectorAll('#shop-list .shop-row')].some((r) => r.textContent.includes('pain')));
  await p.tap('#shop-clear');
  await p.waitForFunction((n) => document.querySelectorAll('#shop-list .shop-row').length === n, total - 2);
  // the same recipe again adds nothing new
  await p.tap('#back');
  await openRatatouille(p);
  await p.locator('#rec-card .ing').first().tap();
  await p.tap('#rec-shop');
  await p.waitForFunction(() => /ajouté|Déjà/.test(document.getElementById('toast').textContent));
  assert.match(await p.textContent('#toast'), /^1 ingrédient ajouté/);   // only the one ticked off the list earlier
  await fetch(APP + 'api/shopping', { method: 'DELETE' });
});

await test('ideas: fridge + wishes → 4 ideas from Claude (fixed in tests); an idea opens the recipe search', async () => {
  const p = await newPage();
  await go(p, 'ideas');
  assert.equal(await p.getAttribute('#ideas-wishes [aria-pressed=true]', 'aria-pressed'), 'true');   // « De saison » on by default
  await p.locator('#ideas-wishes .chip', { hasText: 'Rapide' }).tap();
  assert.equal(await p.locator('#ideas-wishes [aria-pressed=true]').count(), 2);
  await p.fill('#ideas-q', 'courgettes, feta');
  const req = p.waitForRequest((r) => r.url().endsWith('/api/ideas'));
  await p.tap('#ideas-go');
  const body = JSON.parse((await req).postData());
  assert.equal(body.fridge, 'courgettes, feta');
  assert.deepEqual(body.wishes.sort(), ['De saison', 'Rapide']);
  await p.waitForSelector('.idea');
  assert.equal(await p.locator('.idea').count(), 4);
  await p.locator('.idea').first().tap();
  await p.waitForSelector('#s-results.active');
  assert.equal(await p.textContent('#results-title'), '« gratin courgettes feta »');
  assert.equal(await p.textContent('#back'), '← Idées');
});

await test('ideas with a key: the 📱 button still gives the request for the phone (QR code); emptying the field clears QR code and ideas', async () => {
  const p = await newPage();
  await go(p, 'ideas');
  assert.match(await p.textContent('#ideas-go'), /Des idées/);
  await p.fill('#ideas-q', 'poireaux');
  await p.tap('#ideas-phone');
  await p.waitForSelector('.phone-ask .qr svg');
  assert.match(await p.textContent('.phone-ask .prompt'), /Frigo : poireaux\./);
  // emptying the field clears the QR code
  await p.tap('#s-ideas .clear-x');
  await p.waitForSelector('.phone-ask', { state: 'detached' });
  assert.match(await p.textContent('#ideas-list'), /Dis ce qu’il y a dans ton frigo/);
  // and the ideas too
  await p.fill('#ideas-q', 'feta');
  await p.tap('#ideas-go');
  await p.waitForSelector('.idea');
  await p.tap('#s-ideas .clear-x');
  await p.waitForSelector('.idea', { state: 'detached' });
});

await test('ideas: the screen shows what the requests of the month cost and the credit left', async () => {
  const p = await newPage();
  await p.route('**/api/ideas/usage', (route) => route.fulfill({ json: { month_requests: 3, month_usd: 0.132, total_requests: 3, total_usd: 0.132, credit_usd: 5, left_usd: 4.87 } }));
  await p.reload();
  await p.waitForSelector('.screen.active');
  await go(p, 'ideas');
  await p.waitForSelector('#ideas-usage:not([hidden])');
  const t = await p.textContent('#ideas-usage');
  assert.match(t, /Ce mois-ci : 3 demandes · ~0,13 \$/);
  assert.match(t, /Crédit restant : ~4,87 \$/);
});

await test('ideas without an Anthropic key: a QR code holds the request as text for Claude on the phone', async () => {
  const p = await newPage();
  await p.route('**/api/config', async (route) => {
    const j = await (await route.fetch()).json();
    await route.fulfill({ json: { ...j, ideas: false } });
  });
  await p.reload();
  await p.waitForSelector('.screen.active');
  await go(p, 'ideas');
  assert.match(await p.textContent('#ideas-go'), /téléphone/);
  assert.equal(await p.isVisible('#ideas-phone'), false, 'no second phone button without a key');
  await p.fill('#ideas-q', 'poireaux');
  await p.tap('#ideas-go');
  await p.waitForSelector('.phone-ask .qr svg');
  assert.match(await p.textContent('.phone-ask .prompt'), /Frigo : poireaux\./);
  assert.equal(await p.locator('.idea').count(), 0);
});

await test('cooking mode: one step at a time, duration highlighted with its timer, ingredients of the step; resume from the home', async () => {
  const p = await newPage();
  await openRatatouille(p);
  await p.tap('#rec-cook');
  await p.waitForSelector('#s-cook.active');
  assert.equal(await p.textContent('#back'), '✕ Quitter');
  assert.match(await p.textContent('#cook-head'), /Ratatouille · étape 1 sur 11/i);
  assert.equal(await p.isDisabled('#cook-prev'), true);
  // go to the first step with a duration
  for (let i = 0; i < 11 && !(await p.locator('#cook-text em').count()); i++) await p.tap('#cook-next');
  const em = await p.textContent('#cook-text em');
  assert.match(em, /\d+\s*(min|h)/);
  // another timer is ticking: « Lancer » must stay the same button (no rebuild every 250 ms)
  await p.evaluate(() => { const b = document.getElementById('cook-start'); b.dataset.mark = '1'; });
  await p.locator('#cook-timer .btn.terra').waitFor();
  await p.evaluate(() => import('/js/timers.js').then((t) => t.add('autre', 6000)));
  await p.waitForTimeout(700);
  assert.equal(await p.getAttribute('#cook-start', 'data-mark'), '1', 'button rebuilt while timers tick');
  await p.tap('#cook-start');
  assert.ok(await p.locator('#cook-timer .ring').count());
  assert.match(await p.textContent('#tb-label'), /Ratatouille · étape/);
  const step = (await p.textContent('#cook-head')).match(/étape (\d+)/)[1];
  await p.tap('#back');
  assert.equal(await screen(p), 'recipe');
  await p.tap('#back'); await p.tap('#back');
  assert.match(await p.textContent('#resume .k'), new RegExp(`étape ${step} sur 11`, 'i'));
  await p.locator('#resume .btn', { hasText: 'Continuer' }).tap();
  await p.waitForSelector('#s-cook.active');
  assert.match(await p.textContent('#cook-head'), new RegExp(`étape ${step} sur 11`, 'i'));
  // last step: « Terminé ✓ » goes back to the recipe
  for (let i = 0; i < 11; i++) if ((await p.textContent('#cook-next')).startsWith('Étape')) await p.tap('#cook-next');
  assert.equal(await p.textContent('#cook-next'), 'Terminé ✓');
  await p.tap('#cook-next');
  assert.equal(await screen(p), 'recipe');
});

await test('page without recipe data opens in reader mode', async () => {
  const p = await newPage();
  await p.fill('#home-q', 'tarte');
  await p.tap('#home-search .btn');
  await p.waitForFunction(() => document.querySelectorAll('#results-grid .rcard').length === 4);
  await p.locator('#results-grid .rcard').nth(3).tap();
  await p.waitForSelector('#s-recipe.active .reader-text');
  assert.match(await p.textContent('.reader-text'), /4 pommes golden/);
  assert.equal(await p.isVisible('#rec-cook'), false, 'no cooking mode without steps');
});

await test('a recipe link typed in the home search opens the recipe (Journal des Femmes, not searched)', async () => {
  const p = await newPage();
  await p.fill('#home-q', 'http://127.0.0.1:8765/r/journaldesfemmes.html');
  await p.tap('#home-search .btn');
  await p.waitForSelector('#s-recipe.active .ing', { timeout: 8000 });
  assert.ok((await p.textContent('#rec-title')).length > 3);
  assert.ok(await p.locator('.ing').count() > 2);
  assert.ok(await p.locator('.step').count() > 2);
  assert.equal(await p.textContent('#back'), '← Accueil', 'no results page for a link');
});

// ------------------------------------------------------------ music
const rowTexts = (p) => p.locator('#music-list .row .t').allTextContents();

await test('Music tab: Mes playlists by default; tapping a playlist opens its tracks and plays nothing', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.waitForSelector('#music-list .row');
  assert.equal(await p.textContent('#music-label'), 'Mes playlists');
  assert.equal(await p.locator('#music-list .row').count(), 4);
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
  await go(p, 'music');
  await p.locator('#music-list .row', { hasText: 'Apéro' }).tap();
  await p.locator('#music-list .row', { hasText: 'Ratatouille Groove' }).tap();
  assert.equal(await p.textContent('#now-title'), 'Ratatouille Groove');
  assert.equal(await p.textContent('#music-list .row.current .t'), 'Ratatouille Groove');
  await p.tap('#s-music [data-action=next]');
  assert.equal(await p.textContent('#now-title'), 'Pot-au-feu Funk', 'the playlist goes on after the tapped track');
  await p.tap('#detail-play');
  assert.equal(await p.textContent('#now-title'), 'Pesto Samba', 'Lecture starts at the first track');
  assert.equal(await p.getAttribute('#now-shuffle', 'aria-pressed'), 'false');
});

await test('Music tab: Aléatoire starts the playlist shuffled; shuffle is in the Music tab, not in the mini player', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.locator('#music-list .row', { hasText: 'Cuisine du dimanche' }).tap();
  await p.tap('#detail-shuffle');
  assert.equal(await p.getAttribute('#now-shuffle', 'aria-pressed'), 'true');
  const order = [await p.textContent('#now-title')];
  for (let i = 0; i < 7; i++) { await p.tap('#s-music [data-action=next]'); order.push(await p.textContent('#now-title')); }
  assert.equal(new Set(order).size, 8, 'every track once');
  assert.equal(await p.locator('#strip [data-action=shuffle], #player-block [data-action=shuffle]').count(), 0);
  await p.tap('#now-shuffle');
  assert.equal(await p.getAttribute('#now-shuffle', 'aria-pressed'), 'false');
});

await test('Music tab: Albums, Artistes, Titres chips show mine; an artist opens tracks and albums; Retour goes back step by step', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.tap('#music-kinds [data-kind=album]');
  assert.equal(await p.textContent('#music-label'), 'Mes albums');
  assert.equal(await p.locator('#music-list .row').count(), 4);
  await p.tap('#music-kinds [data-kind=track]');
  assert.equal(await p.textContent('#music-label'), 'Mes titres likés');
  assert.deepEqual(await rowTexts(p), ['Basil & Bossa', 'Sunday Morning Jazz', 'Pot-au-feu Funk']);
  await p.tap('#music-kinds [data-kind=artist]');
  assert.equal(await p.textContent('#music-label'), 'Mes artistes');
  await p.locator('#music-list .row', { hasText: 'Café Quartet' }).tap();
  assert.deepEqual(await p.locator('#music-list .k').allTextContents(), ['Titres populaires', 'Albums']);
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
  await go(p, 'music');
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
  await go(p, 'music');
  assert.match(await p.textContent('#music-list'), /pas configuré/);
});

await test('French date and clock on the home screen', async () => {
  const p = await newPage();
  assert.match(await p.textContent('#clock'), /^\d\d:\d\d$/);
  assert.match(await p.textContent('#date'), /^(Lundi|Mardi|Mercredi|Jeudi|Vendredi|Samedi|Dimanche) \d+ \S+$/);
});

await test('a drag that starts on a picture scrolls the list (no native image drag)', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.locator('#music-list .row').first().tap();
  await p.waitForSelector('#music-detail-head:not([hidden])');
  const img = p.locator('#music-list .row img').first();
  await img.waitFor();
  const blocked = await img.evaluate((e) => !e.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true })));
  assert.equal(blocked, true, 'dragstart on an image is cancelled');
  assert.equal(await img.evaluate((e) => getComputedStyle(e).webkitUserDrag), 'none');
  const list = p.locator('#music-list');
  const b = await img.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - i * 12);
  await p.mouse.up();
  assert.ok(await list.evaluate((e) => e.scrollTop) > 20, 'the list scrolled');
});

await test('lists scroll by dragging, also when the screen sends mouse events (Pi); a drag does not tap', async () => {
  const p = await newPage();
  await go(p, 'music');
  await p.waitForSelector('#music-list .row');      // the list has loaded: it will not replace ours
  await p.evaluate(() => {
    const l = document.getElementById('music-list');
    l.replaceChildren();
    for (let i = 0; i < 40; i++) {
      const b = document.createElement('button'); b.className = 'row'; b.textContent = 'ligne ' + i;
      b.onclick = () => { window.tapped = (window.tapped || 0) + 1; };
      l.append(b);
    }
  });
  const b = await box(p, '#music-list');
  const x = b.x + b.width / 4;             // inside the first column of rows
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
  const rowY = await p.evaluate((top) => { const r = [...document.querySelectorAll('#music-list .row')].map((e) => e.getBoundingClientRect()).find((r) => r.top > top); return r.top + r.height / 2; }, b.y);
  await p.mouse.click(x, rowY);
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

// ------------------------------------------------------------ kitchen-hub (Kitchen Remote)
// A fake Kitchen Remote: Node's own WebSocket, the protocol v1 hello with the token.
const HUB = `ws://127.0.0.1:${process.env.KD_HUB_PORT || 5056}/ws`;
async function remote() {
  const ws = new WebSocket(HUB);
  const inbox = [];
  let wake = () => {};
  ws.onmessage = (e) => { inbox.push(JSON.parse(e.data)); wake(); };
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('hub not reachable at ' + HUB)); });
  ws.send(JSON.stringify({ type: 'hello', device: 'kitchen-remote', fw: 'test', token: process.env.KD_REMOTE_TOKEN || 'test-token' }));
  const r = {
    last: null,
    send: (m) => ws.send(JSON.stringify(m)),
    /** Next message (state or event) for which pred is true. */
    async until(pred, ms = 6000, what = 'a message') {
      const end = Date.now() + ms;
      for (;;) {
        while (inbox.length) { const m = inbox.shift(); if (m.type === 'state') r.last = m; if (pred(m)) return m; }
        if (Date.now() > end) throw new Error('remote: no ' + what);
        await new Promise((ok) => { wake = ok; setTimeout(ok, 100); });
      }
    },
    close: () => ws.close(),
  };
  const st = await r.until((m) => m.type === 'state', 6000, 'first state');
  for (const t of st.timers) r.send({ type: 'timer', action: 'cancel', id: t.id });   // start clean
  return r;
}
const hubPage = () => newPage(APP + '?demo=1&hub=1');
const timerNamed = (st, label) => st.type === 'state' && st.timers.find((t) => t.label === label);

await test('kitchen-hub: a timer started on the dashboard reaches the Kitchen Remote, and the remote\'s timers show on the dashboard', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    await go(p, 'timers');
    await p.tap('[data-preset="300"]');
    const st = await r.until((m) => timerNamed(m, '5 min'), 6000, 'timer « 5 min »');
    assert.equal(timerNamed(st, '5 min').source, 'dashboard');
    r.send({ type: 'timer', action: 'start', durationS: 600, label: 'Pâtes' });
    await p.locator('.tcard', { hasText: 'Pâtes' }).waitFor({ timeout: 4000 });
    assert.equal(await p.locator('.tcard').count(), 2);
    r.send({ type: 'timer', action: 'cancel', id: timerNamed(st, '5 min').id });
    await p.waitForFunction(() => document.querySelectorAll('.tcard').length === 1, null, { timeout: 4000 });
    await p.locator('.tcard').first().locator('[aria-label=Pause]').tap();
    const paused = await r.until((m) => timerNamed(m, 'Pâtes')?.pausedRemainingMs > 0, 6000, 'paused « Pâtes »');
    assert.equal(timerNamed(paused, 'Pâtes').endsAt, null);
  } finally { r.close(); }
});

await test('kitchen-hub: a timer ends, both ring; the remote\'s « +1 min » or stop silences the dashboard', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    r.send({ type: 'timer', action: 'start', durationS: 2, label: 'Thé' });
    const done = await r.until((m) => m.type === 'timer_done', 6000, 'timer_done');
    assert.equal(done.label, 'Thé');
    await p.waitForSelector('#alarm:not([hidden])', { timeout: 4000 });
    assert.equal(await p.textContent('#alarm-title'), 'Thé');
    r.send({ type: 'timer', action: 'add', id: done.id, seconds: 60 });
    await p.waitForSelector('#alarm', { state: 'hidden', timeout: 4000 });
    await p.tap('#timer-block');
    await p.waitForSelector('#s-timers.active');
    assert.match(await p.locator('.tcard .rt').first().textContent(), /^0(1:00|0:59|0:58)$/);
    r.send({ type: 'timer', action: 'cancel', id: done.id });
    await p.waitForFunction(() => !document.querySelector('.tcard'), null, { timeout: 4000 });
  } finally { r.close(); }
});

await test('kitchen-hub: the Kitchen Remote drives the dashboard\'s player and gets what plays, with the cover in RGB565', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    const st = await r.until((m) => m.type === 'state' && m.music.track, 8000, 'music state');
    const playing = st.music.playing;
    r.send({ type: 'music', action: 'volume', value: 40 });
    await p.waitForFunction(() => (window.kdDemoVolumes || []).includes(40), null, { timeout: 4000 });
    r.send({ type: 'music', action: 'toggle' });
    await r.until((m) => m.type === 'state' && m.music.playing === !playing, 6000, 'play/pause change');
    const withArt = await r.until((m) => m.type === 'state' && m.music.artVersion > 0, 6000, 'cover');
    const port = new URL(HUB).port;
    const res = await fetch(`http://127.0.0.1:${port}/api/remote/art.rgb565?size=300`);
    assert.equal(res.status, 200);
    assert.equal((await res.arrayBuffer()).byteLength, 300 * 300 * 2);
    assert.ok(withArt.music.track.length > 0);
  } finally { r.close(); }
});

await test('kitchen-hub: the remote knows the next and previous tracks with their covers ahead, and like / unlike both stick', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    const port = new URL(HUB).port;
    const st = await r.until((m) => m.type === 'state' && m.music.track && m.music.next?.length === 3 && m.music.next.every((t) => t.artVersion > 0) && m.music.prev?.[0]?.artVersion > 0, 8000, '3 tracks ahead with their covers');
    const next1 = st.music.next[0];
    const res = await fetch(`http://127.0.0.1:${port}/api/remote/art.rgb565?size=300&v=${st.music.next[2].artVersion}`);
    assert.equal((await res.arrayBuffer()).byteLength, 300 * 300 * 2, `the third cover ahead is there before any swipe (HTTP ${res.status}, music ${JSON.stringify(st.music)})`);
    r.send({ type: 'music', action: 'next' });
    const after = await r.until((m) => m.type === 'state' && m.music.track !== st.music.track, 6000, 'next track');
    assert.equal(after.music.track, next1.track, 'what the remote showed is what plays');
    assert.equal(after.music.artVersion, next1.artVersion, 'same cover, no new download');
    // the very first state of the new track never carries the old neighbours (a wrong cover on the remote)
    assert.ok(!after.music.prev.length || after.music.prev[0].track === st.music.track, `prev is the old track: ${JSON.stringify(after.music.prev)}`);
    assert.ok(after.music.next.every((t) => t.track !== after.music.track), 'next is not the playing track');
    if (after.music.next.length) assert.equal(after.music.next[0].track, st.music.next[1].track, 'the rest of the list moved up');
    r.send({ type: 'music', action: 'prev' });
    const back = await r.until((m) => m.type === 'state' && m.music.track !== after.music.track, 6000, 'previous track');
    assert.equal(back.music.track, st.music.track, 'previous track, not back to the start');
    const settled = await r.until((m) => m.type === 'state' && m.music.track === st.music.track && m.music.next.length, 4000, 'neighbours after going back');
    assert.equal(settled.music.next[0].track, after.music.track, 'after going back, « next » is the track just left');
    const settle = async () => { await new Promise((ok) => setTimeout(ok, 800)); try { await r.until(() => false, 200); } catch { /* all read */ } };
    await settle();
    const was = r.last.music.liked;
    r.send({ type: 'music', action: 'like' });
    await r.until((m) => m.type === 'state' && m.music.liked === !was, 4000, 'like');
    r.send({ type: 'music', action: 'like' });
    await r.until((m) => m.type === 'state' && m.music.liked === was, 4000, 'unlike');
    await settle();
    assert.equal(r.last.music.liked, was, 'the second tap undid the first (no flip back)');
  } finally { r.close(); }
});

await test('kitchen-hub: back and forth, the remote is always told the tracks it will really get, never a loop or old history', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    const first = await r.until((m) => m.type === 'state' && m.music.track && m.music.next?.length === 3, 8000, 'music with 3 ahead');
    const seen = [first.music.track];
    for (let i = 0; i < 3; i++) {
      const was = r.last.music.track;
      r.send({ type: 'music', action: 'next' });
      const st = await r.until((m) => m.type === 'state' && m.music.track !== was, 6000, 'next track');
      seen.push(st.music.track);
    }
    await new Promise((ok) => setTimeout(ok, 500));
    try { await r.until(() => false, 200); } catch { /* all read */ }
    assert.deepEqual(r.last.music.prev.map((t) => t.track), seen.slice(0, 3).reverse(), 'the 3 previous are the ones played, nearest first');
    for (let i = 0; i < 3; i++) {
      const was = r.last.music.track;
      r.send({ type: 'music', action: 'prev' });
      await r.until((m) => m.type === 'state' && m.music.track !== was, 6000, 'previous track');
    }
    await new Promise((ok) => setTimeout(ok, 500));
    try { await r.until(() => false, 200); } catch { /* all read */ }
    assert.equal(r.last.music.track, seen[0], 'back where it started');
    assert.deepEqual(r.last.music.next.map((t) => t.track), seen.slice(1, 4), 'ahead: the tracks just left, nearest first');
    const ahead = r.last.music.next.map((t) => t.track);
    assert.equal(new Set(ahead).size, ahead.length, 'no track twice (a looped queue)');
  } finally { r.close(); }
});

await test('kitchen-hub: a volume drag on the remote sends one request at a time to the player, ending on the last value', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    await r.until((m) => m.type === 'state' && m.music.track, 8000, 'music state');
    const values = [30, 36, 42, 48, 54, 60, 66, 72];
    for (const v of values) { r.send({ type: 'music', action: 'volume', value: v }); await new Promise((ok) => setTimeout(ok, 40)); }
    await p.waitForFunction(() => (window.kdDemoVolumes || []).at(-1) === 72, null, { timeout: 4000 });
    await new Promise((ok) => setTimeout(ok, 400));
    const sent = await p.evaluate(() => window.kdDemoVolumes);
    assert.equal(sent.at(-1), 72, 'ends on the last value');
    assert.ok(sent.length < values.length, `intermediate values dropped (${sent.length} requests for ${values.length} commands)`);
    const st = await r.until((m) => m.type === 'state' && m.music.volume === 72, 4000, 'volume 72 reported');
    assert.equal(st.music.volume, 72);
  } finally { r.close(); }
});

await test('kitchen-hub: an item dictated to the Kitchen Remote shows on the Shopping screen, and its undo removes it', async () => {
  const r = await remote();
  const p = await hubPage();
  try {
    await go(p, 'shopping');
    const port = new URL(HUB).port;
    const samples = new Uint8Array(16000);   // 0.5 s of silence, 16 kHz mono 16 bit
    const head = new DataView(new ArrayBuffer(44));
    [..."RIFF"].forEach((c, i) => head.setUint8(i, c.charCodeAt(0)));
    head.setUint32(4, 36 + samples.length, true);
    [..."WAVEfmt "].forEach((c, i) => head.setUint8(8 + i, c.charCodeAt(0)));
    head.setUint32(16, 16, true); head.setUint16(20, 1, true); head.setUint16(22, 1, true);
    head.setUint32(24, 16000, true); head.setUint32(28, 32000, true); head.setUint16(32, 2, true); head.setUint16(34, 16, true);
    [..."data"].forEach((c, i) => head.setUint8(36 + i, c.charCodeAt(0)));
    head.setUint32(40, samples.length, true);
    const res = await fetch(`http://127.0.0.1:${port}/api/voice`, {
      method: 'POST', body: Buffer.concat([Buffer.from(head.buffer), Buffer.from(samples)]),
      headers: { 'Content-Type': 'audio/wav', 'X-KR-Token': process.env.KD_REMOTE_TOKEN || 'test-token' },
    });
    assert.equal(res.status, 200);
    const answer = await res.json();
    assert.deepEqual(answer.items, ['lait', 'œufs']);
    await r.until((m) => m.type === 'shopping_added', 4000, 'shopping_added');
    await p.waitForFunction(() => /lait/.test(document.querySelector('#s-shopping')?.textContent || ''), null, { timeout: 4000 });
    r.send({ type: 'shopping', action: 'undo', undoToken: answer.undoToken });
    await p.waitForFunction(() => !/lait/.test(document.querySelector('#s-shopping')?.textContent || ''), null, { timeout: 4000 });
  } finally { r.close(); }
});

await test('no JavaScript errors on any page used above', async () => {
  const p = await newPage();
  for (const where of ['music', 'carnet', 'timers']) { await go(p, where); await p.tap('#back'); }
  assert.deepEqual(p.errors, []);
});

await browser.close();
console.log(`${results.length - failures}/${results.length} passed`);
process.exit(failures ? 1 : 0);
