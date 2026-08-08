/* ============================================================
   editor.js — キャンバス上の指の操作をぜんぶ受け持つ
     2本指 … いつでも 平行移動＋拡大縮小
     1本指 … いまのモードと道具に応じた編集
   ============================================================ */

import { state, P, curLayer, curBone, editForm, snapshot, bus } from './state.js';
import { toModel } from './overlay.js';
import { mInv, mMul, mApply, mIdent, clamp, dist2, inTri, distSeg } from './geom.js';
import { boneTail, newDelta, autoWeights, normalizeW, restMat } from './skeleton.js';
import { writeBone, writeVert, uid } from './params.js';
import { retriangulate } from './mesh.js';
import { invalidate } from './renderer.js';
import { dropCache } from './model.js';

/** モードごとに使える道具 */
export const TOOLS = {
  parts: [['pan', '✋', '移動'], ['lmove', '✥', 'パーツ'], ['lscale', '⤢', '拡縮'], ['lrot', '⟳', '回転']],
  mesh:  [['pan', '✋', '移動'], ['vmove', '●', '頂点'], ['vadd', '＋', '追加'], ['vdel', '－', '削除'], ['vsel', '▢', '範囲']],
  bone:  [['pan', '✋', '移動'], ['bsel', '⇱', '選択'], ['badd', '✚', '追加'], ['wpaint', '🖌', '塗る'], ['werase', '◌', '消す']],
  param: [['pan', '✋', '移動'], ['pose', '🦴', 'ボーン'], ['warp', '●', '頂点']],
  anim:  [['pan', '✋', '移動']],
  out:   [['pan', '✋', '移動']],
};

const ptrs = new Map();
let view = { w: 1, h: 1 };
let ev = null;                 // main.js が渡してくる最新の評価結果
let drag = null;
export const uiState = { marquee: null, boneDraft: null, pointer: null };

export function setView(v) { view = v; }
export function setEval(e) { ev = e; }

/**
 * 指の受け口。ステージ全体ではなく描画キャンバスに付けること。
 * ステージに付けると、上に重ねているツールバーのタップまで
 * ここで preventDefault してしまい、ボタンが押せなくなる。
 */
export function attach(el) {
  el.addEventListener('pointerdown', onDown, { passive: false });
  el.addEventListener('pointermove', onMove, { passive: false });
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('wheel', onWheel, { passive: false });
}

const local = e => {
  const r = e.currentTarget.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
};
const M = (sx, sy) => toModel(state.cam, view, sx, sy);

/* ============================================================
   ポインタ入口
   ============================================================ */
function onDown(e) {
  e.preventDefault();
  const [sx, sy] = local(e);
  ptrs.set(e.pointerId, { sx, sy });
  try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch { /* 端末によっては失敗する */ }

  if (ptrs.size === 2) { startPinch(); return; }
  if (ptrs.size > 2) return;

  const [mx, my] = M(sx, sy);
  uiState.pointer = [sx, sy];
  const t = state.tool;

  if (t === 'pan') { drag = { kind: 'pan', sx, sy, cam: { ...state.cam } }; return; }

  switch (state.mode) {
    case 'parts': startParts(mx, my, sx, sy, t); break;
    case 'mesh':  startMesh(mx, my, sx, sy, t); break;
    case 'bone':  startBone(mx, my, sx, sy, t); break;
    case 'param': startParam(mx, my, sx, sy, t); break;
    default:      drag = { kind: 'pan', sx, sy, cam: { ...state.cam } };
  }
}

function onMove(e) {
  const rec = ptrs.get(e.pointerId);
  if (!rec) return;
  e.preventDefault();
  const [sx, sy] = local(e);
  rec.sx = sx; rec.sy = sy;
  uiState.pointer = [sx, sy];

  if (ptrs.size >= 2) { movePinch(); return; }
  if (!drag) return;
  const [mx, my] = M(sx, sy);

  switch (drag.kind) {
    case 'pan':    doPan(sx, sy); break;
    case 'lmove':  doLayerMove(mx, my); break;
    case 'lscale': doLayerScale(sy); break;
    case 'lrot':   doLayerRot(sx); break;
    case 'vmove':  doVertMove(mx, my); break;
    case 'vsel':   uiState.marquee = [drag.sx, drag.sy, sx, sy]; break;
    case 'bmove':  doBoneMove(mx, my); break;
    case 'blen':   doBoneTail(mx, my); break;
    case 'badd':   uiState.boneDraft = [drag.sx, drag.sy, sx, sy]; break;
    case 'paint':  doPaint(mx, my); break;
    case 'pose':   doPose(sx, sy, mx, my); break;
    case 'warp':   doWarp(mx, my); break;
  }
  bus.emit('render');
}

function onUp(e) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (ptrs.size >= 1) { drag = null; startPinch(); return; }

  if (drag?.kind === 'vsel') finishMarquee();
  if (drag?.kind === 'badd') finishBone();
  if (drag?.kind === 'vmove' || drag?.kind === 'warp' || drag?.kind === 'pose') state.sel.verts = drag.keepSel || state.sel.verts;
  uiState.marquee = null; uiState.boneDraft = null; uiState.pointer = null;
  drag = null;
  bus.emit('change');
}

function onWheel(e) {
  e.preventDefault();
  const [sx, sy] = local(e);
  const k = Math.exp(-e.deltaY * 0.0016);
  zoomAt(sx, sy, k);
  bus.emit('render');
}

/* ============================================================
   カメラ
   ============================================================ */
let pinch = null;
function startPinch() {
  const a = [...ptrs.values()];
  if (a.length < 2) { pinch = null; return; }
  drag = null;
  pinch = {
    d: Math.hypot(a[0].sx - a[1].sx, a[0].sy - a[1].sy) || 1,
    cx: (a[0].sx + a[1].sx) / 2, cy: (a[0].sy + a[1].sy) / 2,
    cam: { ...state.cam },
  };
}
function movePinch() {
  if (!pinch) { startPinch(); return; }
  const a = [...ptrs.values()];
  if (a.length < 2) return;
  const d = Math.hypot(a[0].sx - a[1].sx, a[0].sy - a[1].sy) || 1;
  const cx = (a[0].sx + a[1].sx) / 2, cy = (a[0].sy + a[1].sy) / 2;
  const k = d / pinch.d;
  const z = clamp(pinch.cam.z * k, 0.03, 12);
  // 指の中心が動かないようにカメラを合わせる
  const mx = (pinch.cx - view.w / 2) / pinch.cam.z + pinch.cam.x;
  const my = (pinch.cy - view.h / 2) / pinch.cam.z + pinch.cam.y;
  state.cam.z = z;
  state.cam.x = mx - (cx - view.w / 2) / z;
  state.cam.y = my - (cy - view.h / 2) / z;
  bus.emit('render');
}
function doPan(sx, sy) {
  state.cam.x = drag.cam.x - (sx - drag.sx) / state.cam.z;
  state.cam.y = drag.cam.y - (sy - drag.sy) / state.cam.z;
}
export function zoomAt(sx, sy, k) {
  const cam = state.cam;
  const mx = (sx - view.w / 2) / cam.z + cam.x;
  const my = (sy - view.h / 2) / cam.z + cam.y;
  cam.z = clamp(cam.z * k, 0.03, 12);
  cam.x = mx - (sx - view.w / 2) / cam.z;
  cam.y = my - (sy - view.h / 2) / cam.z;
}
export function fitView() {
  const p = P();
  state.cam.z = Math.min(view.w / (p.size.w * 1.12), view.h / (p.size.h * 1.12));
  state.cam.x = p.size.w / 2;
  state.cam.y = p.size.h / 2;
}

/* ============================================================
   パーツ（レイヤー）
   ============================================================ */
function startParts(mx, my, sx, sy, t) {
  const hit = hitLayer(mx, my);
  if (t === 'lmove' || t === 'lscale' || t === 'lrot') {
    if (hit && hit !== state.sel.layer && t === 'lmove') state.sel.layer = hit;
    const L = curLayer();
    if (!L) return;
    snapshot('layer-xform');
    drag = {
      kind: t, sx, sy, mx, my,
      base: L.mesh.verts.slice(),
      polyBase: L.mesh.poly.map(ring => ring.map(q => q.slice())),
      c: centroid(L.mesh.verts),
    };
  } else {
    if (hit) { state.sel.layer = hit; bus.emit('change'); }
  }
}

function centroid(v) {
  let x = 0, y = 0;
  for (let i = 0; i < v.length; i += 2) { x += v[i]; y += v[i + 1]; }
  const n = v.length / 2 || 1;
  return [x / n, y / n];
}

/** レイヤーの全頂点と輪郭に同じ変換をかける */
function xformLayer(L, fn) {
  for (let i = 0; i < L.mesh.verts.length; i += 2) {
    const [x, y] = fn(drag.base[i], drag.base[i + 1]);
    L.mesh.verts[i] = x; L.mesh.verts[i + 1] = y;
  }
  L.mesh.poly = drag.polyBase.map(ring => ring.map(([x, y]) => fn(x, y)));
}

function doLayerMove(mx, my) {
  const L = curLayer(); if (!L) return;
  const dx = mx - drag.mx, dy = my - drag.my;
  xformLayer(L, (x, y) => [x + dx, y + dy]);
}

function doLayerScale(sy) {
  const L = curLayer(); if (!L) return;
  const k = clamp(1 + (drag.sy - sy) / 220, 0.05, 20);
  const [cx, cy] = drag.c;
  xformLayer(L, (x, y) => [cx + (x - cx) * k, cy + (y - cy) * k]);
}

function doLayerRot(sx) {
  const L = curLayer(); if (!L) return;
  const a = (sx - drag.sx) / 140;
  const c = Math.cos(a), s = Math.sin(a);
  const [cx, cy] = drag.c;
  xformLayer(L, (x, y) => {
    const px = x - cx, py = y - cy;
    return [cx + px * c - py * s, cy + px * s + py * c];
  });
}

/** モデル座標の点がどのレイヤーの上にあるか（手前から探す） */
export function hitLayer(mx, my) {
  const p = P();
  for (let i = p.layers.length - 1; i >= 0; i--) {
    const L = p.layers[i];
    if (!L.visible) continue;
    const V = ev?.verts.get(L.id) || L.mesh.verts;
    const T = L.mesh.tris;
    for (let k = 0; k < T.length; k += 3) {
      const a = T[k] * 2, b = T[k + 1] * 2, c = T[k + 2] * 2;
      if (inTri(mx, my, V[a], V[a + 1], V[b], V[b + 1], V[c], V[c + 1])) return L.id;
    }
  }
  return null;
}

/* ============================================================
   メッシュ編集（rest 座標をいじる）
   ============================================================ */
const tolM = () => 16 / state.cam.z;

function nearestVert(L, V, mx, my, tol) {
  let best = -1, bd = tol * tol;
  for (let i = 0; i < V.length; i += 2) {
    const d = dist2(mx, my, V[i], V[i + 1]);
    if (d < bd) { bd = d; best = i / 2; }
  }
  return best;
}

function startMesh(mx, my, sx, sy, t) {
  const L = curLayer(); if (!L) return;
  const V = L.mesh.verts;

  if (t === 'vadd') {
    const uv = uvAt(L, mx, my);
    if (!uv) return;                       // メッシュの外は追加できない
    snapshot('vert-add');
    L.mesh.verts.push(mx, my);
    L.mesh.uvs.push(uv[0], uv[1]);
    retriangulate(L.mesh);
    rebuildWeightsSoft(L);
    invalidate(L.id); dropCache(L.id);
    bus.emit('change');
    return;
  }
  if (t === 'vdel') {
    const i = nearestVert(L, V, mx, my, tolM());
    if (i < 0) return;
    snapshot('vert-del');
    L.mesh.verts.splice(i * 2, 2);
    L.mesh.uvs.splice(i * 2, 2);
    if (L.weights) L.weights.splice(i, 1);
    retriangulate(L.mesh);
    invalidate(L.id); dropCache(L.id);
    bus.emit('change');
    return;
  }
  if (t === 'vsel') { drag = { kind: 'vsel', sx, sy }; return; }

  // vmove
  const i = nearestVert(L, V, mx, my, tolM());
  if (i < 0) { state.sel.verts = []; return; }
  if (!state.sel.verts.includes(i)) state.sel.verts = [i];
  snapshot('vert-move');
  drag = {
    kind: 'vmove', mx, my,
    base: state.sel.verts.map(k => [k, V[k * 2], V[k * 2 + 1]]),
    keepSel: state.sel.verts.slice(),
  };
}

function doVertMove(mx, my) {
  const L = curLayer(); if (!L) return;
  const dx = mx - drag.mx, dy = my - drag.my;
  for (const [k, x, y] of drag.base) {
    L.mesh.verts[k * 2] = x + dx;
    L.mesh.verts[k * 2 + 1] = y + dy;
  }
  dropCache(L.id);
}

function finishMarquee() {
  const L = curLayer(); if (!L || !uiState.marquee) return;
  const [ax, ay, bx, by] = uiState.marquee;
  const [x0, y0] = M(Math.min(ax, bx), Math.min(ay, by));
  const [x1, y1] = M(Math.max(ax, bx), Math.max(ay, by));
  const V = ev?.verts.get(L.id) || L.mesh.verts;
  const sel = [];
  for (let i = 0; i < V.length; i += 2) {
    if (V[i] >= x0 && V[i] <= x1 && V[i + 1] >= y0 && V[i + 1] <= y1) sel.push(i / 2);
  }
  state.sel.verts = sel;
}

/** rest 座標 (mx,my) が乗っている三角形から UV を割り出す */
function uvAt(L, mx, my) {
  const V = L.mesh.verts, T = L.mesh.tris, U = L.mesh.uvs;
  for (let k = 0; k < T.length; k += 3) {
    const a = T[k], b = T[k + 1], c = T[k + 2];
    const bc = inTri(mx, my, V[a * 2], V[a * 2 + 1], V[b * 2], V[b * 2 + 1], V[c * 2], V[c * 2 + 1]);
    if (!bc) continue;
    const [u, v, w] = bc;
    return [
      U[a * 2] * u + U[b * 2] * v + U[c * 2] * w,
      U[a * 2 + 1] * u + U[b * 2 + 1] * v + U[c * 2 + 1] * w,
    ];
  }
  return null;
}

/** 頂点が増えたら、近くの頂点のウェイトをコピーしておく */
function rebuildWeightsSoft(L) {
  if (!L.weights) return;
  const n = L.mesh.verts.length / 2;
  while (L.weights.length < n) {
    const i = L.weights.length;
    const x = L.mesh.verts[i * 2], y = L.mesh.verts[i * 2 + 1];
    let best = -1, bd = Infinity;
    for (let k = 0; k < L.weights.length; k++) {
      const d = dist2(x, y, L.mesh.verts[k * 2], L.mesh.verts[k * 2 + 1]);
      if (d < bd) { bd = d; best = k; }
    }
    L.weights.push(best >= 0 ? L.weights[best].map(a => a.slice()) : []);
  }
}

/* ============================================================
   ボーン
   ============================================================ */
function hitBone(mx, my, tol) {
  const p = P();
  let best = null, bd = tol;
  for (const b of p.bones) {
    const W = ev?.world.get(b.id);
    const hx = W ? W[4] : b.x, hy = W ? W[5] : b.y;
    const [tx, ty] = boneTail(b, W);
    const d = distSeg(mx, my, hx, hy, tx, ty);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function startBone(mx, my, sx, sy, t) {
  const p = P();
  if (t === 'badd') { drag = { kind: 'badd', sx, sy, mx, my }; return; }

  if (t === 'wpaint' || t === 'werase') {
    if (!curBone() || !curLayer()) return;
    snapshot('weight-paint');
    drag = { kind: 'paint', sign: t === 'wpaint' ? 1 : -1 };
    doPaint(mx, my);
    return;
  }

  // bsel: ボーンを選ぶ / 根元をつかんで移動 / 先端で長さと向き
  const b = hitBone(mx, my, tolM());
  if (!b) { state.sel.bone = null; bus.emit('change'); return; }
  state.sel.bone = b.id;
  bus.emit('change');
  const [tx, ty] = boneTail(b);
  if (dist2(mx, my, tx, ty) < dist2(mx, my, b.x, b.y)) {
    snapshot('bone-edit');
    drag = { kind: 'blen', b };
  } else {
    snapshot('bone-edit');
    drag = { kind: 'bmove', b, dx: b.x - mx, dy: b.y - my };
  }
}

function doBoneMove(mx, my) {
  const b = drag.b;
  b.x = mx + drag.dx; b.y = my + drag.dy;
}
function doBoneTail(mx, my) {
  const b = drag.b;
  b.ang = Math.atan2(my - b.y, mx - b.x);
  b.len = Math.max(8, Math.hypot(mx - b.x, my - b.y));
}

function finishBone() {
  if (!uiState.boneDraft) return;
  const [ax, ay, bx, by] = uiState.boneDraft;
  const [x0, y0] = M(ax, ay), [x1, y1] = M(bx, by);
  const len = Math.hypot(x1 - x0, y1 - y0);
  if (len < 10 / state.cam.z) return;
  snapshot('bone-add');
  const p = P();
  const b = {
    id: uid('b'),
    name: `ボーン${p.bones.length + 1}`,
    parent: state.sel.bone || null,
    x: x0, y: y0,
    ang: Math.atan2(y1 - y0, x1 - x0),
    len,
  };
  p.bones.push(b);
  state.sel.bone = b.id;
  bus.emit('change');
}

function doPaint(mx, my) {
  const L = curLayer(), b = curBone();
  if (!L || !b || !L.weights) return;
  const r = state.brush.size * 0.5;
  const V = ev?.verts.get(L.id) || L.mesh.verts;
  const st = state.brush.strength * drag.sign;
  let changed = false;
  for (let i = 0; i < L.mesh.verts.length / 2; i++) {
    const d = Math.hypot(V[i * 2] - mx, V[i * 2 + 1] - my);
    if (d > r) continue;
    const fall = 1 - (d / r) ** 2;
    const list = (L.weights[i] || []).map(a => a.slice());
    let cur = 0;
    for (const w of list) if (w[0] === b.id) cur = w[1];
    let next = clamp(cur + st * fall * 0.34, 0, 1);
    if (Math.abs(next - cur) < 1e-4) continue;
    changed = true;
    const rest = 1 - next;
    const others = list.filter(w => w[0] !== b.id);
    const os = others.reduce((t, w) => t + w[1], 0);
    const out = others.map(w => [w[0], os > 1e-6 ? (w[1] / os) * rest : rest / Math.max(1, others.length)]);
    if (next > 0.0005) out.push([b.id, next]);
    L.weights[i] = normalizeW(out);
  }
  if (changed) dropCache(L.id);
}

/** レイヤー全体のウェイトを自動で振り直す */
export function applyAutoWeights(layer, opt) {
  const p = P();
  layer.weights = autoWeights(layer.mesh, p.bones, opt);
  dropCache(layer.id);
}

/* ============================================================
   パラメータ編集（ポーズ／ワープ）
   ============================================================ */
const sub = (a, b) => ({
  rot: a.rot - b.rot, tx: a.tx - b.tx, ty: a.ty - b.ty,
  sx: a.sx - (b.sx - 1), sy: a.sy - (b.sy - 1),
});

function startParam(mx, my, sx, sy, t) {
  if (t === 'pose') {
    const b = hitBone(mx, my, tolM());
    if (!b) { state.sel.bone = null; bus.emit('change'); return; }
    state.sel.bone = b.id;
    const form = editForm(true);
    const total = ev.bd.get(b.id) || newDelta();
    const part = form.bones[b.id] || newDelta();
    const W = ev.world.get(b.id);
    const hx = W ? W[4] : b.x, hy = W ? W[5] : b.y;
    const [tx, ty] = boneTail(b, W);
    const grabTail = dist2(mx, my, tx, ty) < dist2(mx, my, hx, hy);
    snapshot('pose');
    drag = {
      kind: 'pose', b, form, grabTail,
      others: sub(total, part),
      start: { ...total },
      hx, hy, mx, my,
      axis: localAxis(b),
      a0: Math.atan2(my - hy, mx - hx),
    };
    bus.emit('change');
    return;
  }
  if (t === 'warp') {
    const L = curLayer(); if (!L) return;
    const V = ev.verts.get(L.id) || L.mesh.verts;
    const i = nearestVert(L, V, mx, my, tolM());
    if (i < 0) { state.sel.verts = []; return; }
    if (!state.sel.verts.includes(i)) state.sel.verts = [i];
    const form = editForm(true);
    snapshot('warp');
    const vo = ev.vo.get(L.id);
    drag = {
      kind: 'warp', L, form, mx, my,
      keepSel: state.sel.verts.slice(),
      items: state.sel.verts.map(k => {
        const totX = vo ? vo[k * 2] : 0, totY = vo ? vo[k * 2 + 1] : 0;
        const cur = form.verts[L.id]?.[k] || [0, 0];
        const inv = mInv(blendMat(L, k));
        return { k, totX, totY, otherX: totX - cur[0], otherY: totY - cur[1], inv, px: V[k * 2], py: V[k * 2 + 1] };
      }),
    };
  }
}

/** 頂点にかかっている合成行列 */
function blendMat(L, i) {
  const ws = L.weights?.[i];
  if (!ws || !ws.length || !ev) return [1, 0, 0, 1, 0, 0];
  const m = [0, 0, 0, 0, 0, 0];
  let tot = 0;
  for (const [id, w] of ws) {
    const s = ev.skinMats.get(id);
    if (!s) continue;
    for (let k = 0; k < 6; k++) m[k] += s[k] * w;
    tot += w;
  }
  if (tot < 1e-5) return [1, 0, 0, 1, 0, 0];
  if (Math.abs(tot - 1) > 1e-4) { for (let k = 0; k < 6; k++) m[k] /= tot; }
  return m;
}

function doPose(sx, sy, mx, my) {
  const d = drag;
  const want = { ...d.start };
  if (d.grabTail) {
    const a = Math.atan2(my - d.hy, mx - d.hx);
    want.rot = d.start.rot + (a - d.a0);
  } else {
    // 根元をつかんだら平行移動。ボーンのローカル軸に分解して入れる
    const [c, s] = d.axis;
    const gx = mx - d.mx, gy = my - d.my;
    want.tx = d.start.tx + (gx * c + gy * s);
    want.ty = d.start.ty + (-gx * s + gy * c);
  }
  writeBone(d.form, d.b.id, want, d.others);
}

/** ボーンのローカル座標系が、いまワールドでどちらを向いているか */
function localAxis(b) {
  const R = restMat(b);
  const parent = b.parent ? P().bones.find(x => x.id === b.parent) : null;
  const Wp = parent ? (ev?.world.get(parent.id) || mIdent()) : mIdent();
  const Rp = parent ? restMat(parent) : mIdent();
  const M = mMul(mMul(Wp, mInv(Rp)), R);
  const L = Math.hypot(M[0], M[1]) || 1;
  return [M[0] / L, M[1] / L];
}

function doWarp(mx, my) {
  const d = drag;
  const dx = mx - d.mx, dy = my - d.my;
  for (const it of d.items) {
    // 画面上の移動量を、rest 座標でのずらし量に戻す
    const [rx, ry] = mApply(it.inv, it.px + dx, it.py + dy);
    const [ox, oy] = mApply(it.inv, it.px, it.py);
    const wantX = it.totX + (rx - ox), wantY = it.totY + (ry - oy);
    writeVert(d.form, d.L.id, it.k, wantX, wantY, it.otherX, it.otherY);
  }
}
