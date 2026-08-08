/* ============================================================
   geom.js — 2Dアフィン行列とベクトルの小道具
   行列は [a,b,c,d,e,f] の6要素。
     x' = a*x + c*y + e
     y' = b*x + d*y + f
   ============================================================ */

export const TAU = Math.PI * 2;

export const mIdent = () => [1, 0, 0, 1, 0, 0];

/** 行列の積 m*n（点には n → m の順で効く） */
export function mMul(m, n) {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function mInv(m) {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return mIdent();
  const id = 1 / det;
  return [
    m[3] * id, -m[1] * id,
    -m[2] * id, m[0] * id,
    (m[2] * m[5] - m[3] * m[4]) * id,
    (m[1] * m[4] - m[0] * m[5]) * id,
  ];
}

export function mApply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** 平行移動 → 回転 → 拡縮 の順に組んだ行列 */
export function mTRS(tx, ty, rot, sx = 1, sy = 1) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [c * sx, s * sx, -s * sy, c * sy, tx, ty];
}

export const mTrans = (tx, ty) => [1, 0, 0, 1, tx, ty];

/* ---------------- ベクトル ---------------- */
export const dist  = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
export const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
export const lerp  = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** 角度差を -π..π に畳む */
export function angDiff(a, b) {
  let d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/** 点 p から線分 ab への距離 */
export function distSeg(px, py, ax, ay, bx, by) {
  const vx = bx - ax, vy = by - ay;
  const L = vx * vx + vy * vy;
  let t = L > 1e-9 ? ((px - ax) * vx + (py - ay) * vy) / L : 0;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
}

/** 点が多角形（[x,y]の配列）の内側か — 交差数判定 */
export function inPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) &&
        px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

/** 三角形の内部か（重心座標） */
export function inTri(px, py, ax, ay, bx, by, cx, cy) {
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-12) return null;
  const u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
  const v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
  const w = 1 - u - v;
  return (u >= -0.001 && v >= -0.001 && w >= -0.001) ? [u, v, w] : null;
}

/** なめらかな 0→1（エルミート） */
export const smooth = t => t * t * (3 - 2 * t);
