/* ============================================================
   ui.js — 下部パネル・ツールバー・モーダルなどの画面まわり
   ============================================================ */

import {
  state, P, curLayer, curBone, curParam, images, addImage,
  newProject, snapshot, bus, undo, redo, canUndo, canRedo, afterLoad, clearHistory,
} from './state.js';
import { autoMesh } from './mesh.js';
import { keyAt, removeKey, keySize, newParam, uid } from './params.js';
import { TOOLS, applyAutoWeights, fitView } from './editor.js';
import { invalidate } from './renderer.js';
import { dropCache } from './model.js';
import * as store from './storage.js';
import * as rec from './record.js';
import { buildSample } from './sample.js';
import { putKey, delKey, resetAuto } from './anim.js';

const $ = s => document.querySelector(s);
const panels = {};
let glCanvas = null;

/* ---------------- 小道具 ---------------- */
export function toast(msg, ms = 2000) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('on'), ms);
}

export function modal(title, body, buttons) {
  const m = $('#modal');
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = body;
  const bb = $('#modalBtns');
  bb.innerHTML = '';
  (buttons || [{ label: '閉じる' }]).forEach(b => {
    const el = document.createElement('button');
    el.className = 'btn ' + (b.cls || 'dim');
    el.textContent = b.label;
    el.onclick = () => { if (!b.keep) m.hidden = true; b.fn?.(); };
    bb.appendChild(el);
  });
  m.hidden = false;
  return $('#modalBody');
}
const closeModal = () => { $('#modal').hidden = true; };

const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ============================================================
   初期化
   ============================================================ */
export function initUI(canvas) {
  glCanvas = canvas;
  document.querySelectorAll('.panel').forEach(p => (panels[p.dataset.tab] = p));

  document.querySelectorAll('#tabs button').forEach(b => {
    b.onclick = () => setMode(b.dataset.tab);
  });

  $('#btnUndo').onclick = () => { if (undo()) { rebuildAll(); toast('元に戻しました'); } };
  $('#btnRedo').onclick = () => { if (redo()) { rebuildAll(); toast('やり直しました'); } };
  $('#btnFit').onclick = () => { fitView(); bus.emit('render'); };
  $('#btnPlay').onclick = togglePlay;
  $('#btnMenu').onclick = openMenu;

  // シートの高さをつまんで変える
  const grip = $('#grip'), sheet = $('#sheet');
  let gy = 0, gh = 0;
  grip.addEventListener('pointerdown', e => {
    gy = e.clientY; gh = sheet.getBoundingClientRect().height;
    grip.setPointerCapture(e.pointerId);
    sheet.style.transition = 'none';
  });
  grip.addEventListener('pointermove', e => {
    if (!gy) return;
    const h = Math.max(26, Math.min(innerHeight * 0.75, gh + (gy - e.clientY)));
    sheet.className = '';
    sheet.style.height = h + 'px';
    bus.emit('resize');
  });
  grip.addEventListener('pointerup', () => { gy = 0; sheet.style.transition = ''; bus.emit('resize'); });

  $('#filePick').onchange = async e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) await addImageLayers(files);
  };
  $('#jsonPick').onchange = async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    try { await store.importJSON(f); rebuildAll(); toast('読み込みました'); }
    catch (err) { toast('読み込めません: ' + err.message, 3000); }
  };

  bus.on('change', () => refresh());
  bus.on('history', updateTopbar);
  setMode('parts');
}

export function setMode(m) {
  state.mode = m;
  state.tool = TOOLS[m][m === 'parts' ? 1 : (m === 'out' || m === 'anim' ? 0 : 1)][0];
  if (m === 'param' && state.editTarget === 'base' && curParam()) state.editTarget = curParam().id;
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === m));
  Object.entries(panels).forEach(([k, p]) => p.classList.toggle('on', k === m));
  buildToolbar();
  refresh();
  bus.emit('render');
}

function buildToolbar() {
  const tb = $('#toolbar');
  tb.innerHTML = '';
  for (const [id, icon, label] of TOOLS[state.mode]) {
    const b = document.createElement('button');
    b.innerHTML = `<b>${icon}</b>${label}`;
    b.classList.toggle('on', state.tool === id);
    b.onclick = () => { state.tool = id; buildToolbar(); hint(); };
    tb.appendChild(b);
  }
  hint();
}

const HINTS = {
  pan: '1本指でうごかす／2本指で拡大・縮小',
  lmove: 'パーツをドラッグして位置あわせ',
  lscale: '上下ドラッグで大きさを変える',
  lrot: '左右ドラッグで回す',
  vmove: '頂点をドラッグして形をととのえる',
  vadd: 'メッシュの内側をタップで頂点を追加',
  vdel: '頂点をタップで削除',
  vsel: 'ドラッグで頂点をまとめて選ぶ',
  bsel: 'ボーンをタップで選択。根元＝移動／先端＝長さと向き',
  badd: '骨の根元から先端へドラッグ。選択中のボーンが親になります',
  wpaint: '選んだボーンの効きを塗り足す',
  werase: '選んだボーンの効きを減らす',
  pose: 'ボーンをドラッグ。いまのパラメータの形として記録されます',
  warp: '頂点をドラッグ。まばたきや口の形はこれで作ります',
};
function hint() {
  const h = $('#hint');
  let t = HINTS[state.tool] || '';
  if (state.mode === 'param') {
    const p = curParam();
    t += state.editTarget === 'base'
      ? '\n記録先：ベース（全体の基本姿勢）'
      : `\n記録先：${p ? p.name : ''} = ${p ? fmt(p.value) : ''}`;
  }
  h.textContent = t;
}
const fmt = v => (Math.round(v * 100) / 100).toString();

function updateTopbar() {
  $('#btnUndo').disabled = !canUndo();
  $('#btnRedo').disabled = !canRedo();
  $('#btnPlay').textContent = state.playing ? '■' : '▶';
  $('#btnPlay').classList.toggle('on', state.playing);
}

function togglePlay() {
  state.playing = !state.playing;
  if (state.playing) { state.time = 0; resetAuto(); }
  updateTopbar();
  refresh();
}

export function rebuildAll() {
  document.querySelectorAll('.panel').forEach(p => (p.dataset.dirty = '1'));
  refresh();
  updateTopbar();
  bus.emit('render');
}

/* ============================================================
   パネルの中身
   ============================================================ */
let rafRefresh = 0;
export function refresh() {
  cancelAnimationFrame(rafRefresh);
  rafRefresh = requestAnimationFrame(() => {
    const build = { parts: buildParts, mesh: buildMesh, bone: buildBone, param: buildParam, anim: buildAnim, out: buildOut }[state.mode];
    build?.(panels[state.mode]);
    updateTopbar();
    hint();
  });
}

/* ---------------- パーツ ---------------- */
function buildParts(el) {
  const p = P();
  el.innerHTML = `
    <div class="row">
      <button class="btn acc grow" id="bAdd">画像を追加</button>
      <button class="btn acc2" id="bSample">サンプル</button>
    </div>
    <h4>パーツ（上が手前）</h4>
    <div class="list" id="layers"></div>
    <div id="lprops"></div>`;
  $('#bAdd').onclick = () => $('#filePick').click();
  $('#bSample').onclick = () => {
    modal('サンプルを読み込む', '<div class="mline">いまのモデルは消えます。よろしいですか？</div>いろいろ触って仕組みを確かめるための、はじめから動くキャラクターです。',
      [{ label: 'やめる' }, {
        label: '読み込む', cls: 'acc', fn: () => {
          buildSample(); fitView(); rebuildAll(); toast('サンプルを読み込みました');
        }
      }]);
  };

  const list = $('#layers');
  if (!p.layers.length) {
    list.innerHTML = '<div class="empty">まだパーツがありません。<br>透過PNGを読み込むか、サンプルをどうぞ。</div>';
  } else {
    [...p.layers].reverse().forEach(L => {
      const im = images.get(L.imgId);
      const d = document.createElement('div');
      d.className = 'item' + (L.id === state.sel.layer ? ' sel' : '');
      d.innerHTML = `
        <div class="thumb" style="background-image:url(${im ? im.src : ''})"></div>
        <div class="nm">${esc(L.name)}<div class="sub">頂点 ${L.mesh.verts.length / 2}・三角 ${L.mesh.tris.length / 3}</div></div>
        <button data-a="vis">${L.visible ? '👁' : '🚫'}</button>
        <button data-a="up">▲</button>
        <button data-a="dn">▼</button>
        <button data-a="del">🗑</button>`;
      d.onclick = e => {
        const a = e.target.dataset?.a;
        const i = p.layers.indexOf(L);
        if (a === 'vis') { snapshot(); L.visible = !L.visible; }
        else if (a === 'up' && i < p.layers.length - 1) { snapshot(); p.layers.splice(i, 1); p.layers.splice(i + 1, 0, L); }
        else if (a === 'dn' && i > 0) { snapshot(); p.layers.splice(i, 1); p.layers.splice(i - 1, 0, L); }
        else if (a === 'del') {
          modal('削除', `「${esc(L.name)}」を消します。`, [{ label: 'やめる' }, {
            label: '消す', cls: 'warn', fn: () => {
              snapshot(); p.layers.splice(p.layers.indexOf(L), 1);
              invalidate(L.id); dropCache(L.id); afterLoad();
            }
          }]);
          return;
        }
        state.sel.layer = L.id;
        refresh(); bus.emit('render');
      };
      list.appendChild(d);
    });
  }

  const L = curLayer();
  const pr = $('#lprops');
  if (!L) { pr.innerHTML = ''; return; }
  pr.innerHTML = `
    <h4>選択中のパーツ</h4>
    <div class="row"><input type="text" id="lname" class="grow" value="${esc(L.name)}"></div>
    <div class="row"><span style="width:64px">不透明度</span><input type="range" id="lop" min="0" max="1" step="0.01" value="${L.opacity}"><span id="lopv" style="width:38px;text-align:right">${Math.round(L.opacity * 100)}%</span></div>
    <div class="note">位置あわせは左のツールから。<b>✥パーツ</b>で移動、<b>⤢</b>で拡縮、<b>⟳</b>で回転できます。</div>`;
  $('#lname').onchange = e => { snapshot(); L.name = e.target.value || L.name; refresh(); };
  $('#lop').oninput = e => {
    snapshot('opacity'); L.opacity = +e.target.value;
    $('#lopv').textContent = Math.round(L.opacity * 100) + '%';
    bus.emit('render');
  };
}

async function addImageLayers(files) {
  const p = P();
  let added = 0;
  for (const f of files) {
    try {
      const url = await store.fileToURL(f);
      const el = await store.loadImg(url);
      const imgId = addImage(f.name.replace(/\.[^.]+$/, ''), url, el);
      const m = autoMesh(el, { density: state.meshOpt.density, alpha: state.meshOpt.alpha });

      if (!p.layers.length) {
        p.size = { w: el.width, h: el.height };     // 1枚目に合わせてモデルの大きさを決める
      } else {
        const k = Math.min(1, (p.size.w * 0.8) / el.width, (p.size.h * 0.8) / el.height);
        const ox = (p.size.w - el.width * k) / 2, oy = (p.size.h - el.height * k) / 2;
        for (let i = 0; i < m.verts.length; i += 2) {
          m.verts[i] = m.verts[i] * k + ox; m.verts[i + 1] = m.verts[i + 1] * k + oy;
        }
        m.poly = m.poly.map(r => r.map(([x, y]) => [x * k + ox, y * k + oy]));
      }
      p.layers.push({
        id: uid('l'), name: f.name.replace(/\.[^.]+$/, ''), imgId,
        visible: true, opacity: 1, mesh: m,
        weights: p.bones.length ? null : [],
      });
      const L = p.layers[p.layers.length - 1];
      if (p.bones.length) applyAutoWeights(L, {});
      state.sel.layer = L.id;
      added++;
    } catch (err) {
      toast('読み込めない画像がありました', 2600);
    }
  }
  if (added) { snapshot(); fitView(); rebuildAll(); toast(`${added}個のパーツを追加しました`); }
}

/* ---------------- メッシュ ---------------- */
function buildMesh(el) {
  const L = curLayer();
  el.innerHTML = `
    <h4>メッシュの自動生成</h4>
    <div class="row"><span style="width:60px">細かさ</span><input type="range" id="mden" min="1" max="5" step="1" value="${state.meshOpt.density}"><span id="mdenv" style="width:22px;text-align:right">${state.meshOpt.density}</span></div>
    <div class="row"><span style="width:60px">透明の境</span><input type="range" id="malpha" min="2" max="160" step="1" value="${state.meshOpt.alpha}"><span id="malphav" style="width:34px;text-align:right">${state.meshOpt.alpha}</span></div>
    <div class="row">
      <button class="btn acc grow" id="mgen">このパーツを作り直す</button>
      <button class="btn" id="mgenAll">全部</button>
    </div>
    <div class="note">${L ? `<b>${esc(L.name)}</b>：頂点 ${L.mesh.verts.length / 2}／三角 ${L.mesh.tris.length / 3}` : 'パーツを選んでください'}</div>
    <div class="hr"></div>
    <h4>表示</h4>
    <label class="chk"><input type="checkbox" id="showMesh" ${state.showMesh ? 'checked' : ''}>メッシュを表示する</label>
    <div class="note">メッシュ編集中は<b>変形前の形</b>で表示されます。頂点を足すと、そこを起点に細かく動かせるようになります。まばたきや口を作るところは、少し多めに頂点を置くのがコツです。</div>`;

  $('#mden').oninput = e => { state.meshOpt.density = +e.target.value; $('#mdenv').textContent = e.target.value; };
  $('#malpha').oninput = e => { state.meshOpt.alpha = +e.target.value; $('#malphav').textContent = e.target.value; };
  $('#mgen').onclick = () => regen([curLayer()].filter(Boolean));
  $('#mgenAll').onclick = () => regen(P().layers);
  $('#showMesh').onchange = e => { state.showMesh = e.target.checked; bus.emit('render'); };
}

function regen(layers) {
  if (!layers.length) return toast('パーツがありません');
  snapshot();
  for (const L of layers) {
    const im = images.get(L.imgId);
    if (!im) continue;
    // いまの配置（位置・大きさ）を保ったまま作り直す
    const m = autoMesh(im.el, { density: state.meshOpt.density, alpha: state.meshOpt.alpha });
    const nb = bbox(m.verts);
    const box = L.mesh.verts.length ? bbox(L.mesh.verts) : nb;
    const k = nb.w > 1 ? box.w / nb.w : 1;
    for (let i = 0; i < m.verts.length; i += 2) {
      m.verts[i] = box.x + (m.verts[i] - nb.x) * k;
      m.verts[i + 1] = box.y + (m.verts[i + 1] - nb.y) * k;
    }
    m.poly = m.poly.map(r => r.map(([x, y]) => [box.x + (x - nb.x) * k, box.y + (y - nb.y) * k]));
    L.mesh = m;
    L.weights = [];
    if (P().bones.length) applyAutoWeights(L, {});
    invalidate(L.id); dropCache(L.id);
  }
  // 頂点が変わったのでキーフォームの頂点ずらしは無効
  clearVertForms(layers.map(l => l.id));
  rebuildAll();
  toast('メッシュを作り直しました');
}

function bbox(v) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < v.length; i += 2) {
    if (v[i] < x0) x0 = v[i]; if (v[i] > x1) x1 = v[i];
    if (v[i + 1] < y0) y0 = v[i + 1]; if (v[i + 1] > y1) y1 = v[i + 1];
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function clearVertForms(ids) {
  const p = P();
  const wipe = f => { for (const id of ids) delete f.verts[id]; };
  wipe(p.base);
  p.params.forEach(prm => prm.keys.forEach(wipe));
}

/* ---------------- ボーン ---------------- */
function buildBone(el) {
  const p = P();
  el.innerHTML = `
    <div class="row">
      <button class="btn acc grow" id="bAuto">自動ウェイト（選択パーツ）</button>
      <button class="btn" id="bAutoAll">全部</button>
    </div>
    <h4>ボーン</h4>
    <div class="list" id="bones"></div>
    <div id="bprops"></div>
    <div class="hr"></div>
    <h4>ウェイトのブラシ</h4>
    <div class="row"><span style="width:52px">大きさ</span><input type="range" id="bsz" min="10" max="400" step="5" value="${state.brush.size}"></div>
    <div class="row"><span style="width:52px">強さ</span><input type="range" id="bst" min="0.1" max="1" step="0.05" value="${state.brush.strength}"></div>
    <label class="chk"><input type="checkbox" id="showW" ${state.showWeight ? 'checked' : ''}>ウェイトを色で見る（青→赤で効きが強い）</label>
    <label class="chk"><input type="checkbox" id="showB" ${state.showBone ? 'checked' : ''}>ボーンを表示する</label>
    <div class="note">左の<b>✚追加</b>で骨を引きます。選択中のボーンがそのまま<b>親</b>になるので、腰→体→首→頭 の順に引くとうまくつながります。</div>`;

  $('#bAuto').onclick = () => { const L = curLayer(); if (!L) return toast('パーツを選んでください'); snapshot(); applyAutoWeights(L, {}); toast('ウェイトを付けました'); bus.emit('render'); };
  $('#bAutoAll').onclick = () => { snapshot(); P().layers.forEach(L => applyAutoWeights(L, {})); toast('全パーツにウェイトを付けました'); bus.emit('render'); };
  $('#bsz').oninput = e => { state.brush.size = +e.target.value; };
  $('#bst').oninput = e => { state.brush.strength = +e.target.value; };
  $('#showW').onchange = e => { state.showWeight = e.target.checked; bus.emit('render'); };
  $('#showB').onchange = e => { state.showBone = e.target.checked; bus.emit('render'); };

  const list = $('#bones');
  if (!p.bones.length) {
    list.innerHTML = '<div class="empty">ボーンがありません。<br>左の ✚ でドラッグして引いてください。</div>';
  } else {
    const depth = b => { let d = 0, c = b; while (c.parent) { c = p.bones.find(x => x.id === c.parent); if (!c) break; d++; } return d; };
    p.bones.forEach(b => {
      const d = document.createElement('div');
      d.className = 'item' + (b.id === state.sel.bone ? ' sel' : '');
      d.innerHTML = `<div class="ic" style="margin-left:${depth(b) * 13}px">🦴</div>
        <div class="nm">${esc(b.name)}</div><button data-a="del">🗑</button>`;
      d.onclick = e => {
        if (e.target.dataset?.a === 'del') { snapshot(); removeBone(b); refresh(); bus.emit('render'); return; }
        state.sel.bone = b.id; refresh(); bus.emit('render');
      };
      list.appendChild(d);
    });
  }

  const b = curBone();
  const pr = $('#bprops');
  if (!b) { pr.innerHTML = ''; return; }
  const opts = ['<option value="">（なし）</option>']
    .concat(p.bones.filter(x => x.id !== b.id && !isDescendant(p, x, b))
      .map(x => `<option value="${x.id}" ${b.parent === x.id ? 'selected' : ''}>${esc(x.name)}</option>`));
  pr.innerHTML = `
    <h4>選択中のボーン</h4>
    <div class="row"><input type="text" id="bname" class="grow" value="${esc(b.name)}"></div>
    <div class="row"><span style="width:36px">親</span><select id="bpar" class="grow">${opts.join('')}</select></div>`;
  $('#bname').onchange = e => { snapshot(); b.name = e.target.value || b.name; refresh(); };
  $('#bpar').onchange = e => { snapshot(); b.parent = e.target.value || null; bus.emit('render'); };
}

const isDescendant = (p, x, root) => {
  let c = x;
  while (c && c.parent) { if (c.parent === root.id) return true; c = p.bones.find(o => o.id === c.parent); }
  return false;
};

function removeBone(b) {
  const p = P();
  p.bones.filter(x => x.parent === b.id).forEach(x => (x.parent = b.parent));
  p.bones.splice(p.bones.indexOf(b), 1);
  p.layers.forEach(L => {
    if (!L.weights) return;
    L.weights = L.weights.map(ws => {
      const f = ws.filter(w => w[0] !== b.id);
      const s = f.reduce((t, w) => t + w[1], 0);
      return s > 1e-6 ? f.map(w => [w[0], w[1] / s]) : [];
    });
  });
  const wipe = f => delete f.bones[b.id];
  wipe(p.base);
  p.params.forEach(prm => prm.keys.forEach(wipe));
  if (state.sel.bone === b.id) state.sel.bone = null;
  dropCache();
}

/* ---------------- パラメータ ---------------- */
function buildParam(el) {
  const p = P();
  el.innerHTML = `
    <div class="row">
      <button class="btn ${state.editTarget === 'base' ? 'on' : ''}" id="tBase">ベースに記録</button>
      <button class="btn ${state.editTarget !== 'base' ? 'on' : ''} grow" id="tParam">選んだパラメータに記録</button>
    </div>
    <div class="list" id="prms"></div>
    <div class="row">
      <button class="btn sm" id="pKey">キーを追加</button>
      <button class="btn sm" id="pDel">キーを削除</button>
      <button class="btn sm dim" id="pReset">値を初期に</button>
      <button class="btn sm dim" id="pNew">＋新規</button>
    </div>
    <div class="note">スライダーを端まで動かしてから、左の<b>🦴</b>や<b>●</b>でキャラを動かすと、その形が「そのパラメータの端の形」として覚えられます。中間はアプリが混ぜてくれます。</div>`;

  $('#tBase').onclick = () => { state.editTarget = 'base'; refresh(); };
  $('#tParam').onclick = () => { const c = curParam(); if (c) state.editTarget = c.id; refresh(); };
  $('#pKey').onclick = () => { const c = curParam(); if (!c) return; snapshot(); keyAt(c, c.value); refresh(); toast('キーを追加しました'); };
  $('#pDel').onclick = () => {
    const c = curParam(); if (!c) return;
    const k = c.keys.find(x => Math.abs(x.v - c.value) < 1e-4);
    if (!k) return toast('いまの値にキーはありません');
    snapshot(); removeKey(c, k); refresh(); bus.emit('render'); toast('キーを削除しました');
  };
  $('#pReset').onclick = () => { snapshot(); p.params.forEach(x => (x.value = x.def)); refresh(); bus.emit('render'); };
  $('#pNew').onclick = () => {
    modal('パラメータを追加', `
      <div class="row"><span style="width:50px">名前</span><input type="text" id="npn" class="grow" value="新しいパラメータ"></div>
      <div class="row"><span style="width:50px">範囲</span><input type="number" id="npmin" class="grow" value="-1"> 〜 <input type="number" id="npmax" class="grow" value="1"></div>`,
      [{ label: 'やめる' }, {
        label: '追加', cls: 'acc', fn: () => {
          const nm = $('#npn').value || '新しいパラメータ';
          const mn = +$('#npmin').value, mx = +$('#npmax').value;
          snapshot();
          const np = newParam(nm, Math.min(mn, mx), 0, Math.max(mn, mx));
          if (np.def < np.min || np.def > np.max) np.def = np.value = np.min;
          p.params.push(np); state.sel.param = np.id; state.editTarget = np.id;
          refresh();
        }
      }]);
  };

  const list = $('#prms');
  list.innerHTML = '';
  p.params.forEach(prm => {
    const d = document.createElement('div');
    d.className = 'prm' + (prm.id === state.sel.param ? ' sel' : '');
    const marks = prm.keys.map(k => {
      const x = ((k.v - prm.min) / (prm.max - prm.min || 1)) * 100;
      return `<i style="left:${x}%;opacity:${keySize(k) ? 1 : .35}"></i>`;
    }).join('');
    d.innerHTML = `
      <div class="hd">
        <span class="nm">${state.editTarget === prm.id ? '● ' : ''}${esc(prm.name)}</span>
        <span class="vl">${fmt(prm.value)}</span>
        <button data-a="rm" style="background:none;border:none;color:#7b839c">✕</button>
      </div>
      <div class="keys">${marks}</div>
      <input type="range" min="${prm.min}" max="${prm.max}" step="${(prm.max - prm.min) / 100}" value="${prm.value}" style="width:100%">`;
    const rg = d.querySelector('input');
    rg.oninput = e => {
      prm.value = +e.target.value;
      d.querySelector('.vl').textContent = fmt(prm.value);
      state.sel.param = prm.id;
      if (state.editTarget !== 'base') state.editTarget = prm.id;
      hint();
      bus.emit('render');
    };
    rg.onchange = () => refresh();
    d.querySelector('.hd').onclick = e => {
      if (e.target.dataset?.a === 'rm') {
        modal('削除', `パラメータ「${esc(prm.name)}」を消します。`, [{ label: 'やめる' }, {
          label: '消す', cls: 'warn', fn: () => {
            snapshot();
            p.params.splice(p.params.indexOf(prm), 1);
            delete p.anim.tracks[prm.id];
            afterLoad(); refresh();
          }
        }]);
        return;
      }
      state.sel.param = prm.id;
      if (state.editTarget !== 'base') state.editTarget = prm.id;
      refresh();
    };
    list.appendChild(d);
  });
}

/* ---------------- アニメ ---------------- */
function buildAnim(el) {
  const p = P(), a = p.anim;
  el.innerHTML = `
    <div class="row">
      <button class="btn acc" id="aPlay">${state.playing ? '停止' : '再生'}</button>
      <button class="btn sm" id="aKey">キーを打つ</button>
      <button class="btn sm" id="aDel">キー削除</button>
      <label class="chk" style="margin-left:auto"><input type="checkbox" id="aLoop" ${a.loop ? 'checked' : ''}>ループ</label>
    </div>
    <canvas id="tl"></canvas>
    <div class="row tight">
      <span style="width:40px">時間</span>
      <input type="range" id="aTime" min="0" max="${a.dur}" step="0.01" value="${state.time}" class="grow">
      <span style="width:52px;text-align:right">${state.time.toFixed(2)}s</span>
    </div>
    <div class="row tight">
      <span style="width:40px">長さ</span>
      <input type="range" id="aDur" min="0.5" max="12" step="0.5" value="${a.dur}" class="grow">
      <span style="width:52px;text-align:right">${a.dur}s</span>
    </div>
    <div class="hr"></div>
    <h4>自動の動き</h4>
    <label class="chk"><input type="checkbox" id="auBlink" ${p.auto.blink ? 'checked' : ''}>まばたき</label>
    <label class="chk"><input type="checkbox" id="auBreath" ${p.auto.breath ? 'checked' : ''}>呼吸</label>
    <label class="chk"><input type="checkbox" id="auSway" ${p.auto.sway ? 'checked' : ''}>髪の揺れ（物理）</label>
    <label class="chk"><input type="checkbox" id="auGaze" ${p.auto.gaze ? 'checked' : ''}>画面を触った方を見る</label>
    <div class="note">タイムラインに何も打たなくても、上の設定だけで生きているように動きます。キーを打ったパラメータは、再生中はそちらが優先されます。</div>`;

  $('#aPlay').onclick = togglePlay;
  $('#aLoop').onchange = e => { a.loop = e.target.checked; };
  $('#aTime').oninput = e => { state.time = +e.target.value; state.scrub = true; bus.emit('render'); drawTL(); };
  $('#aTime').onchange = () => { state.scrub = false; refresh(); };
  $('#aDur').oninput = e => { a.dur = +e.target.value; refresh(); };
  $('#aKey').onclick = () => {
    const c = curParam(); if (!c) return toast('パラメータを選んでください');
    snapshot(); putKey(a, c.id, state.time, c.value); refresh(); toast(`${c.name} にキーを打ちました`);
  };
  $('#aDel').onclick = () => {
    const c = curParam(); if (!c) return;
    snapshot(); delKey(a, c.id, state.time); refresh();
  };
  ['blink', 'breath', 'sway', 'gaze'].forEach(k => {
    $('#au' + k[0].toUpperCase() + k.slice(1)).onchange = e => { p.auto[k] = e.target.checked; resetAuto(); };
  });

  const tl = $('#tl');
  tl.addEventListener('pointerdown', tlPointer);
  tl.addEventListener('pointermove', e => { if (e.buttons) tlPointer(e); });
  drawTL();
}

function tlPointer(e) {
  const tl = $('#tl');
  const r = tl.getBoundingClientRect();
  const a = P().anim;
  state.time = Math.max(0, Math.min(a.dur, ((e.clientX - r.left) / r.width) * a.dur));
  state.scrub = true;
  drawTL();
  bus.emit('render');
  clearTimeout(tlPointer._t);
  tlPointer._t = setTimeout(() => { state.scrub = false; }, 700);
}

export function drawTL() {
  const tl = document.querySelector('#tl');
  if (!tl) return;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = tl.clientWidth, h = tl.clientHeight;
  if (!w) return;
  tl.width = w * dpr; tl.height = h * dpr;
  const g = tl.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  const a = P().anim;
  const rows = P().params.filter(p => a.tracks[p.id]?.length);
  const cur = curParam();
  if (cur && !rows.includes(cur)) rows.unshift(cur);

  // 目盛り
  g.strokeStyle = '#242a3c'; g.lineWidth = 1;
  g.fillStyle = '#5b6480'; g.font = '9px sans-serif';
  for (let t = 0; t <= a.dur + 1e-6; t += 0.5) {
    const x = (t / a.dur) * w;
    g.beginPath(); g.moveTo(x, 12); g.lineTo(x, h); g.stroke();
    if (Math.abs(t % 1) < 1e-6) g.fillText(t + 's', x + 2, 9);
  }

  const rh = Math.max(13, Math.min(22, (h - 16) / Math.max(1, rows.length)));
  rows.forEach((p, i) => {
    const y = 16 + i * rh;
    g.fillStyle = p.id === state.sel.param ? 'rgba(122,162,255,.14)' : 'transparent';
    g.fillRect(0, y, w, rh - 2);
    g.fillStyle = p.id === state.sel.param ? '#cdd6ff' : '#8b93ab';
    g.font = '10px sans-serif';
    g.fillText(p.name, 4, y + rh * 0.66);
    for (const k of (a.tracks[p.id] || [])) {
      const x = (k.t / a.dur) * w;
      g.save(); g.translate(x, y + rh / 2 - 1); g.rotate(Math.PI / 4);
      g.fillStyle = '#ffd166'; g.fillRect(-4, -4, 8, 8); g.restore();
    }
  });
  if (!rows.length) {
    g.fillStyle = '#5b6480'; g.font = '11px sans-serif';
    g.fillText('パラメータを選んで「キーを打つ」', 10, h / 2);
  }

  // 再生位置
  const px = (state.time / a.dur) * w;
  g.strokeStyle = '#6ee7c8'; g.lineWidth = 1.6;
  g.beginPath(); g.moveTo(px, 8); g.lineTo(px, h); g.stroke();
  g.fillStyle = '#6ee7c8';
  g.beginPath(); g.moveTo(px - 4, 4); g.lineTo(px + 4, 4); g.lineTo(px, 11); g.fill();
}

/* ---------------- 保存・書き出し ---------------- */
function buildOut(el) {
  const p = P();
  el.innerHTML = `
    <div class="row"><span style="width:64px">モデル名</span><input type="text" id="oname" class="grow" value="${esc(p.name)}"></div>
    <h4>この端末に保存</h4>
    <div class="row">
      <button class="btn acc grow" id="oSave">保存する</button>
      <button class="btn grow" id="oList">保存したもの</button>
    </div>
    <h4>ファイル</h4>
    <div class="row">
      <button class="btn grow" id="oExp">.ugoku で書き出す</button>
      <button class="btn grow" id="oImp">読み込む</button>
    </div>
    <h4>絵・動画にする</h4>
    <div class="row">
      <button class="btn grow" id="oPng">PNGで保存</button>
      <button class="btn grow acc2" id="oVid">動画（${P().anim.dur}秒）</button>
    </div>
    <div class="note" id="ovnote">動画は WebM で保存されます。iPhone では対応していないことがあるので、そのときは PNG や画面収録をお使いください。</div>
    <div class="hr"></div>
    <div class="row">
      <button class="btn dim grow" id="oNew">まっさらな新規モデル</button>
      <button class="btn dim" id="oHelp">使い方</button>
    </div>
    <div class="note">オフラインでも動きます。ホーム画面に追加すると、ふつうのアプリのように開けます。</div>`;

  $('#oname').onchange = e => { snapshot(); p.name = e.target.value || p.name; };
  $('#oSave').onclick = async () => {
    try { await store.saveLocal(); toast('保存しました'); } catch (e) { toast('保存できません: ' + e.message, 3000); }
  };
  $('#oList').onclick = showSaved;
  $('#oExp').onclick = () => { store.exportJSON(); toast('書き出しました'); };
  $('#oImp').onclick = () => $('#jsonPick').click();
  $('#oPng').onclick = () => { rec.savePNG(glCanvas, p.name || 'ugokue'); toast('PNGを保存しました'); };
  $('#oVid').onclick = doRecord;
  $('#oNew').onclick = () => modal('新規モデル', 'いまのモデルは消えます。よろしいですか？', [{ label: 'やめる' }, {
    label: '新規', cls: 'warn', fn: () => { state.project = newProject(); clearHistory(); afterLoad(); fitView(); rebuildAll(); }
  }]);
  $('#oHelp').onclick = showHelp;
  if (!rec.canRecord()) $('#oVid').disabled = true;
}

async function showSaved() {
  let items = [];
  try { items = await store.listLocal(); } catch (e) { }
  const body = items.length
    ? items.map(i => `<div class="item" data-id="${i.id}">
        <div class="nm">${esc(i.name)}<div class="sub">${new Date(i.at).toLocaleString('ja-JP')}</div></div>
        <button data-a="load">開く</button><button data-a="del">🗑</button></div>`).join('')
    : '<div class="empty">まだ保存がありません</div>';
  const b = modal('保存したモデル', `<div class="list">${body}</div>`, [{ label: '閉じる' }]);
  b.querySelectorAll('.item').forEach(row => {
    row.onclick = async e => {
      const id = row.dataset.id, a = e.target.dataset?.a;
      if (a === 'del') { await store.deleteLocal(id); closeModal(); showSaved(); return; }
      try { await store.loadLocal(id); closeModal(); fitView(); rebuildAll(); toast('開きました'); }
      catch (err) { toast('開けません: ' + err.message, 3000); }
    };
  });
}

async function doRecord() {
  const sec = P().anim.dur;
  const body = modal('録画中', '<div class="mline">0%</div>再生しながら画面を録っています。', [{ label: '閉じる', keep: true }]);
  state.time = 0; state.playing = true; resetAuto(); updateTopbar();
  try {
    const blob = await rec.recordWebM(glCanvas, sec, pr => {
      body.querySelector('.mline').textContent = Math.round(pr * 100) + '%';
    });
    store.download(blob, `${P().name || 'ugokue'}.webm`);
    closeModal(); toast('動画を保存しました');
  } catch (e) {
    closeModal(); toast('録画できません: ' + e.message, 3200);
  }
  state.playing = false; updateTopbar();
}

/* ---------------- メニュー・ヘルプ ---------------- */
function openMenu() {
  modal('メニュー', `
    <div class="mline">ウゴク絵スタジオ</div>
    イラストにメッシュとボーンを入れて、パラメータで動かすためのツールです。
    データはすべてこの端末の中だけで扱われ、どこにも送信されません。`,
    [{ label: '閉じる' },
     { label: '使い方', fn: showHelp },
     { label: '全体表示', cls: 'acc2', fn: () => { fitView(); bus.emit('render'); } }]);
}

export function showHelp() {
  modal('使い方（5ステップ）', `
    <div class="mline">1. パーツ</div>透過PNGを部位ごとに読み込みます。まず<b>サンプル</b>を開いて仕組みを見るのが近道です。
    <div class="mline">2. メッシュ</div>読み込むと自動で網が張られます。細かさを変えて作り直せます。
    <div class="mline">3. ボーン</div>✚でドラッグして骨を引き、<b>自動ウェイト</b>。効き具合はブラシで直せます。
    <div class="mline">4. パラメータ</div>スライダーを端に振ってからキャラを動かすと、その形が記録されます。まばたきや口は<b>●頂点</b>で作ります。
    <div class="mline">5. アニメ・保存</div>キーを打って再生。PNG・動画・.ugokuファイルに書き出せます。
    <div class="mline">指の操作</div>2本指で拡大縮小と移動。左の道具で1本指の役割が変わります。`,
    [{ label: '閉じる', cls: 'acc' }]);
}
