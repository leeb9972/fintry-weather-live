import test from "node:test"; import assert from "node:assert/strict";
import { radarUV, modelUV } from "../src/geo.js"; import { encRain, decRain, enc, dec, wetBulb } from "../src/encode.js"; import { shrink, flow, flowAt } from "../src/flow.js";
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m}: ${a} vs ${b}`);
test("radar grid corners match the corners in the Met Office file", () => {
  for (const [lon, lat, u, v] of [[-17.973932221553792, 62.92071695962483, 0, 0], [16.128870790695817, 62.651484803966376, 1, 0], [-12.011794919778003, 43.83405184575088, 0, 1], [9.415780820163617, 43.70087658067965, 1, 1]]) {
    const [a, b] = radarUV(lon, lat); near(a, u, 0.001, "u"); near(b, v, 0.001, "v"); }
});
test("model grid puts its documented bounding corner on the grid", () => { // top-right cell of the full grid
  const [u, v] = modelUV(40.069855, 62.667618), x = u * 1216 + 320 - 0.5, y = v * 1120 + 480 - 0.5; near(x, 1905, 1, "x"); near(y, 1605, 1, "y"); });
test("values survive storage", () => { for (const r of [0.1, 1, 8, 60]) near(decRain(encRain(r)) / r, 1, 0.02, "rain"); assert.equal(encRain(-1), 0); assert.equal(encRain(0), 1); near(dec("temp", enc("temp", -4.3)), -4.3, 0.15, "t"); near(dec("gust", enc("gust", 21)), 21, 0.15, "g"); });
test("wet-bulb matches Stull's worked example", () => near(wetBulb(20, 50), 13.7, 0.1, "tw"));
test("movement is recovered from a shifted picture", () => {
  const w = 640, h = 640, mk = (ox, oy) => { const a = new Uint8Array(w * h).fill(1); for (const [x, y, r] of [[200, 200, 40], [320, 260, 30], [260, 400, 50], [430, 380, 25]]) for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) if (i * i + j * j < r * r) a[(y + oy + j) * w + x + ox + i] = 200 - 3 * Math.hypot(i, j); return a; };
  const f = flow(shrink(mk(0, 0), w, h, 8), shrink(mk(20, -12), w, h, 8), 8, 5), [x, y] = flowAt(f, 0.42, 0.45); near(x, 20, 3, "dx"); near(y, -12, 3, "dy"); });
