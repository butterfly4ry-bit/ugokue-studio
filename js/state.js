/* ============================================================
   state.js — アプリ全体の状態、プロジェクトのデータ構造、元に戻す履歴
   ============================================================ */

import { uid, defaultParams, keyAt } from './params.js';

/* 画像の倉庫。プロジェクト本体とは分けて持つ（履歴に巻き込まないため） */
export const images = new Map();   // id -> {name, src, w, h, el}

export function addImage(name, src, el) {
  const id = uid('i');
  images.set(id, { name, src, w: el.width, h: el.height, el });
  return id;
}

/* ---------------- イベント ----------------
   change  … データが変わった（パネルの作り直し・自動保存）
   history … 元に戻す履歴が動いた
   render  … 再描画してほしい。描画は毎フレーム回っているので、
             いまのところ受け手はいない（将来 省電力描画にするときの入口）
   resize  … 下部シートの高さが変わった
--------------------------------------------- */
const handlers = new Map();
export const bus = {
  on(ev, fn) { (handlers.get(ev) || handlers.set(ev, []).get(ev)).push(fn); },
  emit(ev, arg) { (handlers.get(ev) || []).forEach(f => f(arg)); },
};

/* ---------------- プロジェクト ---------------- */
export function newProject(name = 'あたらしいモデル') {
  return {
    ver: 1,
    name,
    size: { w: 1000, h: 1400 },
    layers: [],
    bones: [],
    params: defaultParams(),
    base: { bones: {}, verts: {} },
    anim: { fps: 30, dur: 3, loop: true, tracks: {} },
    auto: { blink: true, breath: true, sway: true, gaze: true },
  };
}

export const state = {
  project: newProject(),
  mode: 'parts',                 // parts / mesh / bone / param / anim / out
  tool: 'sel',
  sel: { layer: null, bone: null, param: null, verts: [] },
  editTarget: 'base',            // 'base' か paramId（パラメータ編集モード）
  cam: { x: 500, y: 700, z: 0.35 },
  showMesh: true,
  showBone: true,
  showWeight: false,
  playing: false,
  scrub: false,                  // タイムラインをつまんでいる最中
  time: 0,
  brush: { size: 60, strength: 0.6 },
  meshOpt: { density: 3, alpha: 24 },
};

/* 便利アクセサ */
export const P = () => state.project;
export const curLayer = () => P().layers.find(l => l.id === state.sel.layer) || null;
export const curBone  = () => P().bones.find(b => b.id === state.sel.bone) || null;
export const curParam = () => P().params.find(p => p.id === state.sel.param) || null;

/** いま編集の書き込み先になっているフォーム（ベース or 選択パラメータのキー） */
export function editForm(create = true) {
  if (state.editTarget === 'base') return P().base;
  const p = P().params.find(x => x.id === state.editTarget);
  if (!p) return P().base;
  if (!create) {
    const v = p.value;
    return p.keys.find(k => Math.abs(k.v - v) < 1e-4) || null;
  }
  return keyAt(p, p.value);
}

/* ---------------- 履歴（元に戻す / やり直し） ---------------- */
const undoStack = [], redoStack = [];
const MAX = 40;
let lastLabel = '', lastTime = 0;

export function snapshot(label = '') {
  const now = performance.now();
  // 同じ操作の連打（スライダーなど）は1つにまとめる
  if (label && label === lastLabel && now - lastTime < 900) { lastTime = now; return; }
  lastLabel = label; lastTime = now;
  undoStack.push(JSON.stringify(state.project));
  if (undoStack.length > MAX) undoStack.shift();
  redoStack.length = 0;
  bus.emit('history');
}

export function undo() {
  if (!undoStack.length) return false;
  redoStack.push(JSON.stringify(state.project));
  state.project = JSON.parse(undoStack.pop());
  lastLabel = '';
  afterLoad();
  return true;
}

export function redo() {
  if (!redoStack.length) return false;
  undoStack.push(JSON.stringify(state.project));
  state.project = JSON.parse(redoStack.pop());
  lastLabel = '';
  afterLoad();
  return true;
}

export const canUndo = () => undoStack.length > 0;
export const canRedo = () => redoStack.length > 0;
export function clearHistory() { undoStack.length = 0; redoStack.length = 0; bus.emit('history'); }

/** 履歴の復元・プロジェクト読み込み後に選択を整える */
export function afterLoad() {
  const p = P();
  if (!p.layers.some(l => l.id === state.sel.layer)) state.sel.layer = p.layers[0]?.id ?? null;
  if (!p.bones.some(b => b.id === state.sel.bone)) state.sel.bone = null;
  if (!p.params.some(x => x.id === state.sel.param)) state.sel.param = p.params[0]?.id ?? null;
  if (state.editTarget !== 'base' && !p.params.some(x => x.id === state.editTarget)) state.editTarget = 'base';
  state.sel.verts = [];
  bus.emit('change');
  bus.emit('history');
}
