// Automatic check used by the build: reads test-receipt.png in a real browser and prints the result.
import { readLines } from './ocr.js';
import { parse } from './parser.js';
const out = document.getElementById('out');
(async () => {
  try {
    const img = new Image(); img.src = 'test-receipt.png'; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    const t0 = performance.now();
    const lines = await readLines(c);
    const p = parse(lines, new Date(2026, 11, 3));
    out.textContent = 'OK ' + Math.round(performance.now() - t0) + 'ms\n' + JSON.stringify({ store: p.store, date: p.date, total: p.total, items: p.items, rows: p.rows }, null, 1);
  } catch (e) { out.textContent = 'FAIL ' + (e && e.stack || e); }
  document.body.dataset.done = '1';
})();
