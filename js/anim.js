/* ============================================================
   anim.js — タイムライン再生と、自動で入る動き
     ・タイムライン … パラメータごとにキーフレームを打って再生
     ・自動の動き   … まばたき・呼吸・髪の揺れ（物理）・視線追従
   ============================================================ */

import { state, P } from './state.js';
import { clamp, lerp, smooth } from './geom.js';

/* ---------------- タイムライン ---------------- */

export function trackOf(anim, pid, create = false) {
  if (!anim.tracks[pid] && create) anim.tracks[pid] = [];
  return anim.tracks[pid];
}

export function putKey(anim, pid, t, v) {
  const tr = trackOf(anim, pid, true);
  t = Math.round(t * 1000) / 1000;
  const hit = tr.find(k => Math.abs(k.t - t) < 1e-3);
  if (hit) hit.v = v; else tr.push({ t, v });
  tr.sort((a, b) => a.t - b.t);
}

export function delKey(anim, pid, t) {
  const tr = anim.tracks[pid];
  if (!tr) return;
  const i = tr.findIndex(k => Math.abs(k.t - t) < 0.03);
  if (i >= 0) tr.splice(i, 1);
  if (!tr.length) delete anim.tracks[pid];
}

/** 時刻 t でのトラックの値（キーが無ければ null） */
export function sample(tr, t) {
  if (!tr || !tr.length) return null;
  if (t <= tr[0].t) return tr[0].v;
  if (t >= tr[tr.length - 1].t) return tr[tr.length - 1].v;
  for (let i = 0; i < tr.length - 1; i++) {
    if (t >= tr[i].t && t <= tr[i + 1].t) {
      const u = (t - tr[i].t) / (tr[i + 1].t - tr[i].t || 1);
      return lerp(tr[i].v, tr[i + 1].v, smooth(u));
    }
  }
  return tr[0].v;
}

/* ---------------- 自動の動き ---------------- */

const auto = {
  blinkNext: 1.6, blinkT: -1,
  phase: 0,
  sway: { pos: 0, vel: 0 },
  gaze: { x: 0, y: 0 },
  headPrev: 0,
};

export const gazeTarget = { x: 0, y: 0, active: false };

/** モデル空間の座標を「見てほしい方向」として渡す */
export function lookAt(mx, my) {
  const p = P();
  gazeTarget.x = clamp((mx - p.size.w / 2) / (p.size.w * 0.55), -1, 1);
  gazeTarget.y = clamp((my - p.size.h * 0.33) / (p.size.h * 0.5), -1, 1);
  gazeTarget.active = true;
}
export function lookRelease() { gazeTarget.active = false; }

const byRole = r => P().params.find(p => p.role === r);

/**
 * 毎フレーム呼ぶ。再生中はタイムライン、そのあと自動の動きを重ねる。
 */
export function update(dt) {
  const p = P();
  const a = p.anim;
  auto.phase += dt;

  if (state.playing) {
    state.time += dt;
    if (state.time > a.dur) state.time = a.loop ? state.time % a.dur : (state.playing = false, a.dur);
  }

  // タイムラインで指定されたパラメータを反映
  const driven = new Set();
  for (const prm of p.params) {
    const tr = a.tracks[prm.id];
    if (!tr || !tr.length) continue;
    if (state.playing || state.scrub) {
      const v = sample(tr, state.time);
      if (v !== null) { prm.value = v; driven.add(prm.id); }
    }
  }

  // 自動の動きは「アニメ／保存」タブと再生中だけ。
  // 編集中に勝手に動くと、パラメータの形を作りづらいため。
  const preview = state.playing || state.mode === 'anim' || state.mode === 'out';
  if (!p.auto || !preview) return;

  /* まばたき */
  const eye = byRole('eye');
  if (p.auto.blink && eye && !driven.has(eye.id)) {
    if (auto.blinkT < 0) {
      auto.blinkNext -= dt;
      if (auto.blinkNext <= 0) { auto.blinkT = 0; auto.blinkNext = 2.2 + Math.random() * 4; }
    } else {
      auto.blinkT += dt;
      const T = 0.16;
      if (auto.blinkT >= T) auto.blinkT = -1;
      else {
        const u = auto.blinkT / T;
        eye.value = eye.max - (eye.max - eye.min) * Math.sin(u * Math.PI);
      }
    }
    if (auto.blinkT < 0) eye.value += (eye.max - eye.value) * Math.min(1, dt * 14);
  }

  /* 呼吸 */
  const br = byRole('breath');
  if (p.auto.breath && br && !driven.has(br.id)) {
    br.value = br.min + (br.max - br.min) * (0.5 + 0.5 * Math.sin(auto.phase * 1.35));
  }

  /* 視線追従（触っている間だけ顔を向ける。離すとゆっくり戻る） */
  const ax = byRole('angleX'), ay = byRole('angleY'), bx = byRole('bodyX');
  if (p.auto.gaze && !state.playing) {
    const tx = gazeTarget.active ? gazeTarget.x : 0;
    const ty = gazeTarget.active ? gazeTarget.y : 0;
    const k = Math.min(1, dt * (gazeTarget.active ? 7 : 2.4));
    auto.gaze.x += (tx - auto.gaze.x) * k;
    auto.gaze.y += (ty - auto.gaze.y) * k;
    if (ax && !driven.has(ax.id)) ax.value = auto.gaze.x * ax.max;
    if (ay && !driven.has(ay.id)) ay.value = auto.gaze.y * ay.max;
    if (bx && !driven.has(bx.id)) bx.value = auto.gaze.x * bx.max * 0.7;
  }

  /* 髪の揺れ（振り子） */
  const sw = byRole('sway');
  if (p.auto.sway && sw && !driven.has(sw.id)) {
    const head = ax ? ax.value / (ax.max || 1) : 0;
    const s = auto.sway;
    const stiff = 42, damp = 7.5;
    s.vel += ((head - s.pos) * stiff - s.vel * damp) * dt;
    s.pos += s.vel * dt;
    const lag = clamp((head - s.pos) * 2.2, -1, 1);
    sw.value = lerp(sw.min, sw.max, (lag + 1) / 2);
  }
}

export function resetAuto() {
  auto.sway.pos = auto.sway.vel = 0;
  auto.gaze.x = auto.gaze.y = 0;
  auto.blinkT = -1; auto.blinkNext = 1.4;
}
