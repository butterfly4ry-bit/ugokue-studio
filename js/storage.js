/* ============================================================
   storage.js — 端末内への保存（IndexedDB）とファイル入出力
   画像は dataURL のままプロジェクトに埋め込むので、
   書き出した .ugoku ファイル1つで丸ごと持ち運べる。
   ============================================================ */

import { state, images, P, afterLoad, clearHistory } from './state.js';
import { dropCache } from './model.js';

const DB = 'ugokue', STORE = 'projects';
let dbp = null;

function db() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(STORE)) d.createObjectStore(STORE, { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(STORE, mode);
    const s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => res(out.result !== undefined ? out.result : out);
    t.onerror = () => rej(t.error);
  });
}

/* ---------------- 直列化 ---------------- */

export function serialize() {
  const used = new Set(P().layers.map(l => l.imgId));
  const imgs = {};
  for (const id of used) {
    const im = images.get(id);
    if (im) imgs[id] = { name: im.name, src: im.src, w: im.w, h: im.h };
  }
  return { app: 'ugoku-e', ver: 1, project: P(), images: imgs, saved: Date.now() };
}

export async function deserialize(data) {
  if (!data || !data.project) throw new Error('形式が違うファイルです');
  for (const id in (data.images || {})) {
    if (images.has(id)) continue;
    const rec = data.images[id];
    const el = await loadImg(rec.src);
    images.set(id, { name: rec.name, src: rec.src, w: el.width, h: el.height, el });
  }
  state.project = data.project;
  // 古いデータでも落ちないように最低限を埋める
  const p = state.project;
  p.base ??= { bones: {}, verts: {} };
  p.anim ??= { fps: 30, dur: 3, loop: true, tracks: {} };
  p.auto ??= { blink: true, breath: true, sway: true, gaze: true };
  p.layers.forEach(l => { l.weights ??= []; l.mesh.poly ??= []; });
  dropCache();
  clearHistory();
  afterLoad();
}

export function loadImg(src) {
  return new Promise((res, rej) => {
    const im = new Image();
    im.onload = () => res(im);
    im.onerror = () => rej(new Error('画像を読み込めませんでした'));
    im.src = src;
  });
}

/** File を dataURL に */
export function fileToURL(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}

/* ---------------- 端末内の保存庫 ---------------- */

export async function saveLocal(id) {
  const data = serialize();
  const rec = { id: id || `pj${Date.now().toString(36)}`, name: P().name, at: Date.now(), data };
  await tx('readwrite', s => s.put(rec));
  return rec.id;
}

export async function listLocal() {
  const d = await db();
  return new Promise((res, rej) => {
    const out = [];
    const t = d.transaction(STORE, 'readonly');
    const rq = t.objectStore(STORE).openCursor();
    rq.onsuccess = () => {
      const c = rq.result;
      if (c) { const { id, name, at } = c.value; out.push({ id, name, at }); c.continue(); }
      else res(out.sort((a, b) => b.at - a.at));
    };
    rq.onerror = () => rej(rq.error);
  });
}

export async function loadLocal(id) {
  const d = await db();
  const rec = await new Promise((res, rej) => {
    const rq = d.transaction(STORE, 'readonly').objectStore(STORE).get(id);
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  if (!rec) throw new Error('見つかりませんでした');
  await deserialize(rec.data);
  return rec;
}

export async function deleteLocal(id) {
  await tx('readwrite', s => s.delete(id));
}

/* ---------------- ファイル ---------------- */

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function exportJSON() {
  const blob = new Blob([JSON.stringify(serialize())], { type: 'application/json' });
  download(blob, `${P().name || 'model'}.ugoku`);
}

export async function importJSON(file) {
  const text = await file.text();
  await deserialize(JSON.parse(text));
}

/** 最後に触っていた状態の自動保存（起動時に復元する） */
const AUTO_ID = 'auto';
export async function autoSave() {
  try {
    const data = serialize();
    await tx('readwrite', s => s.put({ id: AUTO_ID, name: P().name, at: Date.now(), data }));
  } catch (e) { /* 容量オーバーなどは黙ってあきらめる */ }
}
export async function autoLoad() {
  try { await loadLocal(AUTO_ID); return true; } catch (e) { return false; }
}
