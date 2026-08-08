/* ============================================================
   sample.js — お試し用のキャラクターをその場で描いて、
   パーツ分け・メッシュ・ボーン・パラメータまで作ってしまう。
   画像を用意しなくてもアプリの全機能を触れるようにするため。
   ============================================================ */

import { state, addImage, newProject, clearHistory, afterLoad } from './state.js';
import { autoMesh } from './mesh.js';
import { autoWeights } from './skeleton.js';
import { keyAt, uid } from './params.js';
import { dropCache } from './model.js';

const W = 1000, H = 1400;
const SKIN = '#ffe2d3', SKIN_S = '#f6c3b2';
const HAIR = '#6d5f92', HAIR_L = '#8b7cb4', HAIR_D = '#554a75';
const CLOTH = '#7fb3d5', CLOTH_D = '#5d94ba';

/* ---------- 部品を1枚ずつ描いて、透明部分を切り落とす ---------- */
function part(draw) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  draw(g);
  const d = g.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (d[(y * W + x) * 4 + 3] > 4) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const pad = 6;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
  x1 = Math.min(W - 1, x1 + pad); y1 = Math.min(H - 1, y1 + pad);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  const out = document.createElement('canvas');
  out.width = w; out.height = h;
  out.getContext('2d').drawImage(cv, x0, y0, w, h, 0, 0, w, h);
  return { canvas: out, ox: x0, oy: y0 };
}

const ell = (g, x, y, rx, ry, rot = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, 6.2832); g.fill(); };

/* ---------- それぞれのパーツ ---------- */

const drawBackHair = g => {
  g.fillStyle = HAIR_D;
  g.beginPath();
  g.moveTo(500, 210);
  g.bezierCurveTo(300, 210, 232, 380, 246, 560);
  g.bezierCurveTo(258, 730, 218, 880, 250, 1010);
  g.bezierCurveTo(330, 980, 380, 900, 400, 800);
  g.lineTo(600, 800);
  g.bezierCurveTo(620, 900, 670, 980, 750, 1010);
  g.bezierCurveTo(782, 880, 742, 730, 754, 560);
  g.bezierCurveTo(768, 380, 700, 210, 500, 210);
  g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,.06)';
  ell(g, 500, 420, 200, 190);
};

const drawBody = g => {
  // 首
  g.fillStyle = SKIN_S;
  g.fillRect(455, 600, 90, 130);
  // 胴（ワンピース）
  g.fillStyle = CLOTH;
  g.beginPath();
  g.moveTo(500, 700);
  g.bezierCurveTo(400, 706, 356, 760, 340, 850);
  g.bezierCurveTo(316, 990, 292, 1140, 268, 1268);
  g.bezierCurveTo(400, 1310, 600, 1310, 732, 1268);
  g.bezierCurveTo(708, 1140, 684, 990, 660, 850);
  g.bezierCurveTo(644, 760, 600, 706, 500, 700);
  g.closePath(); g.fill();
  // 襟
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(430, 712); g.quadraticCurveTo(500, 766, 570, 712);
  g.quadraticCurveTo(500, 796, 430, 712); g.closePath(); g.fill();
  // 腕
  g.strokeStyle = CLOTH_D; g.lineCap = 'round'; g.lineWidth = 62;
  g.beginPath(); g.moveTo(388, 790); g.quadraticCurveTo(330, 930, 322, 1060); g.stroke();
  g.beginPath(); g.moveTo(612, 790); g.quadraticCurveTo(670, 930, 678, 1060); g.stroke();
  g.strokeStyle = SKIN; g.lineWidth = 52;
  g.beginPath(); g.moveTo(324, 1040); g.lineTo(320, 1090); g.stroke();
  g.beginPath(); g.moveTo(676, 1040); g.lineTo(680, 1090); g.stroke();
  // 裾のかげ
  g.fillStyle = 'rgba(0,0,0,.08)';
  g.beginPath(); g.moveTo(268, 1268); g.bezierCurveTo(400, 1310, 600, 1310, 732, 1268);
  g.lineTo(726, 1236); g.bezierCurveTo(600, 1276, 400, 1276, 274, 1236); g.closePath(); g.fill();
};

const drawFace = g => {
  // 耳
  g.fillStyle = SKIN_S; ell(g, 322, 500, 26, 40); ell(g, 678, 500, 26, 40);
  // 顔
  g.fillStyle = SKIN;
  g.beginPath();
  g.moveTo(500, 268);
  g.bezierCurveTo(354, 268, 322, 380, 328, 486);
  g.bezierCurveTo(334, 588, 396, 660, 500, 668);
  g.bezierCurveTo(604, 660, 666, 588, 672, 486);
  g.bezierCurveTo(678, 380, 646, 268, 500, 268);
  g.closePath(); g.fill();
  // ほお
  g.fillStyle = 'rgba(255,150,150,.30)';
  ell(g, 386, 552, 40, 22); ell(g, 614, 552, 40, 22);
};

const eyeAt = (g, cx) => {
  g.fillStyle = '#ffffff'; ell(g, cx, 512, 54, 62);
  g.fillStyle = '#4a7fd4'; ell(g, cx, 520, 40, 46);
  g.fillStyle = '#22304f'; ell(g, cx, 522, 20, 26);
  g.fillStyle = 'rgba(255,255,255,.95)'; ell(g, cx - 14, 498, 13, 15);
  g.fillStyle = 'rgba(255,255,255,.6)'; ell(g, cx + 12, 540, 7, 8);
  g.strokeStyle = '#2b2438'; g.lineWidth = 13; g.lineCap = 'round';
  g.beginPath(); g.ellipse(cx, 512, 54, 62, 0, Math.PI * 1.08, Math.PI * 1.94); g.stroke();
};
const drawEyes = g => { eyeAt(g, 414); eyeAt(g, 586); };

const drawBrows = g => {
  g.strokeStyle = '#5a4a6e'; g.lineWidth = 11; g.lineCap = 'round';
  g.beginPath(); g.moveTo(370, 432); g.quadraticCurveTo(414, 414, 458, 430); g.stroke();
  g.beginPath(); g.moveTo(542, 430); g.quadraticCurveTo(586, 414, 630, 432); g.stroke();
};

const drawMouth = g => {
  g.fillStyle = '#d4707a';
  g.beginPath();
  g.moveTo(470, 604); g.quadraticCurveTo(500, 636, 530, 604);
  g.quadraticCurveTo(500, 618, 470, 604); g.closePath(); g.fill();
};

const drawFrontHair = g => {
  g.fillStyle = HAIR;
  g.beginPath();
  g.moveTo(500, 244);
  g.bezierCurveTo(350, 244, 314, 350, 320, 452);
  g.lineTo(352, 372); g.lineTo(386, 456); g.lineTo(430, 356);
  g.lineTo(482, 452); g.lineTo(520, 350); g.lineTo(572, 448);
  g.lineTo(612, 358); g.lineTo(650, 452); g.lineTo(680, 384);
  g.bezierCurveTo(690, 330, 646, 244, 500, 244);
  g.closePath(); g.fill();
  // 横の毛束
  g.fillStyle = HAIR_L;
  g.beginPath(); g.moveTo(330, 380); g.quadraticCurveTo(300, 540, 322, 660);
  g.quadraticCurveTo(352, 546, 356, 400); g.closePath(); g.fill();
  g.beginPath(); g.moveTo(670, 380); g.quadraticCurveTo(700, 540, 678, 660);
  g.quadraticCurveTo(648, 546, 644, 400); g.closePath(); g.fill();
  g.fillStyle = 'rgba(255,255,255,.13)';
  g.beginPath(); g.moveTo(392, 288); g.quadraticCurveTo(500, 258, 606, 292);
  g.quadraticCurveTo(500, 300, 392, 288); g.closePath(); g.fill();
};

/* ---------- 組み立て ---------- */

function makeLayer(name, spec, density) {
  const p = part(spec);
  if (!p) return null;
  const imgId = addImage(name, p.canvas.toDataURL('image/png'), p.canvas);
  const m = autoMesh(p.canvas, { density });
  for (let i = 0; i < m.verts.length; i += 2) { m.verts[i] += p.ox; m.verts[i + 1] += p.oy; }
  m.poly = m.poly.map(ring => ring.map(([x, y]) => [x + p.ox, y + p.oy]));
  return {
    id: uid('l'), name, imgId, visible: true, opacity: 1,
    mesh: m, weights: [],
  };
}

const bone = (name, parent, x, y, ang, len) => ({ id: uid('b'), name, parent, x, y, ang, len });
const UP = -Math.PI / 2;

export function buildSample() {
  const p = newProject('サンプルの子');
  p.size = { w: W, h: H };

  const defs = [
    ['後ろ髪', drawBackHair, 3],
    ['体', drawBody, 3],
    ['顔', drawFace, 3],
    ['目', drawEyes, 4],
    ['眉', drawBrows, 4],
    ['口', drawMouth, 4],
    ['前髪', drawFrontHair, 3],
  ];
  for (const [name, fn, d] of defs) {
    const L = makeLayer(name, fn, d);
    if (L) p.layers.push(L);
  }

  /* ボーン */
  const hip   = bone('腰', null, 500, 1210, UP, 210);
  const body  = bone('体', hip.id, 500, 1000, UP, 260);
  const neck  = bone('首', body.id, 500, 740, UP, 90);
  const head  = bone('頭', neck.id, 500, 650, UP, 250);
  const hairL = bone('前髪L', head.id, 420, 400, UP - 0.5, 190);
  const hairR = bone('前髪R', head.id, 580, 400, UP + 0.5, 190);
  const backL = bone('後ろ髪L', head.id, 380, 500, Math.PI * 0.62, 380);
  const backR = bone('後ろ髪R', head.id, 620, 500, Math.PI * 0.38, 380);
  const armL  = bone('腕L', body.id, 390, 800, Math.PI * 0.72, 300);
  const armR  = bone('腕R', body.id, 610, 800, Math.PI * 0.28, 300);
  p.bones = [hip, body, neck, head, hairL, hairR, backL, backR, armL, armR];

  /* ウェイト（パーツごとに関係するボーンだけを使う） */
  const byName = n => p.layers.find(l => l.name === n);
  const set = (layer, bones, opt) => { if (layer) layer.weights = autoWeights(layer.mesh, bones, opt); };
  const headOnly = [head];
  set(byName('顔'), [neck, head], { falloff: 1.6 });
  set(byName('目'), headOnly);
  set(byName('眉'), headOnly);
  set(byName('口'), headOnly);
  set(byName('前髪'), [head, hairL, hairR], { falloff: 1.9 });
  set(byName('後ろ髪'), [head, backL, backR], { falloff: 2.0 });
  set(byName('体'), [hip, body, neck, armL, armR], { falloff: 1.7 });

  /* パラメータのキーフォームを仕込む */
  state.project = p;
  const P0 = n => p.params.find(x => x.role === n);
  const setB = (role, v, boneId, d) => {
    const prm = P0(role); if (!prm) return;
    const k = keyAt(prm, v);
    k.bones[boneId] = { rot: 0, tx: 0, ty: 0, sx: 1, sy: 1, ...d };
  };

  // 顔の向き（頭ボーンのローカル: x軸=上, y軸=右）
  setB('angleX', 30, head.id, { ty: 30, rot: -0.05 });
  setB('angleX', -30, head.id, { ty: -30, rot: 0.05 });
  setB('angleX', 30, neck.id, { ty: 9 });
  setB('angleX', -30, neck.id, { ty: -9 });
  setB('angleY', 30, head.id, { tx: -22 });
  setB('angleY', -30, head.id, { tx: 22 });
  setB('angleZ', 30, head.id, { rot: 0.24 });
  setB('angleZ', -30, head.id, { rot: -0.24 });
  setB('bodyX', 10, body.id, { ty: 16, rot: -0.02 });
  setB('bodyX', -10, body.id, { ty: -16, rot: 0.02 });
  setB('breath', 1, body.id, { sx: 1.028, sy: 1.012 });
  setB('sway', 1, hairL.id, { rot: 0.20 });
  setB('sway', 1, hairR.id, { rot: 0.20 });
  setB('sway', 1, backL.id, { rot: -0.08 });
  setB('sway', 1, backR.id, { rot: -0.08 });
  setB('sway', -1, hairL.id, { rot: -0.20 });
  setB('sway', -1, hairR.id, { rot: -0.20 });
  setB('sway', -1, backL.id, { rot: 0.08 });
  setB('sway', -1, backR.id, { rot: 0.08 });

  // 目の開閉（頂点をまぶたの高さへ潰す）
  bakeVerts(p, P0('eye'), byName('目'), 0, (x, y) => {
    const cy = 506;
    return [0, (cy - y) * 0.93];
  });
  // 眉の上下
  bakeVerts(p, P0('brow'), byName('眉'), 1, () => [0, -20]);
  bakeVerts(p, P0('brow'), byName('眉'), -1, (x, y) => [0, 12]);
  // 口の開閉（下側だけ下へ）
  bakeVerts(p, P0('mouth'), byName('口'), 1, (x, y) => {
    const t = Math.max(0, (y - 600) / 40);
    return [0, 26 * Math.min(1, t + 0.35)];
  });

  p.anim.dur = 4;
  state.project = p;
  dropCache();
  clearHistory();
  afterLoad();
  return p;
}

/** レイヤーの各頂点にずらし量を計算して、キーフォームへ入れる */
function bakeVerts(p, prm, layer, value, fn) {
  if (!prm || !layer) return;
  const k = keyAt(prm, value);
  const m = k.verts[layer.id] || (k.verts[layer.id] = {});
  const V = layer.mesh.verts;
  for (let i = 0; i < V.length / 2; i++) {
    const [dx, dy] = fn(V[i * 2], V[i * 2 + 1]);
    if (Math.abs(dx) > 0.02 || Math.abs(dy) > 0.02) m[i] = [dx, dy];
  }
}
