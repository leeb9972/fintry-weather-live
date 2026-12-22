// Works out how rain moved between two pictures by matching blocks, so the map can slide it
// along instead of fading one picture into the next. Returns movement in source pixels.
export function shrink(a, w, h, d) {
  const W = Math.floor(w / d), H = Math.floor(h / d), o = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let j = 0; j < d; j++) { const r = (y * d + j) * w + x * d; for (let i = 0; i < d; i++) { const v = a[r + i]; if (v > 1) s += v; } }
    o[y * W + x] = s / (d * d);
  }
  return { a: o, w: W, h: H };
}
export function flow(A, B, d, S, G = 8, Rb = 5) {
  const { w, h } = A, gw = Math.ceil(w / G), gh = Math.ceil(h / G), n = gw * gh;
  const fx = new Float32Array(n), fy = new Float32Array(n), wt = new Float32Array(n), cost = new Float32Array((2 * S + 1) ** 2), Q = 2 * S + 1;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const cx = Math.round(((gx + 0.5) * w) / gw), cy = Math.round(((gy + 0.5) * h) / gh);
    const x0 = Math.max(0, cx - Rb), x1 = Math.min(w - 1, cx + Rb), y0 = Math.max(0, cy - Rb), y1 = Math.min(h - 1, cy + Rb);
    let e = 0, wet = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const v = A.a[y * w + x]; e += v * v; if (v > 4) wet++; }
    if (wet < 6) continue;
    let best = Infinity, bi = 0, sum = 0, cnt = 0;
    for (let sy = -S; sy <= S; sy++) for (let sx = -S; sx <= S; sx++) {
      let c = 0;
      for (let y = y0; y <= y1; y++) {
        const yy = y + sy, r = y * w, rr = yy * w;
        for (let x = x0; x <= x1; x++) { const xx = x + sx, q = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : B.a[rr + xx], z = A.a[r + x] - q; c += z * z; }
      }
      c = c / e + 0.0015 * Math.hypot(sx, sy);
      const i = (sy + S) * Q + sx + S; cost[i] = c; sum += c; cnt++;
      if (c < best) { best = c; bi = i; }
    }
    const ix = bi % Q, iy = (bi / Q) | 0;
    let ox = 0, oy = 0;
    if (ix > 0 && ix < Q - 1) { const l = cost[bi - 1], r = cost[bi + 1], q = l + r - 2 * best; if (q > 1e-9) ox = (0.5 * (l - r)) / q; }
    if (iy > 0 && iy < Q - 1) { const l = cost[bi - Q], r = cost[bi + Q], q = l + r - 2 * best; if (q > 1e-9) oy = (0.5 * (l - r)) / q; }
    const k = gy * gw + gx;
    fx[k] = ix - S + ox; fy[k] = iy - S + oy;
    // Trust a block that matches well and clearly better than the alternatives.
    wt[k] = Math.max(0, 1 - best) * Math.max(0, 1 - best / (sum / cnt)) * (ix === 0 || iy === 0 || ix === Q - 1 || iy === Q - 1 ? 0.05 : 1);
  }
  const smooth = (rad) => {
    const ox = new Float32Array(n), oy = new Float32Array(n);
    let mx = 0, my = 0, mw = 1e-6;
    for (let i = 0; i < n; i++) { mx += fx[i] * wt[i]; my += fy[i] * wt[i]; mw += wt[i]; }
    mx /= mw; my /= mw;
    const ext = Math.ceil(rad * 2.5);
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      let sx = mx * 0.02, sy = my * 0.02, sw = 0.02;
      for (let j = Math.max(0, y - ext); j <= Math.min(gh - 1, y + ext); j++) for (let i = Math.max(0, x - ext); i <= Math.min(gw - 1, x + ext); i++) {
        const k = j * gw + i; if (!wt[k]) continue;
        const g = wt[k] * Math.exp(-((i - x) ** 2 + (j - y) ** 2) / (2 * rad * rad));
        sx += fx[k] * g; sy += fy[k] * g; sw += g;
      }
      ox[y * gw + x] = sx / sw; oy[y * gw + x] = sy / sw;
    }
    return [ox, oy];
  };
  const [cx, cy] = smooth(3);
  for (let i = 0; i < n; i++) if (Math.hypot(fx[i] - cx[i], fy[i] - cy[i]) > 2.2) wt[i] *= 0.05; // drop odd ones out
  const [sx, sy] = smooth(1.5), out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { out[2 * i] = sx[i] * d; out[2 * i + 1] = sy[i] * d; }
  return { data: out, w: gw, h: gh };
}
export function flowAt(f, u, v) {
  const x = Math.min(f.w - 1.001, Math.max(0, u * f.w - 0.5)), y = Math.min(f.h - 1.001, Math.max(0, v * f.h - 0.5)), i = x | 0, j = y | 0, a = x - i, b = y - j;
  const g = (c) => { const k = 2 * (j * f.w + i) + c; return (f.data[k] * (1 - a) + f.data[k + 2] * a) * (1 - b) + (f.data[k + 2 * f.w] * (1 - a) + f.data[k + 2 * f.w + 2] * a) * b; };
  return [g(0), g(1)];
}
