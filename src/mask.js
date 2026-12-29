// How much to trust radar at each spot: 255 well inside its range, easing to 0 at the rim,
// so the forecast takes over gradually. One value per 10 km.
export function rangeMask(a, w, h, d = 10, r = 3) {
  const W = Math.floor(w / d), H = Math.floor(h / d); let m = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) m[y * W + x] = a[(y * d + (d >> 1)) * w + x * d + (d >> 1)] ? 1 : 0;
  for (const [n, s] of [[1, W], [1, W], [W, 1], [W, 1]]) { // two passes each way
    const o = new Float32Array(W * H), len = n === 1 ? W : H, rows = n === 1 ? H : W;
    for (let j = 0; j < rows; j++) for (let i = 0; i < len; i++) { let t = 0; for (let k = Math.max(0, i - r); k <= Math.min(len - 1, i + r); k++) t += m[j * s + k * n]; o[j * s + i * n] = t / (2 * r + 1); }
    m = o;
  }
  const data = new Uint8Array(W * H);
  for (let i = 0; i < data.length; i++) { const v = Math.min(1, Math.max(0, (m[i] - 0.5) / 0.48)); data[i] = Math.round(255 * v * v * (3 - 2 * v)); }
  return { data, w: W, h: H };
}
