/* ============================================================
   delaunay.js — ドロネー三角形分割（Bowyer–Watson 法）
   点数は数百程度を想定。素直な実装で十分速い。
   ============================================================ */

/**
 * @param {number[]} pts  [x0,y0, x1,y1, ...]
 * @returns {number[]} 三角形の頂点インデックス列 [i,j,k, ...]
 */
export function triangulate(pts) {
  const n = pts.length >> 1;
  if (n < 3) return [];

  // 全点を包む巨大な三角形（スーパートライアングル）を用意する
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const x = pts[i * 2], y = pts[i * 2 + 1];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  const dx = maxX - minX || 1, dy = maxY - minY || 1;
  const dm = Math.max(dx, dy) * 20;
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

  // 作業用の座標配列（末尾3点がスーパートライアングル）
  const P = pts.slice();
  P.push(cx - dm, cy - dm, cx + dm, cy - dm, cx, cy + dm);
  const s0 = n, s1 = n + 1, s2 = n + 2;

  /** 三角形は {a,b,c, ccx,ccy,ccr2}（外接円つき） */
  const tris = [mkTri(P, s0, s1, s2)];

  for (let i = 0; i < n; i++) {
    const px = P[i * 2], py = P[i * 2 + 1];
    const edges = [];

    for (let t = tris.length - 1; t >= 0; t--) {
      const tr = tris[t];
      const ddx = px - tr.ccx, ddy = py - tr.ccy;
      if (ddx * ddx + ddy * ddy <= tr.ccr2) {
        edges.push(tr.a, tr.b, tr.b, tr.c, tr.c, tr.a);
        tris.splice(t, 1);
      }
    }

    // 2回以上出てくる辺は内部の辺なので捨て、輪郭だけ残す
    for (let e = 0; e < edges.length; e += 2) {
      const a = edges[e], b = edges[e + 1];
      if (a < 0) continue;
      let dup = false;
      for (let f = e + 2; f < edges.length; f += 2) {
        if ((edges[f] === b && edges[f + 1] === a) || (edges[f] === a && edges[f + 1] === b)) {
          edges[f] = edges[f + 1] = -1; dup = true;
        }
      }
      if (!dup) tris.push(mkTri(P, a, b, i));
    }
  }

  // スーパートライアングルに触れる三角形を除去して出力
  const out = [];
  for (const t of tris) {
    if (t.a >= n || t.b >= n || t.c >= n) continue;
    // 反時計回り／時計回りを揃える（面の裏表を出さないため）
    const ax = P[t.a * 2], ay = P[t.a * 2 + 1];
    const bx = P[t.b * 2], by = P[t.b * 2 + 1];
    const ccx = P[t.c * 2], ccy = P[t.c * 2 + 1];
    const cross = (bx - ax) * (ccy - ay) - (by - ay) * (ccx - ax);
    if (Math.abs(cross) < 1e-9) continue;            // 退化した三角形は捨てる
    if (cross > 0) out.push(t.a, t.b, t.c);
    else out.push(t.a, t.c, t.b);
  }
  return out;
}

function mkTri(P, a, b, c) {
  const ax = P[a * 2], ay = P[a * 2 + 1];
  const bx = P[b * 2], by = P[b * 2 + 1];
  const cx = P[c * 2], cy = P[c * 2 + 1];
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  let ux, uy;
  if (Math.abs(d) < 1e-12) {                          // ほぼ一直線 → 遠くに外接円を置く
    ux = 1e9; uy = 1e9;
  } else {
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    ux = (a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d;
    uy = (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d;
  }
  return { a, b, c, ccx: ux, ccy: uy, ccr2: (ax - ux) ** 2 + (ay - uy) ** 2 };
}
