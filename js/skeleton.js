/* ============================================================
   skeleton.js — ボーン（骨）とウェイト（各頂点がどの骨に付いてくるか）
     ・ボーンは「元の姿勢（rest）」をモデル座標で持つ
     ・動かすときは各ボーンのローカルな差分（rot/tx/ty/sx/sy）を積む
     ・頂点は Σ w_i * (Wi * Ri⁻¹) * p でスキニング
   ============================================================ */

import { mMul, mInv, mTRS, mIdent, mApply, distSeg } from './geom.js';

export const newDelta = () => ({ rot: 0, tx: 0, ty: 0, sx: 1, sy: 1 });

export function addDelta(dst, src, k = 1) {
  dst.rot += src.rot * k;
  dst.tx  += src.tx  * k;
  dst.ty  += src.ty  * k;
  dst.sx  += (src.sx - 1) * k;
  dst.sy  += (src.sy - 1) * k;
  return dst;
}

export const deltaIsZero = d =>
  Math.abs(d.rot) < 1e-6 && Math.abs(d.tx) < 1e-4 && Math.abs(d.ty) < 1e-4 &&
  Math.abs(d.sx - 1) < 1e-5 && Math.abs(d.sy - 1) < 1e-5;

/** 親→子の順に並べ替える（描画・行列計算はこの順で回す） */
export function orderBones(bones) {
  const byId = new Map(bones.map(b => [b.id, b]));
  const out = [], seen = new Set();
  const visit = b => {
    if (!b || seen.has(b.id)) return;
    seen.add(b.id);
    if (b.parent && byId.has(b.parent)) visit(byId.get(b.parent));
    out.push(b);
  };
  bones.forEach(visit);
  return out;
}

/** rest（元の姿勢）のワールド行列 */
export const restMat = b => mTRS(b.x, b.y, b.ang, 1, 1);

/**
 * ボーンの姿勢を計算する。
 * @returns {{world:Map, skin:Map}} world=描画用のワールド行列 / skin=頂点変形用
 */
export function poseBones(bones, deltas) {
  const ord = orderBones(bones);
  const world = new Map(), skin = new Map();
  for (const b of ord) {
    const R = restMat(b);
    const parent = b.parent ? bones.find(x => x.id === b.parent) : null;
    const Wp = parent ? (world.get(parent.id) || mIdent()) : mIdent();
    const Rp = parent ? restMat(parent) : mIdent();
    const localRest = mMul(mInv(Rp), R);
    const d = deltas?.get(b.id);
    const D = d ? mTRS(d.tx, d.ty, d.rot, d.sx, d.sy) : mIdent();
    const W = mMul(mMul(Wp, localRest), D);
    world.set(b.id, W);
    skin.set(b.id, mMul(W, mInv(R)));
  }
  return { world, skin };
}

/** ボーンの先端（tail）位置 */
export function boneTail(b, W) {
  const m = W || restMat(b);
  return mApply(m, b.len, 0);
}

/* ---------------- ウェイトの自動割り当て ---------------- */

/**
 * 頂点ごとに、近いボーン最大4本へ重みを配る。
 * そのあとメッシュの辺を伝ってならし、まだらさを消す。
 */
export function autoWeights(mesh, bones, opt = {}) {
  const nv = mesh.verts.length / 2;
  const maxB = opt.maxBones ?? 4;
  const falloff = opt.falloff ?? 2.4;     // 最近ボーンの何倍の距離まで拾うか
  const weights = new Array(nv);

  if (!bones.length) {
    for (let i = 0; i < nv; i++) weights[i] = [];
    return weights;
  }

  const seg = bones.map(b => {
    const [tx, ty] = boneTail(b);
    return { id: b.id, ax: b.x, ay: b.y, bx: tx, by: ty };
  });

  for (let i = 0; i < nv; i++) {
    const x = mesh.verts[i * 2], y = mesh.verts[i * 2 + 1];
    const ds = seg.map(s => ({ id: s.id, d: distSeg(x, y, s.ax, s.ay, s.bx, s.by) }));
    ds.sort((a, b) => a.d - b.d);
    const dmin = Math.max(ds[0].d, 1e-3);
    const use = ds.filter(o => o.d <= dmin * falloff).slice(0, maxB);
    let sum = 0;
    const ws = use.map(o => { const w = 1 / Math.pow(o.d + dmin * 0.35, 2.4); sum += w; return w; });
    weights[i] = use.map((o, k) => [o.id, ws[k] / sum]);
  }

  smoothWeights(weights, mesh, opt.smooth ?? 3);
  return weights;
}

/** メッシュの辺づたいにウェイトを平均化する */
export function smoothWeights(weights, mesh, times = 2) {
  if (times <= 0) return weights;
  const nv = weights.length;
  const nb = [];
  for (let i = 0; i < nv; i++) nb.push(new Set());
  for (let t = 0; t < mesh.tris.length; t += 3) {
    const a = mesh.tris[t], b = mesh.tris[t + 1], c = mesh.tris[t + 2];
    nb[a].add(b); nb[a].add(c); nb[b].add(a); nb[b].add(c); nb[c].add(a); nb[c].add(b);
  }
  for (let pass = 0; pass < times; pass++) {
    const next = new Array(nv);
    for (let i = 0; i < nv; i++) {
      const acc = new Map();
      const push = (list, k) => { for (const [id, w] of list) acc.set(id, (acc.get(id) || 0) + w * k); };
      push(weights[i], 1.6);
      for (const j of nb[i]) push(weights[j], 1 / Math.max(1, nb[i].size));
      next[i] = normalizeW([...acc.entries()]);
    }
    for (let i = 0; i < nv; i++) weights[i] = next[i];
  }
  return weights;
}

/** 上位4本に絞って合計1にする */
export function normalizeW(list, maxB = 4) {
  list = list.filter(([, w]) => w > 0.004).sort((a, b) => b[1] - a[1]).slice(0, maxB);
  const s = list.reduce((t, [, w]) => t + w, 0);
  if (s <= 0) return [];
  return list.map(([id, w]) => [id, w / s]);
}

/* ---------------- スキニング ---------------- */

/**
 * 変形後の頂点座標を返す。
 * @param {number[]} verts  rest 状態のモデル座標
 * @param {Array} weights   頂点ごとの [[boneId, w], ...]
 * @param {Map} skin        poseBones() の skin
 * @param {Float32Array|null} offs パラメータ由来の頂点オフセット（rest座標に足す）
 * @param {Float32Array} out
 */
export function skin(verts, weights, skinMats, offs, out) {
  const nv = verts.length / 2;
  if (!out || out.length !== verts.length) out = new Float32Array(verts.length);
  for (let i = 0; i < nv; i++) {
    let x = verts[i * 2], y = verts[i * 2 + 1];
    if (offs) { x += offs[i * 2]; y += offs[i * 2 + 1]; }
    const ws = weights && weights[i];
    if (!ws || !ws.length) { out[i * 2] = x; out[i * 2 + 1] = y; continue; }
    let ox = 0, oy = 0;
    for (let k = 0; k < ws.length; k++) {
      const m = skinMats.get(ws[k][0]);
      if (!m) continue;
      const w = ws[k][1];
      ox += (m[0] * x + m[2] * y + m[4]) * w;
      oy += (m[1] * x + m[3] * y + m[5]) * w;
    }
    out[i * 2] = ox; out[i * 2 + 1] = oy;
  }
  return out;
}
