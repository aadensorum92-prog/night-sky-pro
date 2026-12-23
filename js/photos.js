// Real photographs of nebulae and galaxies. Each one was lined up with the sky by matching the stars in
// it to the Gaia catalogue (see tools/photos), so its stars sit exactly where the app's own stars are. A picture fades
// in once its object is big enough on the screen: a small copy first, then the sharp one. Closer views, such as the
// Pillars of Creation, lie on top of wider ones.
const VS = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUV;
uniform mat3 uC; uniform float uK; uniform vec2 uRes;
out vec2 vUV;
void main(){
  vec3 c = uC * aPos; vUV = aUV;
  gl_Position = vec4(2.0 * c.xy / (1.0 - min(c.z, 0.9)) * uK / (0.5 * uRes), 0.0, 1.0);
}`;
const FS = `#version 300 es
precision highp float;
in vec2 vUV; uniform sampler2D uTex; uniform float uAlpha; uniform float uEdge;
out vec4 o;
void main(){
  vec3 c = texture(uTex, vUV).rgb; float a;
  if (uEdge > 0.0) {                                // the picture melts into the sky, or into the wider picture under it
    vec2 q = pow(abs(vUV * 2.0 - 1.0), vec2(2.6));
    a = 1.0 - smoothstep(1.0 - uEdge, 1.0, pow(q.x + q.y, 1.0 / 2.6)); c *= a;
  } else a = smoothstep(0.0, 0.22, max(c.r, max(c.g, c.b))); // an object on black: only its light is added
  o = vec4(c, a) * uAlpha;
}`;

const D2R = Math.PI / 180, SHOW = [46, 130]; // how wide a picture must be on the screen (CSS px) to start and finish fading in
const MAX_SMALL = 16, MAX_SHARP = 3;          // pictures kept in memory
const unit = (ra, dec) => [Math.cos(dec * D2R) * Math.cos(ra * D2R), Math.cos(dec * D2R) * Math.sin(ra * D2R), Math.sin(dec * D2R)];
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class PhotoLayer {
  constructor(gl, compile, onReady) {
    this.gl = gl; this.prog = compile(gl, VS, FS); this.onReady = onReady; this.list = []; this.loading = 0; this.clock = 0; this.dim = new Map(); this.files = new Map();
    this.max = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)); this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
  }
  async load(base) {
    const r = await fetch(base + 'photos.json'); if (!r.ok) throw new Error(r.status);
    const list = await r.json(); this.base = base;
    this.list = list.map(p => ({ ...p, v: unit(p.c[0], p.c[1]), rad: p.r * D2R, wide: p.w * D2R, vao: null, small: null, sharp: null, used: 0 })).sort((a, b) => b.wide - a.wide);
    this.onReady(); return this.list;
  }
  mesh(p) {
    const gl = this.gl, G = p.g, data = new Float32Array(G * G * 5), ind = [];
    for (let k = 0; k < G * G; k++) data.set([...unit(p.m[2 * k], p.m[2 * k + 1]), (k % G) / (G - 1), Math.floor(k / G) / (G - 1)], k * 5);
    for (let j = 0; j < G - 1; j++) for (let i = 0; i < G - 1; i++) { const a = j * G + i; ind.push(a, a + G, a + 1, a + 1, a + G, a + G + 1); }
    p.vao = gl.createVertexArray(); gl.bindVertexArray(p.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ind), gl.STATIC_DRAW);
    gl.bindVertexArray(null); p.n = ind.length;
  }
  file(name) { // a shared file is fetched once, even when two of its pictures are wanted at the same time
    const has = this.files.get(name); if (has) return has;
    const b = fetch(this.base + name).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); });
    this.files.set(name, b); b.catch(() => {}).finally(() => setTimeout(() => this.files.delete(name), 4000)); return b;
  }
  fetchTex(p, k) {
    if (p[k] || this.loading > 2) return;
    const slot = p[k] = { tex: null, dead: false }; this.loading++;
    const at = p[k === 'small' ? 's' : 'f'] || [p.id + '.webp']; // several pictures can share a file: [name, first byte, length]
    this.file(at[0]).then(b => at.length > 1 ? b.slice(at[1], at[1] + at[2], 'image/webp') : b)
      .then(b => createImageBitmap(b, { premultiplyAlpha: 'premultiply' })).then(img => {
        if (slot.dead) { img.close?.(); return; }
        const gl = this.gl; let src = img; const big = Math.max(img.width, img.height);
        if (big > this.max) { src = document.createElement('canvas'); src.width = Math.round(img.width * this.max / big); src.height = Math.round(img.height * this.max / big); src.getContext('2d').drawImage(img, 0, 0, src.width, src.height); }
        slot.tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, slot.tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, src !== img);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 2);
        img.close?.(); slot.at = performance.now(); this.trim(k); this.onReady();
      }).catch(() => { slot.failed = performance.now(); }).finally(() => { this.loading--; if (!slot.failed) this.onReady(); });
  }
  trim(k) { // forget the pictures that have gone unseen the longest
    const kept = this.list.filter(p => p[k] && p[k].tex).sort((a, b) => b.used - a.used);
    for (const p of kept.slice(k === 'small' ? MAX_SMALL : MAX_SHARP)) { if (p.used === this.clock) continue; this.gl.deleteTexture(p[k].tex); p[k].dead = true; p[k] = null; }
  }
  // the finest picture that covers this direction, if there is one
  at(v) { let best = null; for (const p of this.list) if (v[0] * p.v[0] + v[1] * p.v[1] + v[2] * p.v[2] > Math.cos(p.wide * 0.6)) best = p; return best; }
  draw(f, uC, kDev, W, H, dpr) {
    const gl = this.gl, m = f.jToCam, k = f.k, half = Math.hypot(W, H) / dpr / 2, now = performance.now(); this.clock++; this.dim.clear(); let fading = false, on = false;
    for (const p of this.list) {
      const px = p.wide * k; if (px < SHOW[0] * 0.6) continue;
      const c = [0, 1, 2].map(r => m[r * 3] * p.v[0] + m[r * 3 + 1] * p.v[1] + m[r * 3 + 2] * p.v[2]); if (c[2] > -0.1) continue;
      const s = 2 * k / (1 - c[2]); if (Math.hypot(c[0], c[1]) * s > half + p.rad * k * 1.1) continue; // out of view
      p.used = this.clock;
      for (const q of ['small', 'sharp']) if (p[q] && p[q].failed && now - p[q].failed > 8000) p[q] = null; // try again later
      this.fetchTex(p, 'small');
      if (px * dpr > 700 && (p.small && (p.small.tex || p.small.failed))) this.fetchTex(p, 'sharp');
      const a = smooth(SHOW[0], SHOW[1], px); if (a <= 0) continue;
      const parts = []; for (const q of ['small', 'sharp']) if (p[q] && p[q].tex) { const g = Math.min(1, (now - p[q].at) / 350); if (g < 1) fading = true; parts.push([p[q].tex, g]); }
      if (!parts.length) continue;
      if (!on) { on = true; gl.useProgram(this.prog.p); gl.uniformMatrix3fv(this.prog.u.uC, false, uC); gl.uniform1f(this.prog.u.uK, kDev); gl.uniform2f(this.prog.u.uRes, W, H); gl.uniform1i(this.prog.u.uTex, 0); gl.activeTexture(gl.TEXTURE0); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); }
      if (!p.vao) this.mesh(p);
      gl.bindVertexArray(p.vao);
      const top = parts[parts.length - 1][1] >= 1 ? parts.slice(-1) : parts;
      for (const [tex, g] of top) { gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1f(this.prog.u.uAlpha, a * g); gl.uniform1f(this.prog.u.uEdge, p.e || 0); gl.drawElements(gl.TRIANGLES, p.n, gl.UNSIGNED_SHORT, 0); }
      for (const id of p.hides || []) this.dim.set(id, Math.max(this.dim.get(id) || 0, a * parts[0][1]));
    }
    if (on) { gl.bindVertexArray(null); gl.blendFunc(gl.ONE, gl.ONE); }
    if (fading) this.onReady();
  }
}
