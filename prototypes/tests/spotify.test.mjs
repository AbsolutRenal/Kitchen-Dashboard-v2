// Smoke test of prototype 2 without Spotify keys: the page must load, run the
// Widevine check and explain what is missing, with no JavaScript error.
// Real sound can only be confirmed on the Pi (see docs/prototypes.md).
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const page = await browser.newPage({ viewport: { width: 800, height: 480 }, hasTouch: true });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://127.0.0.1:5000/spotify');
await page.waitForFunction(() => 'widevine' in window.protoResults && 'configured' in window.protoResults);
const r = await page.evaluate(() => window.protoResults);
console.log('results', r);
console.log('widevine line:', await page.textContent('#c-widevine'));
console.log('config line:  ', await page.textContent('#c-config'));
assert.deepEqual(errors, []);
const overflow = await page.evaluate(() => document.documentElement.scrollHeight > 480 || document.documentElement.scrollWidth > 800);
assert.equal(overflow, false, 'page must fit in 800x480');
await page.screenshot({ path: process.env.SHOT || '/tmp/kd-spotify.png' });
await browser.close();
console.log('PASS spotify page smoke test');
