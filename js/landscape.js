// Photographed 360° landscapes for the ground, shown as they would look at night under the current Moon.
// Each picture covers the full circle (left edge = north, then east) from a little above the horizon down to your feet,
// with the sky cut away. Rows are closer together near the horizon, where detail matters most.
import { setSkyline } from './horizon.js';

export const LANDSCAPES = [
  { id: 'black', name: 'Black' },
  { id: 'desert', name: 'Desert', photo: 'Dario Barresi' },
  { id: 'meadow', name: 'Meadow', photo: 'Grzegorz Wronkowski' },
];

export const LAND_FS = INV => `#version 300 es
precision highp float;
${INV}
uniform sampler2D uTex; uniform float uTop; uniform float uCurve; uniform float uTurn; uniform vec4 uLight; uniform float uAlpha; uniform float uRadPx;
out vec4 o;
const float PI = 3.14159265;
void main(){
  vec3 e = uCamToEnu * camDir();
  float alt = asin(clamp(e.z, -1.0, 1.0));
  if (alt > uTop) discard;
  float u = atan(e.x, e.y) / (2.0 * PI) + uTurn, a = (uTop - alt) / (uTop + PI * 0.5), v = pow(a, uCurve);
  // steer the mip level by hand so the join at north stays invisible
  float w = fract(u), w2 = fract(u + 0.5);
  vec2 dx = vec2(abs(dFdx(w)) < abs(dFdx(w2)) ? dFdx(w) : dFdx(w2), dFdx(v)), dy = vec2(abs(dFdy(w)) < abs(dFdy(w2)) ? dFdy(w) : dFdy(w2), dFdy(v));
  vec4 t = textureGrad(uTex, vec2(w, v), dx, dy);
  if (t.a < 0.004) discard;
  vec3 c = pow(t.rgb / t.a, vec3(2.2));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(c, vec3(l) * vec3(0.72, 0.88, 1.25), uLight.w) * uLight.rgb;   // eyes and cameras lose colour in the dark
  o = vec4(pow(c, vec3(1.0 / 2.2)) * t.a, t.a) * uAlpha;
}`;

export class Landscape {
  constructor(gl, prog, onReady) { this.gl = gl; this.prog = prog; this.onReady = onReady; this.id = ''; this.want = ''; this.tex = null; }
  ready(id) { return this.id === id && !!this.tex; }
  // choose a picture; '' (or the plain black ground) lets the memory go
  async use(id, base) {
    if (this.want === id) return;
    this.want = id;
    if (!id) { this.drop(); return; }
    try {
      const [meta, img] = await Promise.all([
        fetch(base + id + '.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }),
        fetch(base + id + '.webp').then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); }).then(b => createImageBitmap(b, { premultiplyAlpha: 'premultiply' })),
      ]);
      if (this.want !== id) { img.close?.(); return; }
      this.drop(); const gl = this.gl, max = gl.getParameter(gl.MAX_TEXTURE_SIZE); let src = img;
      if (img.width > max) { src = document.createElement('canvas'); src.width = max; src.height = Math.round(img.height * max / img.width); src.getContext('2d').drawImage(img, 0, 0, src.width, src.height); }
      this.tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, src !== img);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      const an = gl.getExtension('EXT_texture_filter_anisotropic'); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      img.close?.();
      this.meta = meta; this.id = id; setSkyline(meta.skyline.map(d => d * Math.PI / 180));
      this.onReady();
    } catch (e) { if (this.want === id) { this.want = ''; throw e; } }
  }
  drop() { if (this.tex) this.gl.deleteTexture(this.tex); this.tex = null; this.id = ''; setSkyline(null); }
  bind(light) {
    const gl = this.gl, u = this.prog.u, m = this.meta;
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.tex); gl.uniform1i(u.uTex, 4); gl.activeTexture(gl.TEXTURE0);
    gl.uniform1f(u.uTop, m.top * Math.PI / 180); gl.uniform1f(u.uCurve, m.curve); gl.uniform1f(u.uTurn, 0);
    gl.uniform4f(u.uLight, ...light.map((x, i) => i < 3 ? x * (m.gain || 1) : x));
  }
}
