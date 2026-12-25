import { RIDGE_GLSL } from './horizon.js';
import { ArtLayer } from './art.js';
import { IssLayer } from './iss.js';
import { Landscape, LAND_FS, MIRROR_STAR_FS } from './landscape.js';
import { PhotoLayer } from './photos.js';

// WebGL2 renderer: sky background, Milky Way, stars, deep-sky objects, planets, Moon, Sun, ground.
// Projection is stereographic about the view centre: stars stay round and sharp at every zoom.

const BG_VS = `#version 300 es
in vec2 aP; void main(){ gl_Position = vec4(aP, 0.0, 1.0); }`;

// shared GLSL: inverse projection of a fragment to a camera-space direction
const INV = `
uniform vec2 uRes; uniform float uK; uniform mat3 uCamToJ; uniform mat3 uCamToEnu;
vec3 camDir(){
  vec2 q = (gl_FragCoord.xy - 0.5 * uRes) / uK * 0.5;
  float r2 = dot(q, q);
  return vec3(2.0 * q, -(1.0 - r2)) / (1.0 + r2);
}`;

const NOISE = `
float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec3 h32(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h12(i), h12(i + vec2(1, 0)), f.x), mix(h12(i + vec2(0, 1)), h12(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
`;

// The colour of the sky itself: airglow, twilight, moonlight, town glow and the Milky Way. Lakes and the sea use it too.
export const SKY_GLSL = `
uniform sampler2D uMW; uniform sampler2D uMWB; uniform float uBand; uniform float uMWI; uniform mat3 uGal;
uniform vec3 uZen; uniform vec3 uHor; uniform vec3 uGlow; uniform vec3 uSunE; uniform vec3 uMoonE; uniform vec3 uMoonC; uniform vec3 uCity; uniform float uAir;
const float PI_ = 3.14159265;
vec3 skyBase(vec3 e){
  float a0 = abs(e.z);
  vec3 col = mix(vec3(0.0035, 0.0055, 0.011), vec3(0.016, 0.022, 0.036), exp(-a0 * 7.0)) * uAir;
  col += mix(uZen, uHor, pow(1.0 - a0, 5.0));
  vec2 s = normalize(uSunE.xy + vec2(1e-5, 0.0)), v = normalize(e.xy + vec2(1e-5, 0.0));
  float near = max(0.5 + 0.5 * dot(s, v), 0.0), high = max(uSunE.z, 0.0);
  col += uGlow * (exp(-a0 * 5.5) * pow(near, 3.5) * (1.0 - high) + 0.35 * pow(max(dot(e, uSunE), 0.0), 24.0));
  float m = max(dot(e, uMoonE), 0.0);
  col += uMoonC * (0.55 + 0.45 * exp(-a0 * 4.0) + 0.9 * pow(m, 10.0) + 1.6 * pow(m, 160.0));
  float w = 0.80 + 0.20 * sin(atan(e.x, e.y) * 2.0 + 0.7) * sin(atan(e.x, e.y) + 2.1);
  col += uCity * (0.30 + 1.15 * exp(-a0 * 4.2) + 0.8 * exp(-a0 * 16.0)) * w;
  return col;
}
// NASA's map of 1.7 billion stars, laid out along the galaxy, with a finer strip for the band itself
vec3 galaxy(vec3 j){
  vec3 g = uGal * j;
  float u = atan(g.y, g.x) / (2.0 * PI_) + 0.5, b = asin(clamp(g.z, -1.0, 1.0));
  float w = fract(u), w2 = fract(u + 0.5);   // choose the mip level by hand, so the join opposite the centre stays invisible
  float dx = abs(dFdx(w)) < abs(dFdx(w2)) ? dFdx(w) : dFdx(w2), dy = abs(dFdy(w)) < abs(dFdy(w2)) ? dFdy(w) : dFdy(w2);
  float v = 0.5 - b / PI_, vx = dFdx(v), vy = dFdy(v);
  vec3 c = textureGrad(uMW, vec2(w, v), vec2(dx, vx), vec2(dy, vy)).rgb;
  float k = uBand * (1.0 - smoothstep(0.40, 0.50, abs(b)));
  if (k > 0.0) c = mix(c, textureGrad(uMWB, vec2(w, 0.5 - b * 3.0 / PI_), vec2(dx, vx * 3.0), vec2(dy, vy * 3.0)).rgb, k);
  return c;
}
vec3 galaxyLight(vec3 c){ c = max(c - 0.055, 0.0) / 0.945; float l = dot(c, vec3(0.3, 0.5, 0.2)); vec3 x = max(mix(vec3(l), c, 1.18), 0.0) * (0.13 + 1.15 * l) * uMWI; return x / (1.0 + 0.38 * x); }
`;
export const SKY_UNIFORMS = (gl, u, f, R) => {
  const L = f.light;
  gl.uniform3fv(u.uZen, L.zen); gl.uniform3fv(u.uHor, L.hor); gl.uniform3fv(u.uGlow, L.glow); gl.uniform3fv(u.uSunE, L.sunE);
  gl.uniform3fv(u.uMoonE, L.moonE); gl.uniform3fv(u.uMoonC, L.moonC); gl.uniform3fv(u.uCity, L.city); gl.uniform1f(u.uAir, L.air);
  gl.uniformMatrix3fv(u.uGal, false, cm(f.gal)); gl.uniform1f(u.uMWI, f.mw * L.mw);
  const g = R.bandT ? Math.min(1, (performance.now() - R.bandT) / 600) : 0; if (g > 0 && g < 1) R.fading = true; gl.uniform1f(u.uBand, g);
  gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, R.texMWB); gl.uniform1i(u.uMWB, 2);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.texMW); gl.uniform1i(u.uMW, 0);
};

const BG_FS = `#version 300 es
precision highp float;
${INV}
${NOISE}
${SKY_GLSL}
uniform float uRadPx; uniform float uMlim;
uniform float uFaint; uniform float uExt; uniform float uBright;
out vec4 o;
const float PI = 3.14159265;
// one layer of resolution-independent faint background stars on cube-face cells
vec3 starLayer(vec2 uv, float face, float N, float lvl, float density, float cellRad){
  vec2 g = (uv * 0.5 + 0.5) * N; vec2 cell = floor(g); vec2 f = fract(g);
  vec3 h = h32(cell + vec2(face * 7919.0 + lvl * 131.0, lvl * 977.0));
  if (h.z > density) return vec3(0.0);
  float cellPx = cellRad / uRadPx;
  vec2 sp = 0.3 + 0.4 * h.xy;
  vec2 d = (f - sp) * cellPx;
  float mag = 9.2 + lvl * 1.15 + h.z / max(density, 1e-3) * 1.15;
  float L = pow(10.0, -0.4 * (mag - uMlim));
  if (L < 0.03) return vec3(0.0);
  float fade = smoothstep(3.0, 7.0, cellPx);
  float s = 0.55;
  float I = min(L, 1.0) * exp(-dot(d, d) / (2.0 * s * s)) * fade;
  float t = fract(h.x * 13.7 + h.y * 7.1);
  vec3 c = mix(vec3(1.0, 0.86, 0.72), vec3(0.78, 0.86, 1.0), t);
  return c * I;
}
void main(){
  vec3 d = camDir();
  vec3 j = uCamToJ * d;
  vec3 e = uCamToEnu * d;
  float alt = e.z;
  float a0 = abs(alt), X = 1.0 / (a0 + 0.025 * exp(-11.0 * a0));
  float ext = exp(-uExt * 0.25 * (min(X, 40.0) - 1.0));
  vec3 mw = galaxy(j);
  float mwl = clamp((dot(mw, vec3(0.333)) - 0.05) * 0.9, 0.0, 1.0);
  vec3 col = skyBase(e) + galaxyLight(mw) * ext;
  // faint unresolved stars, density follows the Milky Way
  if (uFaint > 0.0) {
    vec3 a = abs(j); vec2 uv; float face;
    if (a.x >= a.y && a.x >= a.z) { uv = j.yz / a.x; face = j.x > 0.0 ? 0.0 : 1.0; }
    else if (a.y >= a.z) { uv = j.xz / a.y; face = j.y > 0.0 ? 2.0 : 3.0; }
    else { uv = j.xy / a.z; face = j.z > 0.0 ? 4.0 : 5.0; }
    float shrink = 1.0 / (1.0 + 0.5 * dot(uv, uv));
    float dens = clamp(0.18 + 1.4 * mwl, 0.0, 0.95);
    vec3 s = vec3(0.0);
    for (int k = 0; k < 7; k++) {
      float N = 96.0 * exp2(float(k));
      float cellRad = 2.0 / N * shrink;
      if (cellRad / uRadPx < 3.0) break;
      s += starLayer(uv, face, N, float(k), dens, cellRad);
    }
    col += s * uFaint * uBright * ext;
  }
  o = vec4(col + (h12(gl_FragCoord.xy) - 0.5) / 255.0, 1.0); // a trace of grain, so smooth glows show no steps
}`;

const GROUND_FS = `#version 300 es
precision highp float;
${INV}
${NOISE}
uniform float uRadPx; uniform vec3 uSky; uniform float uAlpha;
out vec4 o;
${RIDGE_GLSL}
void main(){
  vec3 d = camDir();
  vec3 e = uCamToEnu * d;
  float alt = asin(clamp(e.z, -1.0, 1.0));
  float az = atan(e.x, e.y);
  float h = ridge(az);
  float edge = uRadPx * 1.2;
  float cover = 1.0 - smoothstep(h - edge, h + edge, alt);
  if (cover <= 0.0) discard;
  float depth = clamp(-alt * 3.0, 0.0, 1.0);
  vec3 c = mix(vec3(0.020, 0.023, 0.026) + uSky, vec3(0.006, 0.007, 0.008), depth);
  c *= 0.85 + 0.3 * fbm(vec2(az * 40.0, alt * 40.0));
  o = vec4(c * cover, cover) * uAlpha;
}`;

const STAR_VS = `#version 300 es
precision highp float;
in vec2 aCorner; in vec3 aPos; in float aMag; in vec3 aCol; in float aFade;
uniform mat3 uC; uniform mat3 uE; uniform float uK; uniform vec2 uRes; uniform float uMlim;
uniform float uDpr; uniform float uBright; uniform float uExt; uniform float uSize;
out vec2 vD; out float vSig; out float vPeak; out float vHalo; out float vHs; out vec3 vCol;
void main(){
  vec3 c = uC * aPos;
  float mag = aMag;
  float sa = (uE * aPos).z;
  if (uExt > 0.0) {
    float a0 = abs(sa);
    float X = min(1.0 / (a0 + 0.025 * exp(-11.0 * a0)), 40.0);
    mag += uExt * 0.25 * (X - 1.0) * 1.086;
  }
  float L = pow(10.0, -0.4 * (mag - uMlim)) * uBright * aFade;
  if (c.z > 0.6 || L < 0.18) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 p = 2.0 * c.xy / (1.0 - c.z) * uK;
  float s = log(max(L, 1.0)) / 2.302585;
  float sig = (0.5 + 0.34 * s) * uSize;
  sig = min(sig, 3.2);
  float halo = clamp((s - 1.0) * 0.22, 0.0, 0.6);
  float hs = 2.5 * sig + 4.5 * s;
  float rad = max(3.2 * sig, halo > 0.0 ? 5.0 * hs : 0.0) + 1.0;
  vD = aCorner * rad; vSig = sig; vPeak = min(L, 1.0) * (1.0 + 0.25 * s); vHalo = halo; vHs = hs;
  // slight reddening near the horizon
  float red = clamp(1.0 - sa * 8.0, 0.0, 1.0) * step(0.0, uExt);
  vCol = aCol * mix(vec3(1.0), vec3(1.0, 0.82, 0.62), red * 0.6);
  gl_Position = vec4((p + aCorner * rad * uDpr) / (0.5 * uRes), 0.0, 1.0);
}`;
const STAR_FS = `#version 300 es
precision highp float;
in vec2 vD; in float vSig; in float vPeak; in float vHalo; in float vHs; in vec3 vCol;
out vec4 o;
void main(){
  float r2 = dot(vD, vD);
  float I = vPeak * exp(-r2 / (2.0 * vSig * vSig));
  I += vHalo * 0.22 * exp(-sqrt(r2) / vHs * 1.7);
  vec3 c = vCol * I;
  o = vec4(c, max(c.r, max(c.g, c.b)));
}`;

const DSO_VS = `#version 300 es
precision highp float;
in vec2 aCorner; in vec3 aPos; in vec4 aShape; in vec2 aMisc;
uniform mat3 uC; uniform float uK; uniform vec2 uRes; uniform float uRadPx; uniform float uI;
out vec2 vUv; out float vType; out float vI; out float vAx; out float vSeed; out float vPx;
void main(){
  // aShape: major, minor (radians, radius), pa (rad), type; aMisc: surface intensity, seed
  vec3 n0 = vec3(0.0, 0.0, 1.0);
  vec3 ea = normalize(cross(n0, aPos) + vec3(1e-9, 0.0, 0.0));
  vec3 no = cross(aPos, ea);
  vec3 ma = cos(aShape.z) * no + sin(aShape.z) * ea;
  vec3 mi = -sin(aShape.z) * no + cos(aShape.z) * ea;
  float m = 1.35;
  vec3 w = normalize(aPos + (aCorner.x * aShape.x * ma + aCorner.y * aShape.y * mi) * m);
  vec3 c = uC * w;
  vec3 cc = uC * aPos;
  float px = aShape.x / uRadPx;
  if (cc.z > 0.5 || px < 1.5 || aMisc.x < 0.01) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  vec2 p = 2.0 * c.xy / (1.0 - c.z) * uK;
  vUv = aCorner * m; vType = aShape.w; vI = aMisc.x * uI * smoothstep(1.5, 6.0, px); vAx = aShape.y / aShape.x;
  vSeed = aMisc.y; vPx = px;
  gl_Position = vec4(p / (0.5 * uRes), 0.0, 1.0);
}`;
const DSO_FS = `#version 300 es
precision highp float;
${NOISE}
in vec2 vUv; in float vType; in float vI; in float vAx; in float vSeed; in float vPx;
out vec4 o;
void main(){
  vec2 u = vUv; float r = length(u);
  if (r > 1.35) discard;
  vec3 c = vec3(0.0);
  int t = int(vType + 0.5);
  vec2 sd = vec2(vSeed * 37.0, vSeed * 91.0);
  if (t == 1 || t == 2) {                      // spiral / lenticular galaxy
    float disk = exp(-r * 4.2);
    float bulge = exp(-r * r * 55.0) * 1.6 + exp(-r * 9.0) * 0.5;
    float th = atan(u.y, u.x);
    float arms = 0.5 + 0.5 * cos(2.0 * th - 7.0 * log(r + 0.04) + vSeed * 6.28);
    float face = smoothstep(0.35, 0.8, vAx);
    disk *= mix(1.0, 0.45 + 0.9 * arms, face * (t == 1 ? 0.8 : 0.0));
    disk *= 0.8 + 0.4 * fbm(u * 6.0 + sd);
    float lane = 1.0 - (1.0 - smoothstep(0.0, 0.08, abs(u.y + 0.06 * (1.0 - vAx)))) * (1.0 - smoothstep(0.35, 0.6, vAx)) * smoothstep(0.95, 0.2, abs(u.x)) * 0.75;
    c = (vec3(0.80, 0.86, 1.0) * disk * lane + vec3(1.0, 0.86, 0.66) * bulge);
  } else if (t == 3) {                         // elliptical
    c = vec3(1.0, 0.88, 0.72) * (exp(-pow(r, 0.55) * 6.5) * 2.2);
  } else if (t == 4) {                         // irregular
    float n = fbm(u * 3.5 + sd);
    c = vec3(0.82, 0.88, 1.0) * exp(-r * 3.0) * (0.3 + 1.4 * n * n);
  } else if (t == 5 || t == 6) {               // emission nebula / star-forming region
    float n1 = fbm(u * 2.2 + sd), n2 = fbm(u * 5.5 + sd * 1.7 + n1);
    float wisps = pow(n1, 2.4) * 1.5 + pow(n2, 3.0) * 0.9;
    float shape = smoothstep(1.2, 0.0, r);
    vec3 ha = vec3(0.95, 0.42, 0.50), oiii = vec3(0.55, 0.85, 0.82);
    c = mix(ha, oiii, (t == 6 ? 0.3 : 0.1) * smoothstep(0.7, 0.0, r)) * shape * wisps * 1.1;
    if (t == 6) c += vec3(0.85, 0.95, 0.9) * exp(-r * r * 45.0) * 0.45 * (0.6 + 0.8 * n2);
  } else if (t == 7) {                         // reflection nebula
    float n = fbm(u * 3.0 + sd);
    c = vec3(0.45, 0.62, 1.0) * smoothstep(1.1, 0.0, r) * n * n * 2.0;
  } else if (t == 8) {                         // planetary nebula
    float ring = exp(-pow((r - 0.55) / 0.28, 2.0));
    c = mix(vec3(0.45, 1.0, 0.85), vec3(1.0, 0.45, 0.55), smoothstep(0.5, 1.0, r)) * (ring * 1.5 + exp(-r * r * 20.0) * 0.3);
  } else if (t == 9) {                         // supernova remnant
    float n = fbm(u * 5.0 + sd);
    float fil = exp(-pow((r - 0.8 + 0.25 * (n - 0.5)) / 0.07, 2.0));
    c = mix(vec3(1.0, 0.4, 0.45), vec3(0.4, 0.9, 1.0), n) * fil * 1.4;
  } else if (t == 10) {                        // globular cluster
    float core = exp(-r * r * 9.0) * 1.4 + exp(-r * 4.0) * 0.4;
    vec2 g = u * min(vPx * 0.9, 60.0);
    float sp = step(0.86, h12(floor(g))) * h12(floor(g) + 3.1);
    c = vec3(1.0, 0.93, 0.8) * (core * 0.6 + sp * core * smoothstep(8.0, 30.0, vPx) * 3.0);
  }
  c *= vI * smoothstep(1.35, 0.9, r);
  o = vec4(c, max(c.r, max(c.g, c.b)));
}`;

const BODY_VS = `#version 300 es
precision highp float;
in vec2 aP;
uniform vec2 uCenter; uniform float uR; uniform float uExtent; uniform vec2 uRes;
out vec2 vL;
void main(){ vL = aP * uExtent; gl_Position = vec4((uCenter + aP * uExtent * uR) / (0.5 * uRes), 0.0, 1.0); }`;
const BODY_FS = `#version 300 es
precision highp float;
${NOISE}
in vec2 vL;
uniform int uKind; uniform vec3 uSun; uniform vec3 uPole; uniform vec3 uCol; uniform float uFlat;
uniform float uGain; uniform sampler2D uTex; uniform float uRpx; uniform float uEarth; uniform float uLon0;
out vec4 o;
const float PI = 3.14159265;
vec3 ringCol(float rho){
  if (rho < 1.24 || rho > 2.27) return vec3(-1.0);
  if (rho < 1.53) return vec3(0.35, 0.32, 0.28) * 0.5;
  if (rho < 1.95) return vec3(0.95, 0.86, 0.68) * (0.8 + 0.2 * sin(rho * 90.0));
  if (rho < 2.03) return vec3(0.05);
  if (rho > 2.20 && rho < 2.22) return vec3(0.1);
  return vec3(0.78, 0.72, 0.6) * 0.8;
}
void main(){
  vec2 p = vL;
  // oblateness: squash along the projected pole
  vec2 pp = normalize(uPole.xy + vec2(1e-6, 0.0));
  float along = dot(p, pp); vec2 perp = p - along * pp;
  float squash = 1.0 - uFlat * (1.0 - uPole.z * uPole.z);
  vec2 q = perp + pp * along / squash;
  float r2 = dot(q, q);
  float aa = 1.5 / max(uRpx, 1.0);
  float inside = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, sqrt(r2));
  vec3 n = vec3(q, sqrt(max(1.0 - r2, 0.0)));
  float lam = max(dot(n, uSun), 0.0);
  float term = smoothstep(-0.02, 0.06, dot(n, uSun));
  vec3 c = vec3(0.0);
  float alpha = 0.0;
  if (uKind == 0) {                   // Sun
    float mu = n.z;
    c = vec3(1.0, 0.96, 0.88) * (0.4 + 0.6 * pow(mu, 0.5)) * 3.0;
    alpha = inside;
    float r = sqrt(dot(p, p));
    c = c * inside + vec3(1.0, 0.9, 0.75) * exp(-(r - 1.0) * 2.2) * 0.35 * (1.0 - inside);
    alpha = max(inside, clamp(exp(-(r - 1.0) * 2.2) * 0.35, 0.0, 1.0));
  } else {
    vec3 P = normalize(uPole);
    vec3 e0 = normalize(vec3(0.0, 0.0, 1.0) - P.z * P + vec3(0.0, 1e-5, 0.0));
    vec3 e90 = cross(P, e0);
    float lat = asin(clamp(dot(n, P), -1.0, 1.0));
    float lon = atan(dot(n, e90), dot(n, e0));
    vec3 albedo = uCol;
    if (uKind == 1) {                 // Moon
      albedo = texture(uTex, vec2(0.5 + lon / (2.0 * PI), 0.5 - lat / PI)).rgb;
      albedo = pow(albedo, vec3(1.25)) * 1.25;
      // past the map's resolution, add fine surface texture so the limb and craters stay crisp
      float det = smoothstep(500.0, 2500.0, uRpx);
      if (det > 0.0) {
        vec2 g = vec2(lon * cos(lat), lat) * 1400.0;
        float n = vnoise(g) * 0.5 + vnoise(g * 2.9 + 7.0) * 0.3 + vnoise(g * 8.3 + 3.0) * 0.2;
        albedo *= mix(1.0, 0.86 + 0.28 * n, det);
      }
    } else if (uKind == 2) {          // Jupiter
      float b = sin(lat * 15.0 + 0.6 * fbm(vec2(lon * 3.0, lat * 25.0))) * 0.5 + 0.5;
      albedo = mix(vec3(0.72, 0.56, 0.42), vec3(0.95, 0.90, 0.82), b);
      albedo = mix(albedo, vec3(0.88, 0.8, 0.7), smoothstep(0.9, 1.2, abs(lat)));
      float grs = exp(-pow((lat + 0.39) / 0.05, 2.0) - pow(lon / 0.16, 2.0));
      albedo = mix(albedo, vec3(0.78, 0.42, 0.30), grs * 0.6);
    } else if (uKind == 3) {          // Saturn
      float b = sin(lat * 11.0) * 0.5 + 0.5;
      albedo = mix(vec3(0.82, 0.70, 0.50), vec3(0.95, 0.88, 0.70), b);
    } else if (uKind == 4) {          // Mars
      float m = fbm(vec2(lon * 2.0, lat * 2.0) + 3.0);
      albedo = mix(vec3(0.55, 0.28, 0.16), vec3(0.85, 0.48, 0.30), smoothstep(0.35, 0.65, m));
      albedo = mix(albedo, vec3(0.95), smoothstep(1.15, 1.3, abs(lat)));
    }
    vec3 night = vec3(0.0);
    if (uKind == 6) {                 // Earth: day side above, city lights below in the same picture
      float u = 0.5 + (lon + uLon0) / (2.0 * PI), v = 0.5 - lat / PI, w = fract(u), w2 = fract(u + 0.5);
      vec2 gx = vec2(abs(dFdx(w)) < abs(dFdx(w2)) ? dFdx(w) : dFdx(w2), dFdx(v) * 0.5), gy = vec2(abs(dFdy(w)) < abs(dFdy(w2)) ? dFdy(w) : dFdy(w2), dFdy(v) * 0.5);
      albedo = textureGrad(uTex, vec2(w, clamp(v, 0.004, 0.996) * 0.5), gx, gy).rgb * 1.15;
      float haze = pow(1.0 - n.z, 3.0); albedo = mix(albedo, vec3(0.45, 0.66, 1.0), 0.12 + 0.6 * haze);
      night = textureGrad(uTex, vec2(w, 0.5 + clamp(v, 0.004, 0.996) * 0.5), gx, gy).rgb * vec3(1.0, 0.82, 0.55) * (1.0 - smoothstep(-0.12, 0.05, dot(n, uSun))) * 0.8;
    }
    float limb = uKind == 6 ? 0.8 + 0.2 * n.z : 0.55 + 0.45 * n.z;
    float lit = lam * term;
    if (uKind == 1) lit = max(lit, 0.0) * 1.1 + uEarth * (1.0 - term) * 0.02;
    c = (albedo * lit * limb + night) * inside;
    alpha = inside;
    if (uKind == 6) { float r = sqrt(dot(p, p)); vec3 nn = vec3(p / max(r, 1e-3), 0.0); float air = exp(-(r - 1.0) * 38.0) * step(1.0, r) * smoothstep(-0.15, 0.4, dot(nn, uSun)) * 0.55; c += vec3(0.35, 0.6, 1.0) * air * (1.0 - inside); }
    if (uKind == 3) {                 // rings
      vec3 rp = vec3(q, 0.0);
      if (abs(P.z) > 1e-4) {
        float t = -(q.x * P.x + q.y * P.y) / P.z;
        vec3 X = vec3(p, t);
        float rho = length(X);
        vec3 rc = ringCol(rho);
        if (rc.x >= 0.0) {
          bool front = t > n.z || inside < 0.5;
          float rl = 0.35 + 0.65 * abs(dot(uSun, P));
          // shadow of the globe on the rings
          vec3 sv = uSun; vec3 w = X - dot(X, sv) * sv;
          float shadow = (dot(X, sv) < 0.0 && length(w) < 1.0) ? 0.15 : 1.0;
          vec3 ringc = rc * rl * shadow;
          float ra = clamp(abs(P.z) * 6.0, 0.25, 0.95);
          if (front) { c = mix(c, ringc, ra); alpha = max(alpha, ra); }
        }
      }
    }
  }
  o = vec4(c * uGain * alpha, alpha);
}`;

function compile(gl, vs, fs) {
  const mk = (type, src) => {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src.split('\n').map((l, i) => (i + 1) + ' ' + l).join('\n'));
    return s;
  };
  const p = gl.createProgram();
  gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
  const at = {}, na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
  for (let i = 0; i < na; i++) { const a = gl.getActiveAttrib(p, i); at[a.name] = gl.getAttribLocation(p, a.name); }
  return { p, u, a: at };
}

// column-major for GLSL from our row-major 3x3
const cm = M => new Float32Array([M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]]);

export const DSO_TYPE = { s: 1, s0: 2, sd: 1, e: 3, i: 4, bn: 5, en: 5, sfr: 6, rn: 7, pn: 8, snr: 9, gc: 10 };

export function bvToRgb(bv) {
  if (!isFinite(bv)) bv = 0.6;
  bv = Math.max(-0.4, Math.min(2.0, bv));
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const t = T / 100;
  let r, g, b;
  if (t <= 66) { r = 255; g = 99.47 * Math.log(t) - 161.12; b = t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04; }
  else { r = 329.7 * Math.pow(t - 60, -0.1332); g = 288.12 * Math.pow(t - 60, -0.0755); b = 255; }
  const c = [r, g, b].map(x => Math.max(0, Math.min(255, x)) / 255);
  const m = Math.max(...c), l = (c[0] + c[1] + c[2]) / 3;
  return c.map(x => (l + (x / m * l * 1.15 - l) * 0.75) / l * 0.95).map(x => Math.max(0.35, Math.min(1.2, x)));
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL2 is not available on this device.');
    this.gl = gl;
    this.bg = compile(gl, BG_VS, BG_FS);
    this.ground = compile(gl, BG_VS, GROUND_FS);
    this.star = compile(gl, STAR_VS, STAR_FS);
    this.dso = compile(gl, DSO_VS, DSO_FS);
    this.body = compile(gl, BODY_VS, BODY_FS);
    this.tri = this.buf(new Float32Array([-1, -1, 3, -1, -1, 3]));
    this.quad = this.buf(new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));
    this.nStars = 0; this.nDso = 0;
    this.texMW = this.tex1(); this.texMWB = this.tex1(); this.bandT = 0; this.fading = false;
    this.texEarth = null;
    this.texMoon = this.tex1();
    this.starVao = null;
    this.planetVao = this.makeStarVao(16);
    this.art = null; this.iss = null; this.land = null;
  }
  artLayer(onChange) {
    if (!this.art) this.art = new ArtLayer(this.gl, onChange);
    return this.art;
  }
  photoLayer(onReady) { return this.photos || (this.photos = new PhotoLayer(this.gl, compile, onReady)); }
  issLayer(onReady) { return this.iss || (this.iss = new IssLayer(this.gl, compile, onReady)); }
  landscape(onReady) { return this.land || (this.land = new Landscape(this.gl, compile(this.gl, BG_VS, LAND_FS(INV)), onReady)); }
  buf(data, usage) {
    const gl = this.gl, b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW);
    return b;
  }
  tex1() {
    const gl = this.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    return t;
  }
  setImage(which, img, repeat) {
    const gl = this.gl; if (which === 'earth' && !this.texEarth) this.texEarth = this.tex1();
    const t = { mw: this.texMW, band: this.texMWB, moon: this.texMoon, earth: this.texEarth }[which], max = gl.getParameter(gl.MAX_TEXTURE_SIZE); let src = img;
    if (img.width > max) { src = document.createElement('canvas'); src.width = max; src.height = Math.round(img.height * max / img.width); src.getContext('2d').drawImage(img, 0, 0, src.width, src.height); }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (which === 'band') this.bandT = performance.now();
  }
  makeStarVao(cap) {
    const gl = this.gl, s = this.star, vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(s.a.aCorner); gl.vertexAttribPointer(s.a.aCorner, 2, gl.FLOAT, false, 0, 0);
    const pos = this.buf(new Float32Array(cap * 3), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(s.a.aPos); gl.vertexAttribPointer(s.a.aPos, 3, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(s.a.aPos, 1);
    const mag = this.buf(new Float32Array(cap), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(s.a.aMag); gl.vertexAttribPointer(s.a.aMag, 1, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(s.a.aMag, 1);
    const col = this.buf(new Float32Array(cap * 3), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(s.a.aCol); gl.vertexAttribPointer(s.a.aCol, 3, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(s.a.aCol, 1);
    const fade = this.buf(new Float32Array(cap).fill(1), gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(s.a.aFade); gl.vertexAttribPointer(s.a.aFade, 1, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(s.a.aFade, 1);
    gl.bindVertexArray(null);
    return { vao, pos, mag, col, fade, cap };
  }
  // stars must be sorted by magnitude (brightest first)
  setStars(pos, mag, col) {
    const gl = this.gl;
    const v = this.makeStarVao(1);
    gl.bindBuffer(gl.ARRAY_BUFFER, v.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, v.mag); gl.bufferData(gl.ARRAY_BUFFER, mag, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, v.col); gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, v.fade); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mag.length).fill(1), gl.STATIC_DRAW);
    this.starVao = v; this.nStars = mag.length; this.starMags = mag;
  }
  setDso(list) {
    const gl = this.gl, d = this.dso, n = list.length;
    const pos = new Float32Array(n * 3), shape = new Float32Array(n * 4), misc = new Float32Array(n * 2);
    list.forEach((o, i) => {
      pos.set(o.v, i * 3);
      shape.set([o.ar, o.br, o.par, o.code], i * 4);
      misc.set([o.si, (i * 0.618) % 1], i * 2);
    });
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(d.a.aCorner); gl.vertexAttribPointer(d.a.aCorner, 2, gl.FLOAT, false, 0, 0);
    const attr = (name, data, size) => {
      this.buf(data); gl.enableVertexAttribArray(d.a[name]);
      gl.vertexAttribPointer(d.a[name], size, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(d.a[name], 1);
    };
    attr('aPos', pos, 3); attr('aShape', shape, 4); attr('aMisc', misc, 2);
    this.dsoMisc = { buf: gl.getParameter(gl.ARRAY_BUFFER_BINDING), full: misc.slice(), now: misc, ids: new Map(list.map((o, i) => [o.id, i])) };
    gl.bindVertexArray(null);
    this.dsoVao = vao; this.nDso = n;
  }
  // the drawn glow of an object gives way to its photograph
  dimDso(dim) {
    const m = this.dsoMisc; let changed = false;
    for (const [id, i] of m.ids) { const x = m.full[i * 2] * (1 - (dim.get(id) || 0)); if (Math.abs(x - m.now[i * 2]) > 1e-4) { m.now[i * 2] = x; changed = true; } }
    if (changed) { this.gl.bindBuffer(this.gl.ARRAY_BUFFER, m.buf); this.gl.bufferSubData(this.gl.ARRAY_BUFFER, 0, m.now); }
  }
  resize(w, h, dpr) {
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    this.W = W; this.H = H; this.dpr = dpr;
  }
  starCount(mlim) { // number of stars brighter than mlim (sorted array)
    const m = this.starMags; if (!m) return 0;
    let lo = 0, hi = m.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (m[mid] < mlim) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // f: frame description from the app
  draw(f) {
    const gl = this.gl, W = this.W, H = this.H, dpr = this.dpr;
    gl.viewport(0, 0, W, H);
    gl.disable(gl.DEPTH_TEST);
    const kDev = f.k * dpr; this.fading = false;
    const radPx = f.radPerPx / dpr; // radians per device pixel at centre
    const uCJ = cm(f.camToJ), uCE = cm(f.camToEnu), uC = cm(f.jToCam), uE = cm(f.jToEnu);
    if (f.camera) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    else {
      const b = this.bg; gl.useProgram(b.p); gl.disable(gl.BLEND);
      gl.uniform2f(b.u.uRes, W, H); gl.uniform1f(b.u.uK, kDev);
      gl.uniformMatrix3fv(b.u.uCamToJ, false, uCJ); gl.uniformMatrix3fv(b.u.uCamToEnu, false, uCE);
      SKY_UNIFORMS(gl, b.u, f, this); gl.uniform1f(b.u.uRadPx, radPx); gl.uniform1f(b.u.uMlim, f.mlim);
      gl.uniform1f(b.u.uFaint, f.faint); gl.uniform1f(b.u.uExt, f.ext); gl.uniform1f(b.u.uBright, f.bright);
      this.fullscreen(b);
    }
    // constellation artwork, under the stars
    if (f.art && this.art) this.art.draw(f, uC, kDev, W, H, dpr, f.art);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    // photographs of nebulae and the Magellanic Clouds, and the drawn glow of everything else
    if (f.photos && this.photos) { this.photos.draw(f, uC, kDev, W, H, dpr); if (this.nDso) this.dimDso(this.photos.dim); }
    if (f.dso && this.nDso) {
      const d = this.dso; gl.useProgram(d.p);
      gl.uniformMatrix3fv(d.u.uC, false, uC); gl.uniform1f(d.u.uK, kDev); gl.uniform2f(d.u.uRes, W, H);
      gl.uniform1f(d.u.uRadPx, radPx); gl.uniform1f(d.u.uI, f.dsoI);
      gl.bindVertexArray(this.dsoVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.nDso);
    }
    // stars
    const s = this.star; gl.useProgram(s.p);
    gl.uniformMatrix3fv(s.u.uC, false, uC); gl.uniformMatrix3fv(s.u.uE, false, uE);
    gl.uniform1f(s.u.uK, kDev); gl.uniform2f(s.u.uRes, W, H); gl.uniform1f(s.u.uMlim, f.mlim);
    gl.uniform1f(s.u.uDpr, dpr); gl.uniform1f(s.u.uBright, f.bright); gl.uniform1f(s.u.uExt, f.ext);
    gl.uniform1f(s.u.uSize, f.starSize);
    if (this.nStars) {
      const n = this.starCount(f.mlim + 2.0 + 2.5 * Math.log10(Math.max(f.bright, 0.1)));
      gl.bindVertexArray(this.starVao.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    }
    // planets as point sources (fade out as their discs resolve)
    if (f.points && f.points.n) {
      const v = this.planetVao;
      gl.bindBuffer(gl.ARRAY_BUFFER, v.pos); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.points.pos);
      gl.bindBuffer(gl.ARRAY_BUFFER, v.mag); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.points.mag);
      gl.bindBuffer(gl.ARRAY_BUFFER, v.col); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.points.col);
      gl.bindBuffer(gl.ARRAY_BUFFER, v.fade); gl.bufferSubData(gl.ARRAY_BUFFER, 0, f.points.fade);
      gl.bindVertexArray(v.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.points.n);
    }
    gl.bindVertexArray(null);
    // resolved discs: Sun, Moon, planets
    if (f.discs && f.discs.length) {
      const b = this.body; gl.useProgram(b.p);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(b.u.uRes, W, H);
      gl.activeTexture(gl.TEXTURE1); gl.uniform1i(b.u.uTex, 1);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
      gl.enableVertexAttribArray(b.a.aP); gl.vertexAttribPointer(b.a.aP, 2, gl.FLOAT, false, 0, 0);
      for (const d of f.discs) {
        gl.bindTexture(gl.TEXTURE_2D, d.kind === 6 && this.texEarth ? this.texEarth : this.texMoon); gl.uniform1f(b.u.uLon0, d.lon0 || 0);
        gl.uniform2f(b.u.uCenter, d.x * dpr, d.y * dpr); gl.uniform1f(b.u.uR, d.r * dpr);
        gl.uniform1f(b.u.uExtent, d.extent); gl.uniform1i(b.u.uKind, d.kind);
        gl.uniform3fv(b.u.uSun, d.sun); gl.uniform3fv(b.u.uPole, d.pole); gl.uniform3fv(b.u.uCol, d.col);
        gl.uniform1f(b.u.uFlat, d.flat); gl.uniform1f(b.u.uGain, d.gain); gl.uniform1f(b.u.uRpx, d.r * dpr);
        gl.uniform1f(b.u.uEarth, d.earth || 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      gl.disableVertexAttribArray(b.a.aP);
    }
    // the space station, close up
    if (f.iss && this.iss) this.iss.draw({ ...f.iss, k: kDev }, W, H, this.quad); else if (this.iss) this.iss.free();
    // ground
    if (f.ground && !f.camera) {
      const land = f.ground.kind !== 'black' && this.land && this.land.ready(f.ground.kind), g = land ? this.land.prog : this.ground; gl.useProgram(g.p);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform2f(g.u.uRes, W, H); gl.uniform1f(g.u.uK, kDev);
      gl.uniformMatrix3fv(g.u.uCamToJ, false, uCJ); gl.uniformMatrix3fv(g.u.uCamToEnu, false, uCE);
      gl.uniform1f(g.u.uRadPx, radPx); gl.uniform1f(g.u.uAlpha, f.ground.alpha);
      if (land) this.land.bind(f.ground.light, f, this); else gl.uniform3fv(g.u.uSky, f.groundLight || [0, 0, 0]);
      this.fullscreen(g);
      if (land && this.land.water && f.mirror) this.mirrorStars(f, uCJ, uCE, uE, kDev, W, H, dpr);
    }
    gl.disable(gl.BLEND);
  }
  // the brighter stars and the planets again, upside down in the water
  mirrorStars(f, uCJ, uCE, uE, kDev, W, H, dpr) {
    const gl = this.gl, s = this.mirror || (this.mirror = compile(gl, STAR_VS, MIRROR_STAR_FS(INV))); gl.useProgram(s.p);
    gl.blendFunc(gl.ONE, gl.ONE); this.land.map(s.u);
    gl.uniformMatrix3fv(s.u.uC, false, cm(f.mirror)); gl.uniformMatrix3fv(s.u.uE, false, uE); gl.uniformMatrix3fv(s.u.uCamToEnu, false, uCE);
    gl.uniform1f(s.u.uK, kDev); gl.uniform2f(s.u.uRes, W, H); gl.uniform1f(s.u.uMlim, f.mlim); gl.uniform1f(s.u.uDpr, dpr); gl.uniform1f(s.u.uBright, f.bright);
    gl.uniform1f(s.u.uExt, f.ext); gl.uniform1f(s.u.uSize, f.starSize); gl.uniform1f(s.u.uAlpha, f.ground.alpha);
    if (this.nStars) { this.bindStars(this.starVao, s); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.starCount(f.mlim + 1)); }
    if (f.points && f.points.n) { this.bindStars(this.planetVao, s); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, f.points.n); }
    gl.bindVertexArray(null);
  }
  bindStars(v, s) { // the same star data, wired to the mirror program
    const gl = this.gl;
    if (!v.mvao) {
      v.mvao = gl.createVertexArray(); gl.bindVertexArray(v.mvao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.quad); gl.enableVertexAttribArray(s.a.aCorner); gl.vertexAttribPointer(s.a.aCorner, 2, gl.FLOAT, false, 0, 0);
      for (const [name, b, n] of [['aPos', v.pos, 3], ['aMag', v.mag, 1], ['aCol', v.col, 3], ['aFade', v.fade, 1]]) { gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.enableVertexAttribArray(s.a[name]); gl.vertexAttribPointer(s.a[name], n, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(s.a[name], 1); }
    }
    gl.bindVertexArray(v.mvao);
  }
  fullscreen(prog) {
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.tri);
    gl.enableVertexAttribArray(prog.a.aP); gl.vertexAttribPointer(prog.a.aP, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.disableVertexAttribArray(prog.a.aP);
  }
}
