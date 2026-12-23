// Landscape silhouette shared by the WebGL ground and the 2D overlay, so lines and labels hide behind the same hills.
// The plain black ground uses the drawn hills below; a photographed landscape brings its own skyline.
const HILLS = [[2, 0.0040, 0.3], [3, 0.0035, 1.9], [5, 0.0030, 4.1], [7, 0.0022, 2.2], [11, 0.0016, 5.3], [17, 0.0011, 0.7], [29, 0.0007, 3.3]];
const TREES = [[97, 0.0022, 1.1], [151, 0.0018, 2.9], [233, 0.0014, 0.4], [389, 0.0010, 5.0], [601, 0.0007, 1.7]];
const MASK = [[4, 1.3], [9, 2.4], [13, 0.2]];

let line = null; // heights in radians, evenly spaced from north through east
export function setSkyline(heights) { line = heights; }

export function ridge(az) {
  if (line) { const n = line.length, x = ((az / (2 * Math.PI)) % 1 + 1) % 1 * n, i = Math.floor(x), f = x - i; return line[i % n] * (1 - f) + line[(i + 1) % n] * f; }
  let h = 0.003;
  for (const [k, a, p] of HILLS) h += a * (0.5 + 0.5 * Math.sin(k * az + p));
  let m = 0;
  for (const [k, p] of MASK) m += Math.sin(k * az + p);
  const forest = Math.min(1, Math.max(0, (m / 3 + 0.05) * 3));
  let t = 0;
  for (const [k, a, p] of TREES) t += a * Math.pow(0.5 + 0.5 * Math.sin(k * az + p), 3);
  return h + t * forest * 1.6;
}

const f = x => x.toFixed(4);
export const RIDGE_GLSL = `
float ridge(float az){
  float h = 0.003;
  ${HILLS.map(([k, a, p]) => `h += ${f(a)} * (0.5 + 0.5 * sin(${f(k)} * az + ${f(p)}));`).join('\n  ')}
  float m = 0.0;
  ${MASK.map(([k, p]) => `m += sin(${f(k)} * az + ${f(p)});`).join('\n  ')}
  float forest = clamp((m / 3.0 + 0.05) * 3.0, 0.0, 1.0);
  float t = 0.0;
  ${TREES.map(([k, a, p]) => `t += ${f(a)} * pow(0.5 + 0.5 * sin(${f(k)} * az + ${f(p)}), 3.0);`).join('\n  ')}
  return h + t * forest * 1.6;
}`;
