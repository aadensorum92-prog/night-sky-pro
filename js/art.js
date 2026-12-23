// Constellation artwork: hand-made public-domain illustrations, each warped onto the sky by a mesh of
// sky directions that was measured from the original plate (see tools/atlas). Textures load lazily as
// figures come into view; a sharper copy loads when a figure fills a large part of the screen. The app fades the
// artwork out as the view zooms in (opts.fade), and stops drawing it once it is gone.

const VS = `#version 300 es
precision highp float;
in vec3 aPos; in vec2 aUV;
uniform mat3 uC; uniform float uK; uniform vec2 uRes; uniform float uZ;
out vec2 vUV; out float vFar;
void main(){
  vec3 c = uC * aPos;
  vUV = aUV; vFar = c.z;
  float zz = min(c.z, 0.97);
  vec2 p = 2.0 * c.xy / (1.0 - zz) * uK;
  gl_Position = vec4(p / (0.5 * uRes), uZ, 1.0);
}`;

// Colour treatments of the original hand colouring. The texture is premultiplied.
const FS = `#version 300 es
precision highp float;
in vec2 vUV; in float vFar;
uniform sampler2D uTex; uniform int uMode; uniform float uAlpha; uniform float uGain; uniform float uCut;
out vec4 o;
void main(){
  vec4 t = texture(uTex, vUV);
  if (t.a < uCut) discard;
  vec3 c = t.rgb / t.a;
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  float a = t.a;
  vec3 r;
  if (uMode == 0) r = c;                                                   // hand-coloured
  else if (uMode == 1) r = vec3(l) * vec3(1.08, 0.87, 0.62) + vec3(0.03, 0.02, 0.0); // sepia
  else if (uMode == 2) r = vec3(l);                                        // black & white
  else if (uMode == 3) r = mix(vec3(0.30, 0.19, 0.05), vec3(1.0, 0.83, 0.42), l); // gold leaf
  else if (uMode == 4) r = mix(vec3(0.03, 0.10, 0.30), vec3(0.62, 0.80, 1.0), l); // blue ink
  else if (uMode == 5) r = mix(vec3(0.28, 0.05, 0.03), vec3(1.0, 0.66, 0.52), l); // red chalk
  else {                                                                    // engraved lines only
    float ink = smoothstep(0.78, 0.25, l);
    r = vec3(0.86, 0.91, 1.0); a *= ink;
  }
  a *= uAlpha * smoothstep(0.97, 0.9, vFar);
  o = vec4(r * uGain * a, a);
}`;

export const ART_MODES = [
  { name: 'Hand-coloured', sw: 'conic-gradient(#c9a25a,#7fa0c8,#c77d6b,#9cb27a,#c9a25a)' },
  { name: 'Sepia', sw: '#b08a5a' },
  { name: 'Black & white', sw: 'linear-gradient(90deg,#111 50%,#eee 50%)' },
  { name: 'Gold leaf', sw: 'linear-gradient(135deg,#5a3b0c,#ffd56a)' },
  { name: 'Blue ink', sw: 'linear-gradient(135deg,#0a1f55,#9cc8ff)' },
  { name: 'Red chalk', sw: 'linear-gradient(135deg,#4a0c06,#ffa889)' },
  { name: 'Engraved lines', sw: 'repeating-linear-gradient(45deg,#dfe8ff 0 2px,transparent 2px 5px)' },
];

// Artwork sets. Each lives in art/<id>/ with figures.json and one WebP (plus @2x) per figure.
export const ART_STYLES = [
  { id: 'greek', name: 'Greek & Roman', credit: 'Greek & Roman artwork: Sidney Hall, “Urania’s Mirror” (London, 1824), scans from the Library of Congress; far-southern figures: Johann Elert Bode, “Uranographia” (Berlin, 1801), scans via Wikimedia Commons. Public domain.' },
  { id: 'chinese', name: 'Chinese', credit: 'Chinese artwork: “Divinities of the Planets and Constellations”, a 16th-century Chinese handscroll attributed to Qiu Ying, The Metropolitan Museum of Art, New York (1989.235.4). Public domain.' },
];

function compile(gl, vs, fs) {
  const mk = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.bindAttribLocation(p, 0, 'aPos'); gl.bindAttribLocation(p, 1, 'aUV');
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {};
  for (const n of ['uC', 'uK', 'uRes', 'uTex', 'uMode', 'uAlpha', 'uGain', 'uZ', 'uCut']) u[n] = gl.getUniformLocation(p, n);
  return { p, u };
}

const D2R = Math.PI / 180;
const unit = (ra, dec) => [Math.cos(dec * D2R) * Math.cos(ra * D2R), Math.cos(dec * D2R) * Math.sin(ra * D2R), Math.sin(dec * D2R)];

export class ArtLayer {
  constructor(gl, onChange) {
    this.gl = gl; this.onChange = onChange || (() => {});
    this.prog = compile(gl, VS, FS);
    this.figs = []; this.base = ''; this.style = null;
    this.idx = new Map(); // grid size -> index buffer
    this.loading = 0; this.useCount = 0;
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  }
  async setStyle(style, base) {
    if (this.style === style) return;
    this.style = style;
    this.clear();
    if (!style) return;
    const url = base + style + '/figures.json';
    const list = await (await fetch(url)).json();
    if (this.style !== style) return;
    this.base = base + style + '/';
    this.figs = list.map(f => this.prepare(f));
    this.onChange();
  }
  clear() {
    const gl = this.gl;
    for (const f of this.figs) {
      for (const k of ['lo', 'hi']) if (f[k] && f[k].tex) gl.deleteTexture(f[k].tex);
      gl.deleteBuffer(f.vbo); gl.deleteVertexArray(f.vao);
    }
    this.figs = [];
  }
  indexBuffer(G) {
    if (this.idx.has(G)) return this.idx.get(G);
    const gl = this.gl, ind = [];
    for (let j = 0; j < G - 1; j++) for (let i = 0; i < G - 1; i++) {
      const a = j * G + i, b = a + 1, c = a + G, d = c + 1;
      ind.push(a, c, b, b, c, d);
    }
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ind), gl.STATIC_DRAW);
    const e = { buf, n: ind.length };
    this.idx.set(G, e);
    return e;
  }
  prepare(f) {
    if (f.planet) return this.preparePlanet(f);
    const gl = this.gl, G = f.grid, n = G * G, data = new Float32Array(n * 5);
    for (let k = 0; k < n; k++) {
      const v = unit(f.radec[2 * k], f.radec[2 * k + 1]);
      data.set([v[0], v[1], v[2], (k % G) / (G - 1), Math.floor(k / G) / (G - 1)], k * 5);
    }
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    const ib = this.indexBuffer(G);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib.buf);
    gl.bindVertexArray(null);
    return { id: f.id, con: f.con, name: f.name, c: unit(f.c[0], f.c[1]), r: f.r * D2R, w: f.w, h: f.h, vao, vbo, n: ib.n, lo: null, hi: null, used: 0 };
  }
  // A planet's spirit rides along with its planet: the picture hangs, north side up, so that the planet shines
  // just above the rider's head. The mesh is laid out again whenever the planet has moved.
  preparePlanet(f) {
    const gl = this.gl, G = f.grid, vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const vbo = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, G * G * 20, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    const ib = this.indexBuffer(G);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib.buf);
    gl.bindVertexArray(null);
    return { id: f.id, planet: f.planet, deg: f.deg, at: f.at, G, dir: null, c: null, r: 0, w: f.w, h: f.h, vao, vbo, n: ib.n, lo: null, hi: null, used: 0 };
  }
  follow(f, d) {
    if (f.dir && d[0] * f.dir[0] + d[1] * f.dir[1] + d[2] * f.dir[2] > 1 - 1e-8) return; // moved less than half an arcminute
    const gl = this.gl, G = f.G, data = new Float32Array(G * G * 5), q = Math.hypot(d[0], d[1]) || 1e-9;
    const e = [-d[1] / q, d[0] / q, 0], n = [-d[2] * d[0] / q, -d[2] * d[1] / q, q]; // east and north at the planet
    const at = (u, v) => {
      const x = -Math.tan((u - f.at[0]) * f.deg[0] * D2R), y = Math.tan((f.at[1] - v) * f.deg[1] * D2R), L = Math.hypot(1, x, y);
      return [0, 1, 2].map(i => (d[i] + x * e[i] + y * n[i]) / L);
    };
    for (let k = 0; k < G * G; k++) {
      const u = (k % G) / (G - 1), v = Math.floor(k / G) / (G - 1);
      data.set([...at(u, v), u, v], k * 5);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, f.vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data);
    f.dir = d.slice(); f.c = at(0.5, 0.5);
    f.r = Math.max(...[[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => { const p = at(u, v); return Math.acos(Math.min(1, p[0] * f.c[0] + p[1] * f.c[1] + p[2] * f.c[2])); }));
  }
  load(f, which) {
    const slot = { tex: null, ready: false };
    f[which] = slot;
    this.loading++;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      this.loading--;
      if (!this.figs.includes(f)) return;
      const gl = this.gl, t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(this.aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      slot.tex = t; slot.ready = true;
      this.onChange();
    };
    img.onerror = () => { this.loading--; };
    img.src = this.base + f.id + (which === 'hi' ? '@2x' : '') + '.webp';
  }
  // free textures of figures that have not been on screen for a while (keeps phone GPU memory low)
  evict() {
    const gl = this.gl, live = this.figs.filter(f => f.lo && f.lo.ready).sort((a, b) => b.used - a.used);
    live.slice(28).forEach(f => { gl.deleteTexture(f.lo.tex); f.lo = null; if (f.hi && f.hi.tex) gl.deleteTexture(f.hi.tex); f.hi = null; });
    const hi = this.figs.filter(f => f.hi && f.hi.ready).sort((a, b) => b.used - a.used);
    hi.slice(6).forEach(f => { gl.deleteTexture(f.hi.tex); f.hi = null; });
  }
  // f: frame from the app. opts: {mode, alpha, gain, fade, planets: name -> direction, only: set of constellations to show, or null for all}
  draw(fr, uC, kDev, W, H, dpr, opts) {
    if (!this.figs.length || opts.alpha <= 0) return;
    const gl = this.gl, P = this.prog, M = fr.jToCam;
    const half = Math.atan(Math.hypot(W, H) / (4 * kDev)) * 2; // view radius (rad) to the screen corner
    gl.useProgram(P.p);
    gl.uniformMatrix3fv(P.u.uC, false, uC); gl.uniform1f(P.u.uK, kDev); gl.uniform2f(P.u.uRes, W, H);
    gl.uniform1i(P.u.uMode, opts.mode); gl.uniform1f(P.u.uAlpha, opts.alpha); gl.uniform1f(P.u.uGain, opts.gain);
    gl.activeTexture(gl.TEXTURE2); gl.uniform1i(P.u.uTex, 2);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.useCount++;
    let drew = false;
    // planet spirits go first and claim their pixels in the depth buffer, so a constellation's figure passes behind them
    const spirits = opts.planets ? this.figs.filter(f => f.planet && opts.planets[f.planet]) : [];
    for (const f of spirits) this.follow(f, opts.planets[f.planet]);
    if (spirits.length) { gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(false); }
    gl.uniform1f(P.u.uZ, 0); gl.uniform1f(P.u.uCut, 0.004);
    for (const f of [...spirits, ...this.figs.filter(f => !f.planet && (!opts.only || opts.only.has(f.con)))]) {
      const c = f.c, cz = M[6] * c[0] + M[7] * c[1] + M[8] * c[2];
      const ang = Math.acos(Math.max(-1, Math.min(1, -cz)));
      if (ang - f.r > half || ang + f.r > 2.2) continue; // off screen, or reaching round behind the viewer
      f.used = this.useCount;
      if (!f.lo) this.load(f, 'lo');
      const onScreen = 2 * f.r * kDev; // device px across, roughly
      if (onScreen > 1500 && opts.fade > 0.5 && !f.hi && f.lo.ready) this.load(f, 'hi'); // no sharper copy while fading out
      const tex = f.hi && f.hi.ready ? f.hi.tex : f.lo.ready ? f.lo.tex : null;
      if (!tex) continue;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.bindVertexArray(f.vao);
      if (spirits.length) gl.uniform1f(P.u.uZ, f.planet ? 0.05 * spirits.indexOf(f) : 0.5);
      if (f.planet) { // first its solid shape into the depth buffer, then the picture itself
        gl.colorMask(false, false, false, false); gl.depthMask(true); gl.uniform1f(P.u.uCut, 0.5);
        gl.drawElements(gl.TRIANGLES, f.n, gl.UNSIGNED_SHORT, 0);
        gl.colorMask(true, true, true, true); gl.depthMask(false); gl.uniform1f(P.u.uCut, 0.004);
      }
      gl.drawElements(gl.TRIANGLES, f.n, gl.UNSIGNED_SHORT, 0);
      drew = true;
    }
    gl.bindVertexArray(null);
    gl.disable(gl.DEPTH_TEST); gl.depthMask(true);
    if (this.useCount % 120 === 0) this.evict();
    return drew;
  }
}
