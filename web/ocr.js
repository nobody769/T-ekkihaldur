// Reads text from a receipt photo ON THE PHONE with PaddleOCR (PP-OCRv6 small, 50+ languages
// incl. Estonian õ ä ö ü š ž). The engine (ONNX Runtime) and the model files are hosted on this
// same site; the first read downloads ~31 MB, after that they come from the phone's cache.
import * as ort from 'onnxruntime-web';
import { PaddleOcrService } from 'ppu-paddle-ocr/web';

const FILES = { detection: 'models/det.ort', recognition: 'models/rec.ort', charactersDictionary: 'models/dict.txt' };
let service = null, starting = null;

async function download(url, onBytes) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  if (!res.body || !res.body.getReader) { const b = await res.arrayBuffer(); onBytes(b.byteLength); return b; }
  const reader = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value); got += value.length; onBytes(value.length);
  }
  const out = new Uint8Array(got);
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out.buffer;
}

/** onProgress(fraction 0..1) while the models download (only noticeable the first time). */
export function initOcr(onProgress = () => {}) {
  if (service) return Promise.resolve(service);
  if (starting) return starting;
  starting = (async () => {
    const base = new URL('./', location.href).href;
    ort.env.wasm.wasmPaths = base + 'ort/';
    const total = 31.4e6;
    let got = 0;
    const tick = n => { got += n; onProgress(Math.min(0.99, got / total)); };
    const [detection, recognition, charactersDictionary] = await Promise.all(
      [FILES.detection, FILES.recognition, FILES.charactersDictionary].map(f => download(base + f, tick)));
    const s = new PaddleOcrService({ model: { detection, recognition, charactersDictionary }, processing: { engine: 'canvas-native' } });
    await s.initialize();
    onProgress(1);
    service = s;
    return s;
  })();
  starting.catch(() => { starting = null; });
  return starting;
}

/** Returns text pieces with their box on the image: [{text, x0, y0, x1, y1}] */
export async function readLines(canvas, onProgress) {
  const s = await initOcr(onProgress);
  const r = await s.recognize(canvas);
  const out = [];
  for (const line of r.lines || []) {
    for (const it of line) {
      const b = it.box || {};
      if (!it.text) continue;
      out.push({ text: it.text, x0: b.x, y0: b.y, x1: b.x + b.width, y1: b.y + b.height, conf: typeof it.confidence === 'number' ? it.confidence : 1 });
    }
  }
  return out;
}
