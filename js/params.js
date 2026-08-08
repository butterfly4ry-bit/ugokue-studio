/* ============================================================
   params.js — パラメータとキーフォーム
     Live2D のパラメータと同じ考え方。
     「角度X = -30 のときの形」「+30 のときの形」を覚えさせておくと
     途中の値はなめらかに混ぜて作られる。
     形の中身は ボーンの差分 と 頂点のずらし量 の2種類。
   ============================================================ */

import { clamp, smooth } from './geom.js';
import { newDelta, addDelta, deltaIsZero } from './skeleton.js';

let seq = 0;
export const uid = pre => `${pre}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function newParam(name, min, def, max, role = '') {
  return { id: uid('p'), name, min, def, max, value: def, role, keys: [] };
}

export const newKey = v => ({ v, bones: {}, verts: {} });

/** value の位置に対応するキーを（無ければ作って）返す */
export function keyAt(param, value) {
  const v = clamp(value, param.min, param.max);
  let hit = param.keys.find(k => Math.abs(k.v - v) < 1e-4);
  if (hit) return hit;
  // 初回は 最小・初期・最大 の3点を用意しておくと扱いやすい
  if (!param.keys.length) {
    const base = [param.min, param.def, param.max]
      .filter((x, i, a) => a.indexOf(x) === i)
      .sort((a, b) => a - b);
    param.keys = base.map(newKey);
    hit = param.keys.find(k => Math.abs(k.v - v) < 1e-4);
    if (hit) return hit;
  }
  const k = newKey(v);
  param.keys.push(k);
  param.keys.sort((a, b) => a.v - b.v);
  return k;
}

export function removeKey(param, key) {
  const i = param.keys.indexOf(key);
  if (i >= 0) param.keys.splice(i, 1);
}

/* ---------------- 補間 ---------------- */

/** value における前後キーと混合比を返す */
function span(param) {
  const ks = param.keys;
  if (!ks.length) return null;
  const v = clamp(param.value, param.min, param.max);
  if (v <= ks[0].v) return [ks[0], ks[0], 0];
  if (v >= ks[ks.length - 1].v) return [ks[ks.length - 1], ks[ks.length - 1], 0];
  for (let i = 0; i < ks.length - 1; i++) {
    if (v >= ks[i].v && v <= ks[i + 1].v) {
      const t = (v - ks[i].v) / (ks[i + 1].v - ks[i].v || 1);
      return [ks[i], ks[i + 1], smooth(t)];
    }
  }
  return [ks[0], ks[0], 0];
}

const mixNum = (a, b, t) => a + (b - a) * t;

/**
 * 全パラメータを合成する。
 * @param {object} project
 * @param {{skip?:string}} opt skip に paramId を渡すとそれだけ除外（編集時に使う）
 * @returns {{bd:Map<string,object>, vo:Map<string,Float32Array>}}
 */
export function composite(project, opt = {}) {
  const bd = new Map();
  const vo = new Map();
  const getD = id => { let d = bd.get(id); if (!d) bd.set(id, d = newDelta()); return d; };
  const getV = lid => {
    let a = vo.get(lid);
    if (!a) {
      const L = project.layers.find(l => l.id === lid);
      if (!L) return null;
      vo.set(lid, a = new Float32Array(L.mesh.verts.length));
    }
    return a;
  };

  // ベース（パラメータに属さない手付けの姿勢）
  applyForm(project.base, 1, getD, getV);

  for (const p of project.params) {
    if (opt.skip === p.id) continue;
    const sp = span(p);
    if (!sp) continue;
    const [a, b, t] = sp;
    if (a === b) applyForm(a, 1, getD, getV);
    else { applyForm(a, 1 - t, getD, getV); applyForm(b, t, getD, getV); }
  }
  return { bd, vo };
}

function applyForm(form, k, getD, getV) {
  if (!form || k === 0) return;
  for (const id in form.bones) addDelta(getD(id), form.bones[id], k);
  for (const lid in form.verts) {
    const arr = getV(lid);
    if (!arr) continue;
    const src = form.verts[lid];
    for (const i in src) {
      const idx = +i * 2;
      if (idx + 1 >= arr.length) continue;
      arr[idx] += src[i][0] * k;
      arr[idx + 1] += src[i][1] * k;
    }
  }
}

/* ---------------- 編集の書き戻し ---------------- */

/**
 * 「今この見た目にしたい」という目標から、選択中のキーへ差分を書き込む。
 * ほかのパラメータの寄与を引いてから入れるので、混ざっても破綻しない。
 */
export function writeBone(form, boneId, want, others) {
  const o = others || newDelta();
  form.bones[boneId] = {
    rot: want.rot - o.rot,
    tx: want.tx - o.tx,
    ty: want.ty - o.ty,
    sx: 1 + (want.sx - o.sx),
    sy: 1 + (want.sy - o.sy),
  };
  if (deltaIsZero(form.bones[boneId])) delete form.bones[boneId];
}

export function writeVert(form, layerId, idx, wantX, wantY, otherX, otherY) {
  const dx = wantX - (otherX || 0), dy = wantY - (otherY || 0);
  let m = form.verts[layerId];
  if (!m) m = form.verts[layerId] = {};
  if (Math.abs(dx) < 0.02 && Math.abs(dy) < 0.02) delete m[idx];
  else m[idx] = [dx, dy];
  if (!Object.keys(m).length) delete form.verts[layerId];
}

/** キーフォームに入っている中身の数（UI表示用） */
export function keySize(k) {
  let n = Object.keys(k.bones).length;
  for (const l in k.verts) n += Object.keys(k.verts[l]).length;
  return n;
}

/* ---------------- 標準パラメータ ---------------- */
export function defaultParams() {
  return [
    newParam('角度 X', -30, 0, 30, 'angleX'),
    newParam('角度 Y', -30, 0, 30, 'angleY'),
    newParam('角度 Z', -30, 0, 30, 'angleZ'),
    newParam('目の開閉', 0, 1, 1, 'eye'),
    newParam('眉', -1, 0, 1, 'brow'),
    newParam('口の開閉', 0, 0, 1, 'mouth'),
    newParam('体の回転 X', -10, 0, 10, 'bodyX'),
    newParam('呼吸', 0, 0, 1, 'breath'),
    newParam('髪の揺れ', -1, 0, 1, 'sway'),
  ];
}
