// Opens the built site in a real (headless) Chromium: checks the app starts without errors and
// that PaddleOCR + the parser read the test receipt correctly.
import { chromium } from 'playwright';
const base = 'http://localhost:8000/';
// GitHub's Ubuntu runners already have Google Chrome installed, so nothing has to be downloaded.
const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch());
const page = await browser.newPage();
const errors = [];
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });

await page.goto(base + 'index.html');
await page.waitForTimeout(4000);
console.log('APP SCREEN:', (await page.textContent('#app')).replace(/\s+/g, ' ').trim());

await page.goto(base + 'ocr-test.html');
await page.waitForSelector('body[data-done]', { timeout: 300000 });
const out = await page.textContent('#out');
console.log(out);
console.log(errors.length ? 'ERRORS:\n' + errors.join('\n') : 'no page errors');
await browser.close();

if (!out.startsWith('OK')) process.exit(1);
const r = JSON.parse(out.slice(out.indexOf('\n') + 1));
const problems = [];
if (r.total !== 8.22) problems.push('total ' + r.total);
if (r.date !== '2026-11-30') problems.push('date ' + r.date);
if (r.store !== 'Rimi') problems.push('store ' + r.store);
if (r.items.length < 4) problems.push('items ' + r.items.length);
if (problems.length) { console.log('PARSE PROBLEMS:', problems.join(', ')); process.exit(1); }
