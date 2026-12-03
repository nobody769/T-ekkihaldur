// Making and scanning the invite QR code. Both libraries are open source and run on the phone.
import qrcode from 'qrcode-generator';
import jsQR from 'jsqr';

export function qrSvg(text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 3, scalable: true });
}

/** Pulls the household code out of a scanned QR / pasted link / typed code. */
export function codeFrom(text) {
  const s = String(text || '').trim();
  const m = /liitu=([A-Za-z0-9]{20,40})/.exec(s) || /^([A-Za-z0-9]{20,40})$/.exec(s);
  return m ? m[1] : null;
}

function decode(source, w, h) {
  const c = document.createElement('canvas');
  const k = Math.min(1, 1000 / Math.max(w, h));
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  const r = jsQR(d.data, c.width, c.height, { inversionAttempts: 'attemptBoth' });
  return r ? r.data : null;
}

/** Reads a QR code from a photo file (fallback when the live camera isn't allowed). */
export async function scanFile(file) {
  const bmp = await createImageBitmap(file);
  return decode(bmp, bmp.width, bmp.height);
}

/**
 * Live camera scanning into a <video>. Calls onFound(text) once. Returns stop().
 * Throws if the camera can't be opened (no permission / not supported).
 */
export async function scanLive(video, onFound) {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  let alive = true;
  const stop = () => { alive = false; stream.getTracks().forEach(t => t.stop()); video.srcObject = null; };
  const loop = () => {
    if (!alive) return;
    if (video.videoWidth) {
      const text = decode(video, video.videoWidth, video.videoHeight);
      if (text) { stop(); onFound(text); return; }
    }
    setTimeout(loop, 200);
  };
  loop();
  return stop;
}
