// End-to-end check of the recipe prototype in real Chromium, 800x480, touch.
// run-tests.sh starts the server with a fake search source and real saved pages.
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const APP = 'http://127.0.0.1:5000/';
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const page = await browser.newPage({ viewport: { width: 800, height: 480 }, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const extractCalls = [];
page.on('request', (r) => { if (r.url().includes('/api/recipes/extract')) extractCalls.push(r.url()); });

// clean state
for (const f of await (await fetch(APP + 'api/favourites')).json())
  await fetch(APP + 'api/favourites/' + f.id, { method: 'DELETE' });

const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); }
  console.log(results.at(-1).join('  '));
};
const visible = (sel) => page.locator(sel).isVisible();
const noOverflow = () => page.evaluate(() => document.documentElement.scrollHeight <= 480 && document.documentElement.scrollWidth <= 800);

await page.goto(APP);

await step('search shows recipe cards from the site, and says which site failed', async () => {
  await page.tap('#search button');
  await page.waitForSelector('#results.on');
  await page.waitForFunction(() => document.querySelectorAll('#result-list .card').length === 4, null, { timeout: 8000 });
  const titles = await page.locator('#result-list .ti').allTextContents();
  assert.deepEqual(titles, ['Ratatouille', "Salade de carottes à l'orange", 'Filet de saumon au four', 'Tarte de mamie (blog sans fiche recette)']);
  assert.match(await page.textContent('#results-status'), /4 recettes · SiteEnPanne indisponible/);
  assert.equal(await visible('#nav'), false, 'tab bar hidden on pushed screen');
  assert.ok(await noOverflow());
});

await step('lazy-loaded thumbnails are found (data-src)', async () => {
  const src = await page.locator('#result-list .card img').first().getAttribute('src');
  assert.equal(src, 'http://127.0.0.1:8765/img.svg');
});

await step('tap a card: recipe shown as clean text inside the dashboard', async () => {
  await page.locator('#result-list .card').first().tap();
  await page.waitForSelector('#recipe.on .recipe', { timeout: 8000 });
  assert.equal(page.url(), APP, 'never leaves the dashboard');
  assert.equal(await page.textContent('#recipe-title'), 'Ratatouille');
  const chips = await page.locator('.chip').allTextContents();
  assert.ok(chips.includes('⏱ 1 h 20') && chips.includes('👥 4 personnes'), chips.join('|'));
  assert.equal(await page.locator('.ing li').count(), 11);
  assert.equal(await page.locator('.steps li').count(), 11);
  assert.ok(await noOverflow(), 'page fits 800x480; columns scroll on their own');
});

await step('ingredients and steps scroll independently', async () => {
  const right = page.locator('.recipe .right');
  const before = await page.locator('.recipe .left').evaluate(e => e.scrollTop);
  await right.evaluate(e => { e.scrollTop = 300; });
  assert.ok(await right.evaluate(e => e.scrollTop) > 0, 'steps column scrolls');
  assert.equal(await page.locator('.recipe .left').evaluate(e => e.scrollTop), before);
});

await step('buttons are at least 44 px', async () => {
  for (const sel of ['#recipe [data-back]', '#save']) {
    const b = await page.locator(sel).boundingBox();
    assert.ok(b.height >= 44 && b.width >= 44, sel + ' ' + JSON.stringify(b));
  }
});

await page.screenshot({ path: '/tmp/kd-recipe.png' });

await step('★ Sauvegarder stores the recipe itself, feedback 2 s', async () => {
  await page.tap('#save');
  await page.waitForFunction(() => document.getElementById('save').textContent === '★ Sauvegardé !');
  await page.waitForFunction(() => document.getElementById('save').textContent === '★ Sauvegardée', null, { timeout: 3500 });
  const favs = await (await fetch(APP + 'api/favourites')).json();
  assert.equal(favs.length, 1);
  assert.equal(favs[0].has_recipe, true);
  const full = await (await fetch(APP + 'api/favourites/' + favs[0].id)).json();
  assert.equal(full.recipe.title, 'Ratatouille');
});

await step('← Retour goes back to the results, then to the home screen', async () => {
  await page.locator('#recipe [data-back]').tap();
  await page.waitForSelector('#results.on');
  assert.equal(await page.locator('#result-list .card').count(), 4, 'results kept');
  await page.locator('#results [data-back]').tap();
  await page.waitForSelector('#home.on');
  assert.equal(await visible('#nav'), true);
});

await step('750g recipe: step headings become sections', async () => {
  await page.tap('#search button');
  await page.waitForFunction(() => document.querySelectorAll('#result-list .card').length === 4);
  await page.locator('#result-list .card').nth(1).tap();
  await page.waitForSelector('#recipe.on .recipe');
  const heads = await page.locator('.recipe .right h3').allTextContents();
  assert.deepEqual(heads, ['Cuisson des carottes', 'Préparation de la salade']);
  await page.locator('#recipe [data-back]').tap();
});

await step('page without recipe data opens in reader mode', async () => {
  await page.waitForSelector('#results.on');
  await page.locator('#result-list .card').nth(3).tap();
  await page.waitForSelector('#recipe.on .reader');
  assert.match(await page.textContent('.reader'), /4 pommes golden/);
  assert.match(await page.textContent('.banner'), /mode lecture/);
  await page.screenshot({ path: '/tmp/kd-reader.png' });
  await page.locator('#recipe [data-back]').tap();
  await page.locator('#results [data-back]').tap();
});

await step('Recettes tab: saved recipe reopens from the database (no new download)', async () => {
  await page.tap('[data-tab=favs]');
  await page.waitForSelector('#fav-list .card');
  assert.match(await page.textContent('#count'), /1 sauvegardée/);
  extractCalls.length = 0;
  await page.locator('#fav-list .card').first().tap();
  await page.waitForSelector('#recipe.on .recipe');
  assert.equal(await page.textContent('#recipe-title'), 'Ratatouille');
  assert.equal(await page.textContent('#save'), '★ Sauvegardée');
  assert.deepEqual(extractCalls, []);
  await page.locator('#recipe [data-back]').tap();
  await page.waitForSelector('#favs.on');
});

await step('no JavaScript errors', async () => { assert.deepEqual(errors, []); });

await browser.close();
const failed = results.filter(r => r[0] === 'FAIL').length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
