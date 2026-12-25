// Panoramas for the ground, shown as they would look at night under the current Moon.
// Each picture covers the full circle (left edge = north, then east) from a little above the horizon down to your feet,
// with the sky cut away. Rows are closer together near the horizon, where detail matters most.
// Some have a second picture: where there is water (it mirrors the sky), or the lights of a town.
import { setSkyline } from './horizon.js';
import { SKY_GLSL, SKY_UNIFORMS } from './render.js';

const RENDERED = 'Scene made for this app in Blender.';
export const LANDSCAPES = [
  { id: 'black', name: 'Black' },
  { id: 'desert', name: 'Desert', photo: 'Dario Barresi' },
  { id: 'meadow', name: 'Meadow', photo: 'Grzegorz Wronkowski' },
  { id: 'lake', name: 'Mountain lake', credit: RENDERED },
  { id: 'forest', name: 'Snowy forest', credit: RENDERED },
  { id: 'beach', name: 'Beach', credit: RENDERED },
  { id: 'city', name: 'City rooftop', credit: RENDERED },
  { id: 'moon', name: 'The Moon', world: 'moon', credit: 'Apollo 17 landing site, photographed by Harrison Schmitt on 12 December 1972. Panorama: NASA/JSC, assembled by Warren Harold. The ground at your feet is filled in. Earth: NASA Earth Observatory.' },
  { id: 'mars', name: 'Mars', world: 'mars', credit: 'View from Husband Hill by the rover Spirit, August 2005: NASA/JPL-Caltech/Cornell. Cut out for the sky by Michael Smith (Stellarium), sharpened for this app.' },
  { id: 'mine', name: 'My backyard', own: true },
];

const MAP = `
uniform sampler2D uTex; uniform sampler2D uAux; uniform int uKind; uniform float uTop; uniform float uCurve; uniform float uTurn;
const float PI = 3.14159265;
vec2 landUv(vec3 e){ float alt = asin(clamp(e.z, -1.0, 1.0)), a = clamp((uTop - alt) / (uTop + PI * 0.5), 0.0, 1.0); return vec2(atan(e.x, e.y) / (2.0 * PI) + uTurn, pow(a, uCurve)); }
`;
export const LAND_FS = INV => `#version 300 es
precision highp float;
${INV}
${MAP}
${SKY_GLSL}
uniform vec4 uLight; uniform float uAlpha; uniform float uRadPx; uniform float uLamps; uniform float uRipple; uniform float uEye;
out vec4 o;
float hh(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hh(i), hh(i + vec2(1, 0)), f.x), mix(hh(i + vec2(0, 1)), hh(i + vec2(1, 1)), f.x), f.y); }
vec3 lit(vec3 rgb){
  vec3 c = pow(rgb, vec3(2.2)); float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return pow(mix(c, vec3(l) * vec3(0.72, 0.88, 1.25), uLight.w) * uLight.rgb, vec3(1.0 / 2.2));   // eyes and cameras lose colour in the dark
}
vec3 water(vec3 e){
  float deep = max(-e.z, 1e-4); vec2 p = e.xy / deep * uEye; float d = length(p), foot = d * uRadPx / deep * 0.6 + 1e-4;
  vec2 g = vec2(0.0); float s = 1.0, a = 1.0;
  for (int i = 0; i < 5; i++) {                          // small waves, each size fading out once it is finer than a pixel
    vec2 q = p * vec2(1.0, 1.5) * s * 0.55 + float(i) * 17.3; float k = a * exp(-foot * s * 1.3);
    g += k * (vec2(vn(q + vec2(0.35, 0.0)), vn(q + vec2(0.0, 0.35))) - vn(q)); s *= 2.1; a *= 0.72; if (i == 1) p = mat2(0.8, 0.6, -0.6, 0.8) * p;
  }
  float far = 1.0 - exp(-foot * 1.5); vec3 n = normalize(vec3(g * uRipple * 3.0, 1.0)), r = reflect(e, n); r.z = abs(r.z) + far * uRipple * 0.55; r = normalize(r);
  float F = 0.03 + 0.97 * pow(1.0 - clamp(dot(-e, n), 0.0, 1.0), 3.4);
  vec3 col = skyBase(r) + galaxyLight(galaxy(uCamToJ * (transpose(uCamToEnu) * r)));
  // the Moon: a clear image on a still lake, a glittering road on the sea
  float md = max(dot(r, uMoonE), 0.0), glint = (pow(md, 900.0) * 9.0 + pow(md, 60.0) * 0.5) * exp(-uRipple * 40.0);
  if (uMoonE.z > 0.0 && uRipple > 0.02) { float da = atan(e.x * uMoonE.y - e.y * uMoonE.x, dot(e.xy, uMoonE.xy)), dl = (asin(deep) - asin(uMoonE.z)) / 0.36; glint += exp(-da * da / 0.012) * exp(-dl * dl) * (0.35 + 5.0 * smoothstep(0.60, 0.88, vn(p * vec2(1.3, 2.2) / (1.0 + d * 0.02)))) * 0.8; }
  col += (uMoonC * 0.5 + vec3(dot(uMoonC, vec3(0.45)))) * 8.0 * glint;
  col += vec3(1.0, 0.8, 0.55) * pow(max(dot(r, uSunE), 0.0), 400.0) * smoothstep(-0.02, 0.03, uSunE.z) * 1.2 * step(0.001, uZen.b);
  float ar = asin(clamp(r.z, -1.0, 1.0));
  if (ar < uTop) { vec4 t = textureLod(uTex, landUv(r), uRipple * 14.0 + far * 1.5); col = mix(col, lit(t.rgb / max(t.a, 0.004)) * 0.92, t.a); }
  return col * F + vec3(0.010, 0.028, 0.036) * (0.25 + uLight.g * 1.6) * (1.0 - F);
}
void main(){
  vec3 e = uCamToEnu * camDir();
  float alt = asin(clamp(e.z, -1.0, 1.0));
  if (alt > uTop) discard;
  float u = atan(e.x, e.y) / (2.0 * PI) + uTurn, a = (uTop - alt) / (uTop + PI * 0.5), v = pow(a, uCurve);
  // steer the mip level by hand so the join at north stays invisible
  float w = fract(u), w2 = fract(u + 0.5);
  vec2 dx = vec2(abs(dFdx(w)) < abs(dFdx(w2)) ? dFdx(w) : dFdx(w2), dFdx(v)), dy = vec2(abs(dFdy(w)) < abs(dFdy(w2)) ? dFdy(w) : dFdy(w2), dFdy(v));
  vec4 t = textureGrad(uTex, vec2(w, v), dx, dy);
  vec3 x = uKind > 0 ? textureGrad(uAux, vec2(w, v), dx, dy).rgb : vec3(0.0);
  if (t.a < 0.004) discard;
  vec3 c = lit(t.rgb / t.a);
  if (uKind == 1 && x.r > 0.01) c = mix(c, water(e), x.r);
  if (uKind == 2) c = sqrt(c * c + x * x * uLamps);
  o = vec4(c * t.a, t.a) * uAlpha;
}`;
// Stars mirrored in the water: drawn upside down, only where there is water and no mountain in the way.
export const MIRROR_STAR_FS = INV => `#version 300 es
precision highp float;
in vec2 vD; in float vSig; in float vPeak; in float vHalo; in float vHs; in vec3 vCol;
${INV}
${MAP}
uniform float uAlpha; uniform float uRipple;
out vec4 o;
void main(){
  vec3 e = uCamToEnu * camDir(); if (e.z > -0.0005) discard;
  float wet = textureLod(uAux, landUv(e), 0.0).r; if (wet < 0.02) discard;
  vec3 r = vec3(e.xy, -e.z); float hid = asin(clamp(r.z, -1.0, 1.0)) < uTop ? textureLod(uTex, landUv(r), 1.0).a : 0.0;
  float F = 0.03 + 0.97 * pow(1.0 - r.z, 3.4), r2 = dot(vD * vec2(1.0, 0.8), vD * vec2(1.0, 0.8));
  float I = vPeak * exp(-r2 / (2.0 * vSig * vSig)) + vHalo * 0.22 * exp(-sqrt(r2) / vHs * 1.7);
  vec3 c = vCol * I * wet * (1.0 - hid) * F * uAlpha * exp(-uRipple * 14.0);
  o = vec4(c, max(c.r, max(c.g, c.b)));
}`;

export class Landscape {
  constructor(gl, prog, onReady) { this.gl = gl; this.prog = prog; this.onReady = onReady; this.id = ''; this.want = ''; this.tex = null; this.aux = null; }
  ready(id) { return this.id === id && !!this.tex; }
  // choose a picture; '' (or the plain black ground) lets the memory go. own() supplies a picture kept on this device.
  async use(id, base, own) {
    if (this.want === id) return;
    this.want = id;
    if (!id) { this.drop(); return; }
    const pic = b => createImageBitmap(b, { premultiplyAlpha: 'premultiply' });
    const get = (f, as) => fetch(base + f).then(r => { if (!r.ok) throw new Error(r.status); return r[as](); });
    try {
      let meta, img, aux = null;
      if (own) { const o = await own(); if (!o) throw new Error('none'); meta = o.meta; img = await pic(o.blob); }
      else {
        const m = get(id + '.json', 'json'), im = get(id + '.webp', 'blob').then(pic);
        meta = await m; if (meta.extra) aux = await get(id + '-' + meta.extra + '.webp', 'blob').then(b => createImageBitmap(b)); img = await im;
      }
      if (this.want !== id) { img.close?.(); aux?.close?.(); return; }
      this.drop(); this.tex = this.upload(img, true); if (aux) this.aux = this.upload(aux, false);
      this.meta = meta; this.id = id; setSkyline(meta.skyline.map(d => d * Math.PI / 180));
      this.onReady();
    } catch (e) { if (this.want === id) { this.want = ''; throw e; } }
  }
  upload(img, alpha) {
    const gl = this.gl, max = gl.getParameter(gl.MAX_TEXTURE_SIZE); let src = img;
    if (img.width > max) { src = document.createElement('canvas'); src.width = max; src.height = Math.round(img.height * max / img.width); src.getContext('2d').drawImage(img, 0, 0, src.width, src.height); }
    const tex = gl.createTexture(), f = alpha ? gl.RGBA : gl.RGB; gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, alpha && src !== img);
    gl.texImage2D(gl.TEXTURE_2D, 0, f, f, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const an = gl.getExtension('EXT_texture_filter_anisotropic'); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
    img.close?.(); return tex;
  }
  drop() { for (const k of ['tex', 'aux']) { if (this[k]) this.gl.deleteTexture(this[k]); this[k] = null; } this.id = ''; setSkyline(null); }
  get water() { return !!this.aux && this.meta.extra === 'water'; }
  map(u) {
    const gl = this.gl, m = this.meta;
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(u.uTex, 4);
    gl.activeTexture(gl.TEXTURE5); gl.bindTexture(gl.TEXTURE_2D, this.aux || this.tex); gl.uniform1i(u.uAux, 5); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1i(u.uKind, !this.aux ? 0 : this.water ? 1 : 2);
    gl.uniform1f(u.uTop, m.top * Math.PI / 180); gl.uniform1f(u.uCurve, m.curve); gl.uniform1f(u.uTurn, 0); gl.uniform1f(u.uRipple, m.ripple || 0);
  }
  bind(light, f, R) {
    const gl = this.gl, u = this.prog.u, m = this.meta;
    SKY_UNIFORMS(gl, u, f, R); this.map(u);
    gl.uniform1f(u.uEye, m.eye || 1.7); gl.uniform1f(u.uLamps, (light[4] ?? 1) * (m.lamps || 1));
    gl.uniform4f(u.uLight, ...light.slice(0, 4).map((x, i) => i < 3 ? x * (m.gain || 1) : x));
  }
}
