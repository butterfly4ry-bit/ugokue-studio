/* ============================================================
   mesh.js — 画像から自動でメッシュ（三角形の網）を作る
     1. 透明度をしきい値で2値化
     2. 輪郭をたどる（ムーア近傍追跡）
     3. 輪郭を間引き＋等間隔に打ち直し＋少し外へ広げる
     4. 内側に点をばらまく
     5. ドロネー分割して、輪郭の外に出た三角形を捨てる
   ============================================================ */

import { triangulate } from './delaunay.js';
import { inPoly, dist } from './geom.js';

/* ---------- 1. 2値マスクを作る ---------- */
function buildMask(src, maxSide, alphaTh) {
  const w0 = src.width, h0 = src.height;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const w = Math.max(8, Math.round(w0 * k)), h = Math.max(8, Math.round(h0 * k));
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  cx.drawImage(src, 0, 0, w, h);
  const d = cx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  let filled = 0;
  for (let i = 0; i < w * h; i++) {
    if (d[i * 4 + 3] >= alphaTh) { mask[i] = 1; filled++; }
  }
  return { mask, w, h, filled, scale: w0 / w };
}

/* ---------- 2. かたまり分け＋輪郭追跡 ---------- */
const DIRS = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];

/**
 * つながっているピクセルごとに番号をふる（両目のように離れた形に対応するため）。
 * 走査は左上からなので、各かたまりの開始点はそのまま「最上段のいちばん左」になる。
 */
function labelBlobs(mask, w, h) {
  const lab = new Int32Array(w * h);
  const blobs = [];
  const stack = [];
  let id = 0;
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || lab[i]) continue;
    id++;
    let area = 0;
    lab[i] = id; stack.push(i);
    while (stack.length) {
      const j = stack.pop(); area++;
      const x = j % w, y = (j / w) | 0;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx;
        if (mask[k] && !lab[k]) { lab[k] = id; stack.push(k); }
      }
    }
    blobs.push({ id, area, sx: i % w, sy: (i / w) | 0 });
  }
  return { lab, blobs };
}

function traceContour(lab, w, h, id, sx, sy) {
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h) ? 0 : (lab[y * w + x] === id ? 1 : 0);
  const pts = [[sx, sy]];
  let bx = sx, by = sy, cdir = 4;                   // 直前に来た方向（左から入った想定）
  const limit = w * h * 4;
  for (let step = 0; step < limit; step++) {
    let found = false;
    for (let k = 1; k <= 8; k++) {
      const d = (cdir + k) % 8;
      const nx = bx + DIRS[d][0], ny = by + DIRS[d][1];
      if (at(nx, ny)) {
        cdir = (d + 5) % 8;                          // 来た方向を更新
        bx = nx; by = ny; pts.push([bx, by]); found = true; break;
      }
    }
    if (!found) break;                               // 孤立点
    if (bx === sx && by === sy && pts.length > 3) break;
  }
  return pts.length > 6 ? pts : null;
}

/* ---------- 3. ならす・等間隔化・外側へ膨らませる ---------- */

/** 輪郭のギザギザ（ピクセルの階段）を移動平均でならす。閉じた輪として扱う */
function smoothPath(pts, times = 3) {
  let cur = pts;
  const n0 = cur.length;
  if (n0 > 3 && cur[0][0] === cur[n0 - 1][0] && cur[0][1] === cur[n0 - 1][1]) cur = cur.slice(0, -1);
  for (let t = 0; t < times; t++) {
    const n = cur.length, out = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = cur[(i - 1 + n) % n], b = cur[i], c = cur[(i + 1) % n];
      out[i] = [(a[0] + 2 * b[0] + c[0]) / 4, (a[1] + 2 * b[1] + c[1]) / 4];
    }
    cur = out;
  }
  return cur;
}

function resample(poly, spacing) {
  const out = [];
  let acc = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = poly[i], [bx, by] = poly[(i + 1) % n];
    const seg = Math.hypot(bx - ax, by - ay);
    if (seg < 1e-9) continue;
    let t = 0;
    if (out.length === 0) { out.push([ax, ay]); acc = 0; }
    while (acc + (seg - t) >= spacing) {
      t += spacing - acc; acc = 0;
      out.push([ax + (bx - ax) * (t / seg), ay + (by - ay) * (t / seg)]);
    }
    acc += seg - t;
  }
  return out.length >= 3 ? out : poly;
}

function expand(poly, amount) {
  const n = poly.length, out = [];
  for (let i = 0; i < n; i++) {
    const p = poly[i], a = poly[(i - 1 + n) % n], b = poly[(i + 1) % n];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const L = Math.hypot(tx, ty) || 1;
    tx /= L; ty /= L;
    let nx = -ty, ny = tx;
    if (inPoly(p[0] + nx * 1.2, p[1] + ny * 1.2, poly)) { nx = -nx; ny = -ny; }
    out.push([p[0] + nx * amount, p[1] + ny * amount]);
  }
  return out;
}

/* ---------- 4+5. まとめてメッシュを作る ---------- */

/**
 * @param {HTMLImageElement|HTMLCanvasElement} img
 * @param {{density?:number, alpha?:number, expand?:number}} opt
 *   density: 1(粗い)〜5(細かい)
 * @returns {{verts:number[], uvs:number[], tris:number[], poly:number[][][]}}
 *   座標は画像ピクセル。poly は輪郭の配列（両目のように離れた形は複数になる）
 */
export function autoMesh(img, opt = {}) {
  const density = opt.density ?? 3;
  const alphaTh = opt.alpha ?? 24;
  const W = img.width, H = img.height;
  const maxSide = Math.max(W, H);
  const spacing = maxSide / (5 + density * 4.5);      // 画像ピクセル基準の目標間隔

  const M = buildMask(img, 220, alphaTh);
  const opaque = M.filled / (M.w * M.h);
  const rings = [];

  if (opaque < 0.985) {
    const { lab, blobs } = labelBlobs(M.mask, M.w, M.h);
    const minArea = Math.max(10, M.filled * 0.002);
    const sp = spacing / M.scale;
    for (const b of blobs) {
      if (b.area < minArea) continue;
      const raw = traceContour(lab, M.w, M.h, b.id, b.sx, b.sy);
      if (!raw) continue;
      let p = smoothPath(raw, Math.min(6, Math.max(2, Math.round(sp * 0.3))));
      p = resample(p, Math.max(2.2, sp));
      p = expand(p, Math.max(1.0, (opt.expand ?? 1.6) / M.scale));
      if (p.length >= 6) rings.push(p.map(([x, y]) => [x * M.scale, y * M.scale]));
    }
  }
  if (!rings.length) {                                // 透過が無い／輪郭が取れない → 長方形
    const m = spacing * 0.05;
    rings.push(resample([[-m, -m], [W + m, -m], [W + m, H + m], [-m, H + m]], spacing));
  }

  // 輪郭の点＋内側に置く格子状の点（輪郭に近すぎるものは除く）
  const pts = [];
  const near = spacing * 0.62;
  for (const ring of rings) {
    for (const [x, y] of ring) pts.push(x, y);
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of ring) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    for (let y = minY + spacing * 0.5, r = 0; y < maxY; y += spacing * 0.866, r++) {
      for (let x = minX + (r % 2 ? spacing * 0.5 : 0); x < maxX; x += spacing) {
        if (!inPoly(x, y, ring)) continue;
        let ok = true;
        for (const [qx, qy] of ring) { if (dist(x, y, qx, qy) < near) { ok = false; break; } }
        if (ok) pts.push(x, y);
      }
    }
  }

  const tris = cullOutside(triangulate(pts), pts, rings);
  return { verts: pts, uvs: makeUV(pts, W, H), tris, poly: rings };
}

/** どの輪郭の内側にも入っていない三角形（重心で判定）を捨てる */
function cullOutside(tris, pts, rings) {
  const out = [];
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i], b = tris[i + 1], c = tris[i + 2];
    const gx = (pts[a * 2] + pts[b * 2] + pts[c * 2]) / 3;
    const gy = (pts[a * 2 + 1] + pts[b * 2 + 1] + pts[c * 2 + 1]) / 3;
    for (const ring of rings) {
      if (inPoly(gx, gy, ring)) { out.push(a, b, c); break; }
    }
  }
  return out;
}

export function makeUV(verts, W, H) {
  const uv = new Array(verts.length);
  for (let i = 0; i < verts.length; i += 2) {
    uv[i] = verts[i] / W;
    uv[i + 1] = verts[i + 1] / H;
  }
  return uv;
}

/** 頂点を足す／消したあとに張り直す（輪郭 poly は保持） */
export function retriangulate(mesh) {
  mesh.tris = cullOutside(triangulate(mesh.verts), mesh.verts, mesh.poly);
  return mesh;
}

/** 単純な格子メッシュ（透過が無い画像・背景などに） */
export function gridMesh(W, H, cols = 4, rows = 5) {
  const verts = [], uvs = [], tris = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    verts.push((i / cols) * W, (j / rows) * H);
    uvs.push(i / cols, j / rows);
  }
  const id = (i, j) => j * (cols + 1) + i;
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    tris.push(id(i, j), id(i + 1, j), id(i + 1, j + 1));
    tris.push(id(i, j), id(i + 1, j + 1), id(i, j + 1));
  }
  return { verts, uvs, tris, poly: [[[0, 0], [W, 0], [W, H], [0, H]]] };
}
