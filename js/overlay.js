/* ============================================================
   overlay.js — キャンバスの上に重ねる編集用の表示
   （メッシュの網・頂点・ボーン・ウェイトの色・ブラシ円など）
   ============================================================ */

import { state, P, curLayer, curBone } from './state.js';
import { boneTail } from './skeleton.js';

export const toScreen = (cam, view, x, y) => [
  (x - cam.x) * cam.z + view.w / 2,
  (y - cam.y) * cam.z + view.h / 2,
];
export const toModel = (cam, view, sx, sy) => [
  (sx - view.w / 2) / cam.z + cam.x,
  (sy - view.h / 2) / cam.z + cam.y,
];

export function drawOverlay(ctx, view, dpr, ev) {
  const cam = state.cam, p = P();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, view.w, view.h);

  const S = (x, y) => toScreen(cam, view, x, y);

  /* --- モデルの枠 --- */
  const [x0, y0] = S(0, 0), [x1, y1] = S(p.size.w, p.size.h);
  ctx.strokeStyle = 'rgba(122,162,255,.30)';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 6]);
  ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  ctx.setLineDash([]);

  const L = curLayer();
  const showMeshNow = state.showMesh && (state.mode === 'mesh' || state.mode === 'bone' || state.mode === 'param');

  /* --- メッシュ --- */
  if (showMeshNow && L && L.mesh.tris.length) {
    const V = ev.verts.get(L.id) || L.mesh.verts;
    const tris = L.mesh.tris;

    if (state.showWeight && curBone()) {
      drawWeights(ctx, S, L, V, curBone().id);
    }

    ctx.lineWidth = 1;
    ctx.strokeStyle = state.mode === 'mesh' ? 'rgba(110,231,200,.55)' : 'rgba(110,231,200,.26)';
    ctx.beginPath();
    for (let i = 0; i < tris.length; i += 3) {
      const a = tris[i] * 2, b = tris[i + 1] * 2, c = tris[i + 2] * 2;
      const [ax, ay] = S(V[a], V[a + 1]);
      const [bx, by] = S(V[b], V[b + 1]);
      const [cx, cy] = S(V[c], V[c + 1]);
      ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(cx, cy); ctx.closePath();
    }
    ctx.stroke();

    // 頂点
    const selSet = new Set(state.sel.verts);
    const r = state.mode === 'mesh' || state.mode === 'param' ? 3.4 : 2.2;
    for (let i = 0; i < V.length; i += 2) {
      const [sx, sy] = S(V[i], V[i + 1]);
      if (sx < -20 || sy < -20 || sx > view.w + 20 || sy > view.h + 20) continue;
      const on = selSet.has(i / 2);
      ctx.beginPath();
      ctx.arc(sx, sy, on ? r + 2.2 : r, 0, 6.2832);
      ctx.fillStyle = on ? '#ffd166' : 'rgba(110,231,200,.85)';
      ctx.fill();
      if (on) { ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke(); }
    }
  }

  /* --- ボーン --- */
  if (state.showBone && (state.mode === 'bone' || state.mode === 'param')) {
    for (const b of p.bones) {
      const W = ev.world.get(b.id);
      if (!W) continue;
      const hx = W[4], hy = W[5];
      const [tx, ty] = boneTail(b, W);
      const [sx, sy] = S(hx, hy);
      const [ex, ey] = S(tx, ty);
      const sel = state.sel.bone === b.id;

      // 親とのつながり
      if (b.parent) {
        const Wp = ev.world.get(b.parent);
        if (Wp) {
          const [px, py] = S(Wp[4], Wp[5]);
          ctx.strokeStyle = 'rgba(255,209,102,.22)';
          ctx.setLineDash([3, 4]); ctx.lineWidth = 1;
          ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(sx, sy); ctx.stroke();
          ctx.setLineDash([]);
        }
      }

      // 骨本体（細長い菱形）
      const dx = ex - sx, dy = ey - sy, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len, px2 = -uy, py2 = ux;
      const wdt = Math.max(3, Math.min(11, len * 0.16));
      const kx = sx + ux * len * 0.22, ky = sy + uy * len * 0.22;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(kx + px2 * wdt, ky + py2 * wdt);
      ctx.lineTo(ex, ey);
      ctx.lineTo(kx - px2 * wdt, ky - py2 * wdt);
      ctx.closePath();
      ctx.fillStyle = sel ? 'rgba(255,209,102,.85)' : 'rgba(255,209,102,.34)';
      ctx.fill();
      ctx.strokeStyle = sel ? '#fff3cf' : 'rgba(255,209,102,.75)';
      ctx.lineWidth = sel ? 1.6 : 1;
      ctx.stroke();

      // 根元の丸
      ctx.beginPath(); ctx.arc(sx, sy, sel ? 6 : 4.4, 0, 6.2832);
      ctx.fillStyle = sel ? '#ffd166' : 'rgba(30,26,14,.9)';
      ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 1.4;
      ctx.fill(); ctx.stroke();

      if (sel) {
        ctx.beginPath(); ctx.arc(ex, ey, 5, 0, 6.2832);
        ctx.fillStyle = '#fff'; ctx.fill();
        ctx.font = '11px -apple-system,sans-serif';
        ctx.fillStyle = '#ffe9b0';
        ctx.fillText(b.name, sx + 9, sy - 8);
      }
    }
  }

  /* --- ブラシ --- */
  if (state.mode === 'bone' && state.tool === 'weight' && ev.pointer) {
    const [bx, by] = ev.pointer;
    ctx.beginPath();
    ctx.arc(bx, by, state.brush.size * 0.5 * cam.z, 0, 6.2832);
    ctx.strokeStyle = 'rgba(255,255,255,.7)'; ctx.lineWidth = 1.5; ctx.stroke();
  }

  /* --- 矩形選択 --- */
  if (ev.marquee) {
    const [ax, ay, bx2, by2] = ev.marquee;
    ctx.strokeStyle = 'rgba(122,162,255,.9)';
    ctx.fillStyle = 'rgba(122,162,255,.14)';
    ctx.lineWidth = 1;
    ctx.fillRect(ax, ay, bx2 - ax, by2 - ay);
    ctx.strokeRect(ax, ay, bx2 - ax, by2 - ay);
  }

  /* --- ボーン作成中のガイド --- */
  if (ev.boneDraft) {
    const [ax, ay, bx2, by2] = ev.boneDraft;
    ctx.strokeStyle = '#ffd166'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx2, by2); ctx.stroke();
    ctx.beginPath(); ctx.arc(ax, ay, 5, 0, 6.2832); ctx.fillStyle = '#ffd166'; ctx.fill();
  }
}

/** 選択ボーンのウェイトを三角形ごとに色で見せる */
function drawWeights(ctx, S, L, V, boneId) {
  const wmap = i => {
    const ws = L.weights?.[i];
    if (!ws) return 0;
    for (const [id, w] of ws) if (id === boneId) return w;
    return 0;
  };
  const tris = L.mesh.tris;
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    const w = (wmap(a) + wmap(b) + wmap(c)) / 3;
    if (w < 0.01) continue;
    const [ax, ay] = S(V[a * 2], V[a * 2 + 1]);
    const [bx, by] = S(V[b * 2], V[b * 2 + 1]);
    const [cx, cy] = S(V[c * 2], V[c * 2 + 1]);
    const hue = 220 - w * 220;              // 青(0) → 赤(1)
    ctx.fillStyle = `hsla(${hue},85%,55%,${0.16 + w * 0.5})`;
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(cx, cy); ctx.closePath();
    ctx.fill();
  }
}
