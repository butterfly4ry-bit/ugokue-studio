/* ============================================================
   record.js — 画面の書き出し（PNG 1枚 / 動画 WebM）
   端末が動画に対応していない場合は PNG 連番で逃がす。
   ============================================================ */

import { download } from './storage.js';

export const canRecord = () =>
  typeof MediaRecorder !== 'undefined' &&
  typeof HTMLCanvasElement.prototype.captureStream === 'function' &&
  (MediaRecorder.isTypeSupported?.('video/webm') || MediaRecorder.isTypeSupported?.('video/mp4'));

export function savePNG(canvas, name = 'ugokue') {
  canvas.toBlob(b => b && download(b, `${name}.png`), 'image/png');
}

/**
 * キャンバスを sec 秒ぶん録画する。
 * @param {HTMLCanvasElement} canvas
 * @param {number} sec
 * @param {(p:number)=>void} onProgress 0..1
 */
export function recordWebM(canvas, sec, onProgress) {
  return new Promise((res, rej) => {
    if (!canRecord()) return rej(new Error('この端末は動画書き出しに対応していません'));
    let mime = 'video/webm;codecs=vp9';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/webm;codecs=vp8';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/webm';
    if (!MediaRecorder.isTypeSupported(mime)) mime = 'video/mp4';

    const stream = canvas.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 });
    const chunks = [];
    rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
    rec.onerror = e => rej(e.error || new Error('録画に失敗しました'));
    rec.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      res(new Blob(chunks, { type: mime.split(';')[0] }));
    };
    rec.start(100);

    const t0 = performance.now();
    const tick = () => {
      const p = (performance.now() - t0) / (sec * 1000);
      onProgress?.(Math.min(1, p));
      if (p >= 1) { if (rec.state !== 'inactive') rec.stop(); }
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
