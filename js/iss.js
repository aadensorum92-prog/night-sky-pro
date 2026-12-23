// The International Space Station up close: NASA's own 3D model, at its true size and attitude for this moment,
// lit by the real Sun direction, with the solar wings turned to face the Sun as they do in orbit.
import { D2R, dot, cross, norm, mvec } from './astro.js';

export const ISS_NORAD = 25544, ISS_SPAN = 109; // metres, wing tip to wing tip
const EARTH = 6371, RAD = 64; // km; metres from the centre to the farthest wing tip
// where each solar wing sits: a half turn of one of the two stored wing shapes, then a shift along the truss (metres)
const WINGS = [
  ['wingA', [1, 1, 1], 0], ['wingA', [-1, 1, -1], 0], ['wingA', [-1, 1, -1], 15], ['wingB', [1, 1, 1], 0],      // 1A 3A 1B 3B, starboard
  ['wingA', [1, -1, -1], 0], ['wingB', [-1, -1, 1], -15], ['wingA', [1, -1, -1], 15], ['wingA', [-1, -1, 1], 15], // 4A 2A 2B 4B, port
];
const HINGE = { wingA: [0, 33.4, -0.7], wingB: [0, 48.4, -0.7] };                 // the mast each stored wing turns about

const VS = `#version 300 es
precision highp float;
in vec3 aPos; in vec3 aNor; in vec2 aUv; in float aMat;
uniform vec3 uLo; uniform float uExt; uniform mat3 uRot; uniform vec3 uMove;   // part -> station
uniform mat3 uView; uniform vec2 uHalf; uniform vec2 uMid;                      // station -> screen
uniform mat3 uSunM;
out vec3 vN; out vec2 vUv; flat out float vMat; out vec3 vP; out vec3 vS;
void main(){
  vec3 p = uRot * (uLo + aPos * uExt) + uMove;
  vN = uRot * aNor; vUv = aUv * 4.0; vMat = aMat; vP = p;
  vS = uSunM * p * 0.5 + 0.5;
  vec3 s = uView * p;
  gl_Position = vec4((s.xy - uMid) / uHalf, s.z, 1.0);
}`;
const FS = `#version 300 es
precision highp float; precision highp sampler2DArray; precision highp sampler2DShadow;
in vec3 vN; in vec2 vUv; flat in float vMat; in vec3 vP; in vec3 vS;
uniform sampler2DArray uTex; uniform sampler2DShadow uShadow; uniform vec2 uMetal[64];
uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uEarthCol; uniform vec3 uAmb; uniform vec3 uEye;
out vec4 o;
void main(){
  int m = int(vMat + 0.5);
  vec4 t = texture(uTex, vec3(vUv, vMat));
  if (t.a < 0.02) discard;                        // lattice masts and grids: see-through in proportion (alpha to coverage)
  vec3 alb = pow(t.rgb / t.a, vec3(2.2));
  vec3 N = normalize(vN); if (dot(N, uEye) < 0.0) N = -N;
  float nl = max(dot(N, uSun), 0.0);
  float sh = 0.0;
  if (nl > 0.0) {
    float bias = 0.0012 + 0.0025 * (1.0 - nl);
    vec2 px = vec2(1.0 / 2048.0);
    for (int i = 0; i < 4; i++) sh += texture(uShadow, vec3(vS.xy + (vec2(i & 1, i >> 1) * 1.5 - 0.75) * px, vS.z - bias));
    sh *= 0.25;
  }
  float metal = uMetal[m].x * 0.35;
  vec3 H = normalize(uSun + uEye);
  float spec = pow(max(dot(N, H), 0.0), 42.0) * (0.10 + 0.9 * metal);
  // sunlight, the glow of the Earth below (z points down to it), and a little fill so shapes stay readable
  vec3 c = alb * (uSunCol * nl * sh + uEarthCol * (0.5 + 0.5 * N.z) + uAmb) + uSunCol * spec * sh * mix(vec3(1.0), alb * 1.6, metal);
  vec3 R = reflect(-uEye, N); c += uEarthCol * smoothstep(0.0, 1.0, R.z) * 0.10 * (0.3 + metal);
  c = c * (1.0 + c / 9.0) / (1.0 + c * 0.85);      // soft highlights, as a camera would show them
  o = vec4(pow(c, vec3(1.0 / 2.2)), min(1.0, t.a * 1.3));
}`;
const DVS = `#version 300 es
precision highp float;
in vec3 aPos; uniform vec3 uLo; uniform float uExt; uniform mat3 uRot; uniform vec3 uMove; uniform mat3 uSunM;
void main(){ gl_Position = vec4(uSunM * (uRot * (uLo + aPos * uExt) + uMove), 1.0); }`;
const DFS = `#version 300 es
precision highp float; void main(){}`;
const CVS = `#version 300 es
in vec2 aP; uniform vec4 uBox; uniform vec2 uUv; out vec2 vT;
void main(){ vT = (aP * 0.5 + 0.5) * uUv; gl_Position = vec4(mix(uBox.xy, uBox.zw, aP * 0.5 + 0.5), 0.0, 1.0); }`;
const CFS = `#version 300 es
precision highp float; in vec2 vT; uniform sampler2D uT; uniform float uA; out vec4 o; void main(){ o = texture(uT, vT) * uA; }`;

const col = (a, b, c) => new Float32Array([...a, ...b, ...c]);                 // columns
const rotX = a => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const rotY = a => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const mul = (A, B) => { const o = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]); return o; };
const T = M => new Float32Array([M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]]);

// How the station is placed at a moment. at(ms) gives { enu, range (km), height, lit }; the result is in the observer's
// east-north-up frame. The station flies with its x axis along the orbit and its z axis toward the Earth's centre.
export function issPose(at, ms, latDeg, sunEnu) {
  const l = at(ms), a = at(ms - 500), b = at(ms + 500); if (!l || !a || !b) return null;
  const r = [l.enu[0] * l.range, l.enu[1] * l.range, l.enu[2] * l.range + EARTH]; // from the Earth's centre
  const w = [0, Math.cos(latDeg * D2R) * 7.2921e-5, Math.sin(latDeg * D2R) * 7.2921e-5], spin = cross(w, r);
  const v = [0, 1, 2].map(i => b.enu[i] * b.range - a.enu[i] * a.range + spin[i]);
  const z = norm(r.map(x => -x)), k = dot(v, z), x = norm(v.map((q, i) => q - k * z[i])), y = cross(z, x);
  const toBody = u => [dot(u, x), dot(u, y), dot(u, z)];
  const sunUp = -dot(sunEnu, z), dip = Math.acos(EARTH / Math.max(EARTH + 100, EARTH + l.height));  // the station sees past the horizon
  const f = Math.max(0, Math.min(1, (Math.asin(sunUp) + dip) / (3 * D2R)));                          // sunrise and sunset, over 3 degrees
  return { enu: l.enu, range: l.range, axes: [x, y, z], sun: toBody(sunEnu), eye: toBody(l.enu.map(q => -q)), light: l.lit ? Math.max(f, 0.08) : 0, day: Math.max(0, Math.min(1, (sunUp + 0.1) / 0.5)) };
}

export class IssLayer {
  constructor(gl, compile, onReady) { this.gl = gl; this.compile = compile; this.onReady = onReady; this.state = 'idle'; this.fb = null; this.shKey = null; }
  async load(base) {
    if (this.state === 'loading' || this.state === 'ready' || (this.state === 'failed' && Date.now() - this.failedAt < 15e3)) return;
    this.state = 'loading';
    try {
      const get = async f => { const r = await fetch(base + f); if (!r.ok) throw new Error(f); return r; };
      const [bin, img] = await Promise.all([
        get('iss.bin').then(async r => { const b = new Uint8Array(await r.arrayBuffer()); return b[0] === 31 && b[1] === 139 ? new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : b.buffer; }),
        get('iss.webp').then(r => r.blob()).then(b => createImageBitmap(b, { premultiplyAlpha: 'none' })),
      ]);
      this.build(bin, img); this.state = 'ready'; this.onReady();
    } catch (e) { this.state = 'failed'; this.failedAt = Date.now(); console.warn('ISS model', e); }
  }
  build(buf, img) {
    const gl = this.gl, hl = new DataView(buf).getUint32(0, true), H = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl))), at = 4 + hl;
    this.prog = this.compile(gl, VS, FS); this.depth = this.compile(gl, DVS, DFS); this.comp = this.compile(gl, CVS, CFS);
    this.metal = new Float32Array(128); H.mats.forEach((m, i) => { this.metal[i * 2] = m[1]; this.metal[i * 2 + 1] = m[2]; });
    this.parts = {};
    for (const [name, p] of Object.entries(H.parts)) {
      const n = p.nv, V = new ArrayBuffer(n * 16), u16 = new Uint16Array(V), i16 = new Int16Array(V), i8 = new Int8Array(V), u8 = new Uint8Array(V);
      const undo = (A, off, out, step, start) => { const a = new A(buf, at + off, n), c = new A(1); for (let i = 0; i < n; i++) { c[0] += a[i]; out[start + i * step] = c[0]; } };
      p.P.forEach((o, a) => undo(Uint16Array, o, u16, 8, a)); p.N.forEach((o, a) => undo(Int8Array, o, i8, 16, 8 + a)); p.U.forEach((o, a) => undo(Int16Array, o, i16, 8, 6 + a)); undo(Uint8Array, p.M, u8, 16, 6);
      const lo = new Uint16Array(buf, at + p.IL, p.ni), hi = new Uint8Array(buf, at + p.IH, p.ni), idx = new Uint32Array(p.ni); let q = 0;
      for (let i = 0; i < p.ni; i++) { const z = lo[i] | hi[i] << 16; q += (z >>> 1) ^ -(z & 1); idx[i] = q; }
      const vb = gl.createBuffer(), ib = gl.createBuffer(), vao = gl.createVertexArray();
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, V, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      for (const [pr, set] of [[this.prog, [['aPos', 3, gl.UNSIGNED_SHORT, true, 0], ['aMat', 1, gl.UNSIGNED_BYTE, false, 6], ['aNor', 3, gl.BYTE, true, 8], ['aUv', 2, gl.SHORT, true, 12]]]])
        for (const [k, s, t, nrm, o] of set) { gl.enableVertexAttribArray(pr.a[k]); gl.vertexAttribPointer(pr.a[k], s, t, nrm, 16, o); }
      const dv = gl.createVertexArray(); gl.bindVertexArray(dv); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
      gl.enableVertexAttribArray(this.depth.a.aPos); gl.vertexAttribPointer(this.depth.a.aPos, 3, gl.UNSIGNED_SHORT, true, 16, 0);
      gl.bindVertexArray(null);
      this.parts[name] = { vao, dv, ni: p.ni, lo: p.lo, ext: p.ext };
    }
    // colour tiles -> one texture layer per material, so each can repeat
    const s = H.tile, layers = H.mats.length, cv = document.createElement('canvas'); cv.width = cv.height = s; const cx = cv.getContext('2d', { willReadFrequently: true });
    this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.log2(s) + 1, gl.RGBA8, s, s, layers);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (let i = 0; i < layers; i++) { cx.clearRect(0, 0, s, s); cx.drawImage(img, (i % H.cols) * s, Math.floor(i / H.cols) * s, s, s, 0, 0, s, s); gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, s, s, 1, gl.RGBA, gl.UNSIGNED_BYTE, cv); }
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); img.close?.();
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const an = gl.getExtension('EXT_texture_filter_anisotropic'); if (an) gl.texParameterf(gl.TEXTURE_2D_ARRAY, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    this.shTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.shTex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, 2048, 2048);
    for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.shFb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shTex, 0); gl.drawBuffers([gl.NONE]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  // the drawing list: every part with its turn and shift. The outer truss turns once per orbit, each wing tilts on its mast.
  pose(sun) {
    const I = [1, 0, 0, 0, 1, 0, 0, 0, 1], list = [['body', I, [0, 0, 0]]];
    const alpha = Math.atan2(-sun[0], -sun[2]), A = rotY(alpha);                    // brings the Sun into the plane the wings can face
    const s = mvec(rotY(-alpha), sun);
    list.push(['port', A, [0, 0, 0]], ['stbd', A, [0, 0, 0]]);
    for (const [part, g, out] of WINGS) {
      const G = [g[0], 0, 0, 0, g[1], 0, 0, 0, g[2]], l = [s[0] * g[0], s[1] * g[1], s[2] * g[2]]; // the Sun as the stored wing sees it
      const beta = Math.atan2(-l[2], -l[1]), B = rotX(beta);                         // the cells face inboard (-y) at rest
      const h = HINGE[part], q = mvec(B, h), m = [h[0] - q[0], h[1] - q[1] + out, h[2] - q[2]];
      list.push([part, mul(A, mul(G, B)), mvec(A, mvec(G, m))]);
    }
    return list;
  }
  each(list, pr, vao) {
    const gl = this.gl;
    for (const [name, M, m] of list) {
      const p = this.parts[name];
      gl.uniform3fv(pr.u.uLo, p.lo); gl.uniform1f(pr.u.uExt, p.ext); gl.uniformMatrix3fv(pr.u.uRot, false, T(M)); gl.uniform3fv(pr.u.uMove, m);
      if (name[0] === 'w') gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE);   // front and back of a solar sheet are a hair apart
      gl.bindVertexArray(p[vao]); gl.drawElements(gl.TRIANGLES, p.ni, gl.UNSIGNED_INT, 0);
    }
    gl.disable(gl.CULL_FACE);
  }
  target(w, h) {
    const gl = this.gl; w = Math.ceil(w / 256) * 256; h = Math.ceil(h / 256) * 256;
    if (this.fb && this.fb.w >= w && this.fb.h >= h) return this.fb;
    if (this.fb) { w = Math.max(w, this.fb.w); h = Math.max(h, this.fb.h); this.free(); }
    const s = Math.min(4, gl.getParameter(gl.MAX_SAMPLES)), rb = f => { const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, s, f, w, h); return r; };
    const ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms); const c = rb(gl.RGBA8), d = rb(gl.DEPTH_COMPONENT24);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, c); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const rs = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, rs); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return this.fb = { ms, rs, c, d, t, w, h };
  }
  free() { const gl = this.gl, f = this.fb; if (!f) return; gl.deleteFramebuffer(f.ms); gl.deleteFramebuffer(f.rs); gl.deleteRenderbuffer(f.c); gl.deleteRenderbuffer(f.d); gl.deleteTexture(f.t); this.fb = null; }
  // f: { pose, c (camera-space direction), toCam (ENU -> camera, row-major), k (pixels per radian), alpha }
  draw(f, W, H, quad) {
    if (this.state !== 'ready') return;
    const gl = this.gl, P = f.pose, c = f.c, d = 1 - c[2], g = 2 * f.k / d / (P.range * 1000);     // device pixels per metre
    const X = [], Y = [], Z = [];
    for (const ax of P.axes) { // where one metre along each station axis lands on the screen, and how far it is in depth
      const t = mvec(f.toCam, ax), r = dot(t, c), u = [t[0] - r * c[0], t[1] - r * c[1], t[2] - r * c[2]];
      X.push(g * (u[0] + c[0] * u[2] / d)); Y.push(g * (u[1] + c[1] * u[2] / d)); Z.push(r / RAD);
    }
    const cx = 2 * c[0] / d * f.k, cy = 2 * c[1] / d * f.k, R = RAD * g;                                // centre, measured from mid-screen
    const x0 = Math.max(-W / 2, Math.floor(cx - R)), x1 = Math.min(W / 2, Math.ceil(cx + R)), y0 = Math.max(-H / 2, Math.floor(cy - R)), y1 = Math.min(H / 2, Math.ceil(cy + R));
    if (x1 - x0 < 2 || y1 - y0 < 2) return;
    const w = Math.round(x1 - x0), h = Math.round(y1 - y0), sun = P.sun, list = this.pose(sun);
    // light: shadows are redrawn only when the Sun has moved a little against the station
    const su = norm(cross(Math.abs(sun[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], sun)), sv = cross(sun, su), q = 1 / RAD;
    const S = new Float32Array([su[0] * q, sv[0] * q, -sun[0] * q, su[1] * q, sv[1] * q, -sun[1] * q, su[2] * q, sv[2] * q, -sun[2] * q]);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.depthFunc(gl.LEQUAL); gl.disable(gl.BLEND);
    if (P.light > 0 && (!this.shKey || dot(this.shKey, sun) < 0.99999)) {
      this.shKey = sun; this.shM = S;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shFb); gl.viewport(0, 0, 2048, 2048); gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.useProgram(this.depth.p); gl.uniformMatrix3fv(this.depth.u.uSunM, false, S); this.each(list, this.depth, 'dv');
    }
    const T0 = this.target(w, h), p = this.prog;
    gl.bindFramebuffer(gl.FRAMEBUFFER, T0.ms); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(p.p);
    gl.uniformMatrix3fv(p.u.uView, false, col([X[0], Y[0], Z[0]], [X[1], Y[1], Z[1]], [X[2], Y[2], Z[2]]));
    gl.uniform2f(p.u.uHalf, w / 2, h / 2); gl.uniform2f(p.u.uMid, (x0 + x1) / 2 - cx, (y0 + y1) / 2 - cy);
    gl.uniformMatrix3fv(p.u.uSunM, false, this.shM || S); gl.uniform3fv(p.u.uSun, sun); gl.uniform3fv(p.u.uEye, P.eye);
    const L = P.light, low = 1 - L;
    gl.uniform3f(p.u.uSunCol, 2.1 * Math.min(1, L * 3), 2.05 * L ** (0.6 + low), 1.95 * L ** (1 + 2 * low));
    gl.uniform3f(p.u.uEarthCol, 0.02 + 0.30 * P.day, 0.03 + 0.38 * P.day, 0.045 + 0.50 * P.day); gl.uniform3f(p.u.uAmb, 0.030, 0.034, 0.045);
    gl.uniform2fv(p.u['uMetal[0]'], this.metal);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.tex); gl.uniform1i(p.u.uTex, 2);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.shTex); gl.uniform1i(p.u.uShadow, 3);
    gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    this.each(list, p, 'vao');
    gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE); gl.bindVertexArray(null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, T0.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, T0.rs); gl.blitFramebuffer(0, 0, T0.w, T0.h, 0, 0, T0.w, T0.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.disable(gl.DEPTH_TEST); gl.viewport(0, 0, W, H);
    // onto the sky
    const m = this.comp; gl.useProgram(m.p); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindTexture(gl.TEXTURE_2D, T0.t); gl.uniform1i(m.u.uT, 3); gl.uniform1f(m.u.uA, f.alpha);
    gl.uniform4f(m.u.uBox, x0 / W * 2, y0 / H * 2, x1 / W * 2, y1 / H * 2); gl.uniform2f(m.u.uUv, w / T0.w, h / T0.h);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.enableVertexAttribArray(m.a.aP); gl.vertexAttribPointer(m.a.aP, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.disableVertexAttribArray(m.a.aP);
    gl.activeTexture(gl.TEXTURE0);
  }
}
