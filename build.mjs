// Builds the website into _site/: bundles the app (Firebase, PaddleOCR, QR) and puts the
// text-reading engine (ONNX Runtime) and the PP-OCRv6 small model next to it, so the app
// never loads code or models from other websites.
import { build } from 'esbuild';
import fs from 'node:fs';

const out = '_site';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(`${out}/ort`, { recursive: true });
fs.mkdirSync(`${out}/models`, { recursive: true });

const sources = ['app.js', 'parser.js', 'firebase-config.js', 'ocr.js', 'qr.js', 'ocr-test.js'];
for (const f of fs.readdirSync('web')) if (!sources.includes(f)) fs.copyFileSync(`web/${f}`, `${out}/${f}`);
const stamp = new Date().toISOString();
fs.writeFileSync(`${out}/sw.js`, fs.readFileSync('web/sw.js', 'utf8').replace('__BUILD__', stamp));

await build({
  entryPoints: { app: 'web/app.js', 'ocr-test': 'web/ocr-test.js' },
  bundle: true, format: 'esm', minify: true, target: 'es2020', outdir: out,
  platform: 'browser', logLevel: 'warning',
});

const dist = 'node_modules/onnxruntime-web/dist';
for (const f of fs.readdirSync(dist)) if (/^ort-wasm.*\.(wasm|mjs)$/.test(f)) fs.copyFileSync(`${dist}/${f}`, `${out}/ort/${f}`);

const BASE = 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main';
const models = { 'det.ort': 'detection/ort/PP-OCRv6_small_det.ort', 'rec.ort': 'recognition/ort/PP-OCRv6_small_rec.ort', 'dict.txt': 'recognition/ppocrv6_dict.txt' };
for (const [name, path] of Object.entries(models)) {
  const r = await fetch(`${BASE}/${path}`);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  const b = Buffer.from(await r.arrayBuffer());
  fs.writeFileSync(`${out}/models/${name}`, b);
  console.log(name, (b.length / 1e6).toFixed(1), 'MB');
}
fs.writeFileSync(`${out}/.nojekyll`, '');
console.log('Built', stamp);
