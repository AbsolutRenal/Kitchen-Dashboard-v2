// Automated check of prototype 1 in real Chromium, 800x480, touch events.
// Needs the prototype server on 127.0.0.1:5000 and the fake site on 127.0.0.1:8765.
//   CHROME=/path/to/chrome node prototypes/tests/webview.test.mjs
import { chromium } from 'playwright';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import assert from 'node:assert/strict';

const ext = path.resolve(import.meta.dirname, '../extension');
const APP = 'http://127.0.0.1:5000/';
const SITE = 'http://127.0.0.1:8765/index.html';
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kd-proto-'));

const ctx = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.CHROME || undefined,
  headless: false,
  viewport: { width: 800, height: 480 },
  hasTouch: true,
  args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`,
         '--disable-features=DisableLoadExtensionCommandLineSwitch'],
});
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); }
  catch (e) { results.push(['FAIL', name, e.message.split('\n')[0]]); }
};

// start from a clean state: remove the favourite this test creates
for (const f of await (await fetch(APP + 'api/favourites')).json())
  if (f.url === SITE) await fetch(APP + 'api/favourites/' + f.id, { method: 'DELETE' });

const page = ctx.pages()[0] || await ctx.newPage();
await page.goto(APP);

await step('extension marks the app page', async () => {
  await page.waitForFunction(() => document.documentElement.dataset.kdExtension, null, { timeout: 5000 });
});

await step('switch to Recettes, then open a site from it', async () => {
  await page.tap('[data-screen=recipes]');
  await page.evaluate((u) => { location.href = u; }, SITE);
  await page.waitForURL(SITE);
});

const bar = page.locator('#kd-webview-bar-host');
await step('bar is injected on the third-party page, 52 px, on top', async () => {
  await bar.locator('.bar').waitFor({ timeout: 5000 });
  const box = await bar.boundingBox();
  assert.deepEqual([box.y, box.height], [0, 52], JSON.stringify(box));
  assert.ok(box.width >= 780, 'width=' + box.width); // minus a scrollbar in headless
  // what is really under the finger at the centre of the Retour button?
  const hit = await page.evaluate(() => {
    const el = document.elementFromPoint(40, 26);
    return el?.id || el?.tagName;
  });
  assert.equal(hit, 'kd-webview-bar-host');
});

await step('page content is pushed below the bar', async () => {
  const y = await page.locator('#h1').evaluate(e => e.getBoundingClientRect().top);
  assert.ok(y >= 52, 'h1 top=' + y);
});

await step('fixed site header is moved below the bar', async () => {
  await page.waitForFunction(() => document.getElementById('site-header').getBoundingClientRect().top >= 52, null, { timeout: 4000 });
});

await step('URL shown without https://', async () => {
  const t = await bar.locator('.url').textContent();
  assert.equal(t, '127.0.0.1:8765/index.html');
});

await step('★ Sauvegarder saves with og metadata and shows feedback', async () => {
  await bar.locator('.save').tap();
  await assert.doesNotReject(bar.locator('.save', { hasText: 'Sauvegardé !' }).waitFor({ timeout: 3000 }));
  const favs = await (await fetch(APP + 'api/favourites')).json();
  const f = favs.find(x => x.url === SITE);
  assert.ok(f, 'favourite stored');
  assert.equal(f.title, 'Poulet basquaise facile');
  assert.equal(f.source, 'FakeMarmiton');
});

await step('feedback resets after 2 s', async () => {
  await bar.locator('.save', { hasText: '★ Sauvegarder' }).waitFor({ timeout: 3500 });
});

await step('saving twice does not duplicate', async () => {
  await bar.locator('.save').tap();
  await bar.locator('.save', { hasText: 'Déjà sauvegardée' }).waitFor({ timeout: 3000 });
});

await step('target=_blank link stays in the same tab', async () => {
  await page.tap('#blank');
  await page.waitForURL('**/page2.html');
  assert.equal(ctx.pages().length, 1);
  await bar.locator('.bar').waitFor();
});

await step('window.open is folded back into the single tab', async () => {
  await page.goBack();
  await page.waitForURL(SITE);
  await page.tap('#winopen');
  await page.waitForURL('**/page2.html', { timeout: 5000 });
  await new Promise(r => setTimeout(r, 500));
  assert.equal(ctx.pages().length, 1, 'tabs=' + ctx.pages().length);
});

await step('← Retour returns to the app, on the screen we left (Recettes)', async () => {
  await bar.locator('.back').tap();
  await page.waitForURL(APP);
  await page.waitForSelector('[data-screen=recipes][aria-selected=true]');
  await page.waitForSelector('#favs li');
  const titles = await page.locator('#favs li').allTextContents();
  assert.ok(titles.some(t => t.includes('Poulet basquaise facile')));
});

await step('no bar on the app itself', async () => {
  assert.equal(await page.locator('#kd-webview-bar-host').count(), 0);
});

await step('tapping a saved recipe reopens the site with the bar', async () => {
  await page.locator('#favs li').first().tap();
  await page.waitForURL(SITE);
  await bar.locator('.bar').waitFor();
});

await page.screenshot({ path: process.env.SHOT || '/tmp/kd-webview.png' });
await ctx.close();
for (const r of results) console.log(r.join('  '));
const failed = results.filter(r => r[0] === 'FAIL').length;
console.log(`${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
