// The longer-range forecast: ECMWF, 9 km, carried on from where the 2 km HARMONIE forecast stops.
import { MODEL, modelLonLat } from "./geo.js";
const HOUR = 3600e3;

// ---- time steps ----
// t is the file's time stamp. Rain is a total for the `hours` before it, so it belongs to the middle of them.
export function plan(near, far, end) {
  const steps = near.map((t) => ({ t, mid: t - HOUR / 2, hours: 1, far: false })), last = near.at(-1);
  for (let i = 1; i < far.length && steps.at(-1).t < end; i++) if (far[i - 1] >= last) steps.push({ t: far[i], mid: (far[i] + far[i - 1]) / 2, hours: (far[i] - far[i - 1]) / HOUR, far: true });
  return { steps, near: last, last: Math.min(end, steps.at(-1).t) };
}
export function bracket(steps, t, key = "t") { // the steps either side of t, held at both ends
  let a = 0, z = steps.length - 1;
  while (a < z) { const m = (a + z + 1) >> 1; if (steps[m][key] <= t) a = m; else z = m - 1; }
  const b = Math.min(a + 1, steps.length - 1), A = steps[a][key], B = steps[b][key];
  return { i: a, a: steps[a], b: steps[b], mix: B > A ? Math.min(1, Math.max(0, (t - A) / (B - A))) : 0 };
}
export function dayEnd(now, days) { // midnight, UK time, at the end of the day `days` from now
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" });
  let t = Math.floor(now / HOUR) * HOUR, n = 0;
  while (n <= days) { t += HOUR; if (f.format(t) === "00") n++; }
  return t;
}

// ---- grid ----
// ECMWF's O1280 grid: rows run north to south, and each has four more points than the one nearer the pole.
const DY = 180 / 2560.5, ROWS = 2560;
export const POINTS = 2 * (2 * (ROWS / 2) ** 2 + 18 * (ROWS / 2)); // 6,599,680, checked against the file
const count = (y) => (y < ROWS / 2 ? 20 + 4 * y : 20 + 4 * (ROWS - 1 - y));
const start = (y) => 2 * y * y + 18 * y; // northern half only, which is all we draw
const rowOf = (lat) => 1279.5 - lat / DY;
export const CELL = 4; // 8 km cells on the HARMONIE grid, close to ECMWF's own detail
export function regridder() { // for each cell: the four nearest points and their weights
  const w = MODEL.w / CELL, h = MODEL.h / CELL, idx = new Uint32Array(w * h * 4), wt = new Float32Array(w * h * 4);
  let lo = Infinity, hi = 0, k = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [lon, lat] = modelLonLat((i + 0.5) / w, (j + 0.5) / h), r = rowOf(lat), y = Math.floor(r), fy = r - y;
    for (const [yy, wy] of [[y, 1 - fy], [y + 1, fy]]) {
      const n = count(yy), x = (((lon + 360) % 360) / 360) * n, x0 = Math.floor(x), s = start(yy);
      idx[k] = s + (x0 % n); wt[k++] = wy * (1 - (x - x0)); idx[k] = s + ((x0 + 1) % n); wt[k++] = wy * (x - x0);
    }
    lo = Math.min(lo, start(y)); hi = Math.max(hi, start(y + 2));
  }
  for (let i = 0; i < idx.length; i++) idx[i] -= lo;
  return { w, h, lo, hi, apply(src) { const o = new Float32Array(w * h); for (let i = 0, q = 0; i < o.length; i++) { let v = 0; for (let e = 0; e < 4; e++, q++) v += src[idx[q]] * wt[q]; o[i] = v; } return o; } };
}
