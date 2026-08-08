/* ============================================================
   model.js — パラメータ → ボーン姿勢 → 頂点変形 をひとまとめに評価する
   ============================================================ */

import { composite } from './params.js';
import { poseBones, skin } from './skeleton.js';

const cache = new Map();   // layerId -> Float32Array

/**
 * @param {object} project
 * @param {{skip?:string}} opt
 * @returns {{verts:Map<string,Float32Array>, world:Map, skinMats:Map, bd:Map, vo:Map}}
 */
export function evaluate(project, opt = {}) {
  // rest: 変形前（メッシュ編集中はこちらを見せる）
  const { bd, vo } = opt.rest ? { bd: new Map(), vo: new Map() } : composite(project, opt);
  const { world, skin: skinMats } = poseBones(project.bones, bd);
  const verts = new Map();
  for (const L of project.layers) {
    let buf = cache.get(L.id);
    if (!buf || buf.length !== L.mesh.verts.length) {
      buf = new Float32Array(L.mesh.verts.length);
      cache.set(L.id, buf);
    }
    verts.set(L.id, skin(L.mesh.verts, L.weights, skinMats, vo.get(L.id), buf));
  }
  return { verts, world, skinMats, bd, vo };
}

export function dropCache(layerId) {
  if (layerId) cache.delete(layerId); else cache.clear();
}
