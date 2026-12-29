import test from "node:test"; import assert from "node:assert/strict";
import { plan, coverPlan, bracket, dayEnd, regridder, regridCoarse, COARSE, POINTS } from "../src/longrange.js"; import { snowCm, encCover, decCover } from "../src/encode.js"; import { modelUV, modelLonLat } from "../src/geo.js";
const H = 3600e3, T = Date.UTC(2026, 11, 29, 9), hours = (a, b, s = 1) => { const o = []; for (let i = a; i <= b; i += s) o.push(T + i * H); return o; };
const near = hours(1, 59), far = [...hours(-3, 87), ...hours(90, 141, 3)], end = T + 135 * H; // Sunday midnight
test("ECMWF carries on where HARMONIE stops, with no gap or overlap", () => {
  const p = plan(near, far, end); assert.equal(p.near, T + 59 * H); assert.equal(p.last, end); assert.equal(p.steps.at(-1).t, end);
  p.steps.forEach((s, i) => { if (i) assert.equal(s.t - s.hours * H, p.steps[i - 1].t); });
  assert.deepEqual(p.steps[59], { t: T + 60 * H, mid: T + 59.5 * H, hours: 1, far: true }); assert.equal(p.steps.at(-1).hours, 3); assert.equal(p.steps.at(-1).mid, end - 1.5 * H);
});
test("a 3-hour step that overlaps HARMONIE is left out", () => { const p = plan(near, hours(0, 141, 3), end); assert.equal(p.steps[59].t, T + 63 * H); });
test("without ECMWF, or with an old run, the forecast ends with HARMONIE", () => { for (const f of [[], hours(-60, 50)]) { const p = plan(near, f, end); assert.equal(p.last, T + 59 * H); assert.equal(p.steps.length, 59); } });
test("the steps either side of a time are found, and held at both ends", () => {
  const { steps } = plan(near, far, end), b = (h, k) => { const r = bracket(steps, T + h * H, k); return [(r.a.t - T) / H, (r.b.t - T) / H, +r.mix.toFixed(3)]; };
  assert.deepEqual(b(5.25), [5, 6, 0.25]); assert.deepEqual(b(5.25, "mid"), [5, 6, 0.75]); assert.deepEqual(b(91), [90, 93, 0.333]); assert.deepEqual(b(90, "mid"), [90, 93, 0.5]); assert.deepEqual(b(-9), [1, 2, 0]); assert.deepEqual(b(999), [135, 135, 0]);
});
test("on a Tuesday the forecast runs to the end of Sunday, in UK time", () => {
  assert.equal(dayEnd(Date.UTC(2026, 11, 29, 13, 20), 5), Date.UTC(2027, 0, 4)); assert.equal(dayEnd(Date.UTC(2026, 11, 29), 5), Date.UTC(2027, 0, 4)); assert.equal(dayEnd(Date.UTC(2027, 6, 6, 12), 5), Date.UTC(2027, 6, 11, 23)); });
test("grid position converts to longitude and latitude and back", () => { for (const p of [[0.01, 0.02], [0.5, 0.5], [0.99, 0.97]]) modelUV(...modelLonLat(...p)).forEach((v, i) => assert.ok(Math.abs(v - p[i]) < 1e-9)); });
test("ECMWF values land in the right place", () => { // give every point its own latitude or longitude, then read them back
  // Open-Meteo reports a real grid point near Fintry at 56.48506 N, 2.99377 W: row 476, point 1908 of 1924.
  assert.ok(Math.abs((1908 * 360) / (20 + 4 * 476) - 360 + 2.99377) < 0.0001);
  assert.equal(POINTS, 6599680); const g = regridder(), n = g.hi - g.lo, lat = new Float32Array(n), lon = new Float32Array(n);
  for (let y = 0; y < 1280; y++) { const s = 2 * y * y + 18 * y, c = 20 + 4 * y; for (let x = 0; x < c; x++) { const k = s + x - g.lo; if (k >= 0 && k < n) { lat[k] = 56.48506 + (476 - y) * (180 / 2560.5); const l = (x * 360) / c; lon[k] = l > 180 ? l - 360 : l; } } }
  const A = g.apply(lat), O = g.apply(lon); for (let i = 0; i < A.length; i += 97) { const [lo, la] = modelLonLat(((i % g.w) + 0.5) / g.w, (Math.floor(i / g.w) + 0.5) / g.h); assert.ok(Math.abs(A[i] - la) < 0.001 && Math.abs(O[i] - lo) < 0.001, `${A[i]},${O[i]} vs ${la},${lo}`); } });
test("lying snow carries on past HARMONIE from a time both forecasts share", () => {
  const p = coverPlan(near, hours(-3, 141, 3), end); assert.equal(p.base, T + 57 * H); assert.deepEqual(p.steps.slice(58, 61).map((s) => [(s.t - T) / H, s.far]), [[59, false], [60, true], [63, true]]); assert.equal(p.last, end);
  for (const f of [[], hours(60, 141, 3)]) assert.equal(coverPlan(near, f, end).last, T + 59 * H); // no ECMWF, or no shared time
});
test("snow weight converts to a believable depth, and depth survives storage", () => {
  for (const [mm, cm] of [[10, 9], [20, 14], [66, 43], [65, 30], [280, 104]]) assert.ok(Math.abs(snowCm(mm) - cm) < cm * 0.35, `${mm} mm: ${snowCm(mm)} vs ${cm}`); // KNMI's own pairs
  for (let m = 1; m < 400; m++) assert.ok(snowCm(m) > snowCm(m - 1)); for (const c of [0.5, 3, 40, 150]) assert.ok(Math.abs(decCover(encCover(c)) / c - 1) < 0.02); assert.equal(encCover(NaN), 0); assert.equal(encCover(-4), 1); });
test("coarse ECMWF values land in the right place", () => { const n = COARSE.x1 - COARSE.x0, a = new Float32Array(n * (COARSE.y1 - COARSE.y0)); for (let i = 0; i < a.length; i++) a[i] = ((i / n | 0) + COARSE.y0) / 4 - 90 + (((i % n) + COARSE.x0) / 4 - 180) * 10;
  const o = regridCoarse(a); for (let i = 0; i < o.length; i += 89) { const [lo, la] = modelLonLat(((i % 304) + 0.5) / 304, (Math.floor(i / 304) + 0.5) / 280); assert.ok(Math.abs(o[i] - la - lo * 10) < 0.01); } });
