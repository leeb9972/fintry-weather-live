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
// Lying snow is a level, not a total. After HARMONIE it needs a starting time that both forecasts share.
export function coverPlan(near, far, end) {
  const last = near.at(-1), base = Math.floor(last / (3 * HOUR)) * 3 * HOUR, steps = near.map((t) => ({ t, far: false }));
  if (far.includes(base) && near.includes(base)) for (const t of far) if (t > last && steps.at(-1).t < end) steps.push({ t, far: true });
  return { steps, base, last: Math.min(end, steps.at(-1).t) };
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

// ECMWF's 0.25 degree grid, used only for how lying snow changes. Row 0 is the south pole, column 0 is 180 degrees west.
export const COARSE = { y0: 536, y1: 646, x0: 520, x1: 900 }; // 44 to 71 N, 50 W to 45 E
export function regridCoarse(src) {
  const w = MODEL.w / CELL, h = MODEL.h / CELL, n = COARSE.x1 - COARSE.x0, o = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const [lon, lat] = modelLonLat((i + 0.5) / w, (j + 0.5) / h), x = (lon + 180) * 4 - COARSE.x0, y = (lat + 90) * 4 - COARSE.y0, a = Math.floor(x), b = Math.floor(y), fx = x - a, fy = y - b, k = b * n + a;
    o[j * w + i] = (src[k] * (1 - fx) + src[k + 1] * fx) * (1 - fy) + (src[k + n] * (1 - fx) + src[k + n + 1] * fx) * fy;
  }
  return o;
}
