// Builds the website into _site/: bundles the app with Firebase, and copies the
// text-reading engine (Tesseract) and Estonian + English language data next to it,
// so nothing is loaded from other websites.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const out = '_site';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(`${out}/tess/core`, { recursive: true });
fs.mkdirSync(`${out}/tess/lang`, { recursive: true });

for (const f of fs.readdirSync('web')) {
  if (['app.js', 'parser.js', 'firebase-config.js'].includes(f)) continue;
  fs.copyFileSync(`web/${f}`, `${out}/${f}`);
}
const stamp = new Date().toISOString();
fs.writeFileSync(`${out}/sw.js`, fs.readFileSync('web/sw.js', 'utf8').replace('__BUILD__', stamp));

await build({ entryPoints: ['web/app.js'], bundle: true, format: 'esm', minify: true, target: 'es2020', outfile: `${out}/app.js` });

const nm = 'node_modules';
fs.copyFileSync(`${nm}/tesseract.js/dist/tesseract.min.js`, `${out}/tess/tesseract.min.js`);
fs.copyFileSync(`${nm}/tesseract.js/dist/worker.min.js`, `${out}/tess/worker.min.js`);
for (const f of fs.readdirSync(`${nm}/tesseract.js-core`)) {
  if (f.endsWith('.wasm.js') || f.endsWith('.wasm')) fs.copyFileSync(`${nm}/tesseract.js-core/${f}`, `${out}/tess/core/${f}`);
}

const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);
for (const lang of ['est', 'eng']) {
  const files = walk(`${nm}/@tesseract.js-data/${lang}`).filter(f => f.endsWith(`${lang}.traineddata.gz`));
  // The LSTM ("best_int") model is the one Tesseract.js uses with OEM 1.
  const pick = files.find(f => f.includes('best_int')) || files.find(f => f.includes('4.0.0')) || files[0];
  if (!pick) throw new Error(`No language data for ${lang}`);
  fs.copyFileSync(pick, `${out}/tess/lang/${lang}.traineddata.gz`);
  console.log(`${lang}: ${pick} (${(fs.statSync(pick).size / 1e6).toFixed(1)} MB)`);
}
fs.writeFileSync(`${out}/.nojekyll`, '');
console.log('Built', stamp);
