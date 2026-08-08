/* ============================================================
   renderer.js — WebGL でテクスチャ付き三角形メッシュを描く
   変形は CPU 側（skeleton.js）で済ませ、ここは頂点を流し込むだけ。
   ============================================================ */

import { images } from './state.js';

const VS = `
attribute vec2 a_pos;
attribute vec2 a_uv;
uniform vec2 u_scale;
uniform vec2 u_center;
varying vec2 v_uv;
void main(){
  v_uv = a_uv;
  gl_Position = vec4((a_pos - u_center) * u_scale, 0.0, 1.0);
}`;

const FS = `
precision mediump float;
varying vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_alpha;
void main(){
  vec4 c = texture2D(u_tex, v_uv);
  float a = c.a * u_alpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(c.rgb * a, a);   // 乗算済みアルファで出力
}`;

let gl = null, prog = null, loc = null;
const texCache = new Map();    // imgId -> WebGLTexture
const bufCache = new Map();    // layerId -> {pos,uv,idx,triLen,uvLen}

export function initGL(canvas) {
  gl = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: true, antialias: true,
    preserveDrawingBuffer: true, depth: false,
  });
  if (!gl) return null;
  prog = link(VS, FS);
  gl.useProgram(prog);
  loc = {
    pos: gl.getAttribLocation(prog, 'a_pos'),
    uv: gl.getAttribLocation(prog, 'a_uv'),
    scale: gl.getUniformLocation(prog, 'u_scale'),
    center: gl.getUniformLocation(prog, 'u_center'),
    alpha: gl.getUniformLocation(prog, 'u_alpha'),
    tex: gl.getUniformLocation(prog, 'u_tex'),
  };
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  return gl;
}

function link(vs, fs) {
  const c = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, c(gl.VERTEX_SHADER, vs));
  gl.attachShader(p, c(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}

export function resize(canvas, w, h, dpr) {
  const W = Math.round(w * dpr), H = Math.round(h * dpr);
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  if (gl) gl.viewport(0, 0, W, H);
}

function texture(imgId) {
  let t = texCache.get(imgId);
  if (t) return t;
  const im = images.get(imgId);
  if (!im || !im.el) return null;
  t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, im.el);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  texCache.set(imgId, t);
  return t;
}

export function invalidate(layerId) {
  const b = bufCache.get(layerId);
  if (b) {
    gl.deleteBuffer(b.pos); gl.deleteBuffer(b.uv); gl.deleteBuffer(b.idx);
    bufCache.delete(layerId);
  }
}
export function invalidateTexture(imgId) {
  const t = texCache.get(imgId);
  if (t) { gl.deleteTexture(t); texCache.delete(imgId); }
}

/**
 * @param {object} project
 * @param {Map<string,Float32Array>} deformed 変形後の頂点
 * @param {{x,y,z}} cam
 * @param {{w,h}} view  CSSピクセルでのキャンバスサイズ
 */
export function draw(project, deformed, cam, view, dpr) {
  if (!gl) return;
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.useProgram(prog);
  gl.uniform2f(loc.scale, (2 * cam.z) / view.w, (-2 * cam.z) / view.h);
  gl.uniform2f(loc.center, cam.x, cam.y);
  gl.uniform1i(loc.tex, 0);
  gl.activeTexture(gl.TEXTURE0);

  for (const L of project.layers) {
    if (!L.visible || L.opacity <= 0.002) continue;
    const tex = texture(L.imgId);
    if (!tex) continue;
    const pos = deformed.get(L.id);
    if (!pos || !L.mesh.tris.length) continue;

    let b = bufCache.get(L.id);
    if (!b || b.triLen !== L.mesh.tris.length || b.uvLen !== L.mesh.uvs.length) {
      if (b) invalidate(L.id);
      b = {
        pos: gl.createBuffer(), uv: gl.createBuffer(), idx: gl.createBuffer(),
        triLen: L.mesh.tris.length, uvLen: L.mesh.uvs.length,
      };
      gl.bindBuffer(gl.ARRAY_BUFFER, b.uv);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L.mesh.uvs), gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.idx);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(L.mesh.tris), gl.STATIC_DRAW);
      bufCache.set(L.id, b);
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, b.pos);
    gl.bufferData(gl.ARRAY_BUFFER, pos, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc.pos);
    gl.vertexAttribPointer(loc.pos, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, b.uv);
    gl.enableVertexAttribArray(loc.uv);
    gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 0, 0);

    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1f(loc.alpha, L.opacity);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, b.idx);
    gl.drawElements(gl.TRIANGLES, b.triLen, gl.UNSIGNED_SHORT, 0);
  }
}

/** 画面のスナップショット（PNG） */
export function snapshotPNG(canvas) {
  return canvas.toDataURL('image/png');
}
