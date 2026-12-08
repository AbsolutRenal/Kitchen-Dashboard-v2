// Takes the README screenshots (see scripts/screenshots.sh). Demo music, fake
// recipe site, a fixed clock: the same run gives the same images.
import { chromium } from 'playwright';

const APP = process.env.APP_URL || 'http://127.0.0.1:5056/';
const OUT = process.env.OUT || '../docs/screenshots';
const AT = new Date('2026-12-05T18:42:00');   // a Saturday evening
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const ctx = await browser.newContext({ viewport: { width: 800, height: 480 }, hasTouch: true, locale: 'fr-FR', deviceScaleFactor: 2 });
// Offline pictures: recipe photos fall back to their emoji plate, the same every run.
await ctx.route((url) => !/^(127\.0\.0\.1|localhost)$/.test(url.hostname) || url.pathname === '/img.svg', (r) => r.abort());
const p = await ctx.newPage();
await p.clock.setFixedTime(AT);
const later = (min) => p.clock.setFixedTime(new Date(AT.getTime() + min * 60_000));
const shot = async (name) => {
  await p.evaluate(() => { const t = document.getElementById('toast'); if (t) t.style.visibility = 'hidden'; });
  await p.waitForTimeout(450);
  // JPEG: about 8× lighter than PNG, and the images stay in the git history.
  await p.screenshot({ path: `${OUT}/${name}.jpg`, type: 'jpeg', quality: 88 }); console.log('  ' + name); };
const tapKey = (k) => p.locator('#keyboard .key', { hasText: new RegExp('^' + k + '$') }).first().tap();

await p.goto(APP + '?demo=1');
await p.waitForSelector('.screen.active');
await p.evaluate((dark) => { localStorage.clear(); localStorage.setItem('kd.theme', JSON.stringify({ mode: dark ? 'dark' : 'light', until: 4102444800000 })); }, process.env.THEME === 'dark');
await p.reload();
await p.waitForSelector('.screen.active');
await shot('01-home');

// search with the on-screen keyboard
await p.tap('#home-q');
for (const k of 'ratatouille') await tapKey(k);
await shot('02-keyboard');
await p.locator('#keyboard .key.go').tap();
await p.waitForSelector('#results-grid .rcard', { timeout: 10000 });
await shot('03-results');

// recipe sheet, 6 servings, two ingredients ticked
await p.locator('#results-grid .rcard').first().tap();
await p.waitForSelector('#s-recipe.active .ing', { timeout: 10000 });
await p.tap('#rec-save');
await p.locator('#rec-servings [data-serv="1"]').tap();
await p.locator('#rec-servings [data-serv="1"]').tap();
await p.locator('#rec-card .ing').nth(0).tap();
await p.locator('#rec-card .ing').nth(1).tap();
await shot('04-recipe');
await p.tap('#rec-shop');            // unticked ingredients → shopping list

// cooking mode on the first step with a duration, its timer started 4 min ago
await p.tap('#rec-cook');
await p.waitForSelector('#s-cook.active');
for (let i = 0; i < 12 && !(await p.locator('#cook-text em').count()); i++) await p.tap('#cook-next');
await p.tap('#cook-start');
await later(4);
await shot('05-cooking');

// timers: one more, then the screen
await p.evaluate(() => import('/js/timers.js').then((t) => t.add('Œufs mollets', 6 * 60)));
await later(5);
await p.tap('#back');               // back to the recipe
await p.tap('#home-btn');
await shot('06-home-resume');
await p.tap('#timer-block');
await p.waitForSelector('#s-timers.active');
await shot('07-timers');
await later(11);                      // the eggs ring
await shot('08-alarm');
await p.tap('#alarm-stop');
await later(11.1);

// more saved recipes, then the carnet
await p.tap('#back');
for (const n of [1, 2]) {
  await p.fill('#home-q', 'ratatouille');
  await p.tap('#home-search .btn');
  await p.waitForSelector('#results-grid .rcard', { timeout: 10000 });
  await p.locator('#results-grid .rcard').nth(n).tap();
  await p.waitForSelector('#s-recipe.active #rec-card :is(.ing, p, li)', { timeout: 10000 });
  await p.tap('#rec-save');
  await p.tap('#home-btn').catch(() => p.tap('#back'));
}
await p.tap('#resume .btn.ghost');
await p.waitForSelector('#fav-grid .card, #fav-grid .rcard');
await shot('09-carnet');

// music
await p.tap('#back');
await p.tap('#pb-art');
await p.waitForSelector('#music-list .row');
await p.locator('#music-list .row').first().tap();
await p.waitForSelector('#music-detail-head:not([hidden])');
await p.locator('#music-list .row').nth(1).tap();     // a fresh track, 1 min 12 in
await p.clock.setFixedTime(new Date(AT.getTime() + 13 * 60_000));
await shot('11-music-playlist');
await p.tap('#music-back');
await p.waitForSelector('#music-list .row');
await shot('10-music');
await p.tap('#dev-btn');                              // where the sound plays
await p.waitForSelector('#dev-pop .dev-row');
await shot('15-music-devices');
await p.touchscreen.tap(140, 430);
await p.tap('#now-expand');                           // « En écoute » full screen
await p.waitForSelector('#nowfull:not([hidden])');
await p.waitForTimeout(500);
await shot('16-music-fullscreen');
await p.tap('#nf-title');
const hold = async (loc) => {                         // long press
  const b = await loc.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down(); await p.waitForTimeout(650); await p.mouse.up();
  await p.waitForSelector('#ctx-menu:not([hidden]) .ctx-it');
};
await p.locator('#music-list .row').first().tap();
await p.waitForSelector('#music-detail-head:not([hidden])');
const tracks = p.locator('#music-list .row');
await hold(tracks.nth(2));
await shot('18-music-menu');
await p.locator('#ctx-menu .ctx-it', { hasText: 'Ajouter à la file' }).tap();
await hold(tracks.nth(4));
await p.locator('#ctx-menu .ctx-it', { hasText: 'Ajouter à la file' }).tap();
await hold(tracks.nth(5));
await p.locator('#ctx-menu .ctx-it', { hasText: 'Lire ensuite' }).tap();
await p.tap('#queue-btn');
await p.waitForSelector('#queue-sheet .q-row.ro');
await shot('17-music-queue');
await p.tap('#queue-close');
await p.tap('#music-back');
await p.tap('#music-kinds [data-kind=mix]');           // « Pour toi »
await p.waitForSelector('#music-list .row');
await shot('19-music-for-you');
await p.tap('#music-kinds [data-kind=playlist]');
await p.waitForSelector('#music-list .row');

// shopping list (ingredients of the ratatouille + one typed item), then ideas
await p.tap('#back');
await p.tap('#home-shop-link');
await p.waitForSelector('#shop-list .shop-row');
await p.fill('#shop-q', 'pain de campagne');
await p.tap('#shop-add .btn');
await p.locator('#shop-list .shop-row .ing').nth(1).tap();
await p.waitForSelector('#shop-list .shop-row.on');
await p.waitForFunction(() => { const i = document.getElementById('shop-qr'); return !i.hidden && i.complete && i.naturalWidth > 0; });
await shot('12-shopping');
await p.tap('#back');
await p.tap('#home-ideas-link');
await p.fill('#ideas-q', 'courgettes, feta, œufs');
await p.tap('#ideas-go');
await p.waitForSelector('.idea');
await p.touchscreen.tap(780, 470);    // close the keyboard
await shot('13-ideas');

// the same without an Anthropic key: a QR code holds the request for Claude on the phone
await p.route('**/api/config', async (route) => route.fulfill({ json: { ...(await (await route.fetch()).json()), ideas: false } }));
await p.goto(APP + '?demo=1&phone=1#idees');   // a new document: the config is read again
await p.waitForSelector('#s-ideas.active');
await p.waitForFunction(() => /téléphone/.test(document.getElementById('ideas-go').textContent));
await p.fill('#ideas-q', 'courgettes, feta, œufs');
await p.tap('#ideas-go');
await p.waitForSelector('.phone-ask .qr svg');
await p.touchscreen.tap(780, 470);
await shot('14-ideas-phone');

await browser.close();
