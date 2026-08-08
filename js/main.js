/* ============================================================
   main.js — 起動と毎フレームの処理
   ============================================================ */

import { state, P, bus } from './state.js';
import { initGL, resize, draw } from './renderer.js';
import { drawOverlay, toModel } from './overlay.js';
import { evaluate } from './model.js';
import { attach, setView, setEval, uiState, fitView } from './editor.js';
import { initUI, refresh, drawTL, showHelp } from './ui.js';
import * as anim from './anim.js';
import { autoLoad, autoSave } from './storage.js';
import { buildSample } from './sample.js';

const glCanvas = document.getElementById('gl');
const ovCanvas = document.getElementById('ov');
const stage = document.getElementById('stage');
const ovCtx = ovCanvas.getContext('2d');

const view = { w: 1, h: 1 };
let dpr = Math.min(2, window.devicePixelRatio || 1);

if (!initGL(glCanvas)) {
  document.body.innerHTML = '<div style="padding:24px;font-family:sans-serif;color:#e8eaf2">' +
    'この端末では WebGL が使えないため動きません。<br>ブラウザを最新にするか、別の端末でお試しください。</div>';
  throw new Error('no webgl');
}

/* ---------------- 大きさあわせ ---------------- */
let fitted = false;
function onResize() {
  const r = stage.getBoundingClientRect();
  const pw = view.w, ph = view.h;
  view.w = Math.max(1, r.width); view.h = Math.max(1, r.height);
  // 画面の向きが変わっても、だいたい同じ大きさに見えるようにしておく
  if (fitted && pw > 8 && ph > 8) {
    state.cam.z *= Math.min(view.w / pw, view.h / ph);
  }
  dpr = Math.min(2, window.devicePixelRatio || 1);
  resize(glCanvas, view.w, view.h, dpr);
  ovCanvas.width = Math.round(view.w * dpr);
  ovCanvas.height = Math.round(view.h * dpr);
  setView(view);
  // 裏のタブで起動すると大きさが取れないので、まともな値になってから改めて合わせる
  if (!fitted && view.w > 8 && view.h > 8) { fitted = true; fitView(); }
  drawTL();
}
new ResizeObserver(onResize).observe(stage);
window.addEventListener('orientationchange', () => setTimeout(onResize, 260));
bus.on('resize', () => setTimeout(onResize, 40));

/* ---------------- 入力 ---------------- */
attach(glCanvas);
initUI(glCanvas);

// 「触った方を見る」用。編集の邪魔をしないよう、アニメ／保存タブのときだけ。
stage.addEventListener('pointermove', e => {
  if (!P().auto?.gaze) return;
  if (state.mode !== 'anim' && state.mode !== 'out') return;
  const r = stage.getBoundingClientRect();
  const [mx, my] = toModel(state.cam, view, e.clientX - r.left, e.clientY - r.top);
  anim.lookAt(mx, my);
});
stage.addEventListener('pointerleave', anim.lookRelease);
stage.addEventListener('pointerup', anim.lookRelease);
document.addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('gesturestart', e => e.preventDefault());

/* ---------------- 毎フレーム ---------------- */
let last = performance.now(), fpsT = 0, fpsN = 0;
const fpsEl = document.getElementById('fps');

function step(dt) {
  anim.update(dt);

  const ev = evaluate(P(), { rest: state.mode === 'mesh' });
  setEval(ev);

  draw(P(), ev.verts, state.cam, view, dpr);
  drawOverlay(ovCtx, view, dpr, {
    verts: ev.verts, world: ev.world,
    marquee: uiState.marquee, boneDraft: uiState.boneDraft,
    pointer: uiState.pointer,
  });

  if (state.playing || state.scrub) drawTL();
  if (state.playing) refreshSoon();
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  step(dt);
  fpsN++; fpsT += dt;
  if (fpsT >= 1) { fpsEl.textContent = `${Math.round(fpsN / fpsT)} fps`; fpsN = 0; fpsT = 0; }
  requestAnimationFrame(frame);
}

// 開発用の入り口（画面が止まっているときに1コマだけ進めたい、など）
window.UGOKU = { state, P, step, fit: fitView, view, resize: onResize };

let soonT = 0;
function refreshSoon() {
  const n = performance.now();
  if (n - soonT < 120) return;
  soonT = n;
  if (state.mode === 'param') refresh();
}

/* ---------------- 起動 ---------------- */
(async function boot() {
  const ok = await autoLoad();
  if (!ok) {
    buildSample();
    setTimeout(() => showHelp(), 700);
  }
  onResize();
  refresh();
  requestAnimationFrame(t => { last = t; frame(t); });
})();

/* 自動保存（操作が落ち着いてから／画面を離れるとき） */
let saveT = 0;
const scheduleSave = () => {
  clearTimeout(saveT);
  saveT = setTimeout(() => autoSave(), 2500);
};
bus.on('change', scheduleSave);
bus.on('history', scheduleSave);
document.addEventListener('visibilitychange', () => { if (document.hidden) autoSave(); });
window.addEventListener('pagehide', () => autoSave());

/* ---------------- サービスワーカー ---------------- */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

/* PC 用のショートカット */
window.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    document.getElementById(e.shiftKey ? 'btnRedo' : 'btnUndo').click();
  }
  if (e.key === ' ') { e.preventDefault(); document.getElementById('btnPlay').click(); }
  if (e.key === 'f') fitView();
});
