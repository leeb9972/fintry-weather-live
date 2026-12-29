import test from "node:test"; import assert from "node:assert/strict"; import { rangeMask } from "../src/mask.js";
const w = 400, h = 400, a = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x - 200, y - 200) < 160) a[y * w + x] = 1; // dry, but in range
const m = rangeMask(a, w, h), at = (x, y) => m.data[Math.floor(y / 10) * m.w + Math.floor(x / 10)];
test("radar range fades smoothly to nothing at its rim", () => {
  assert.equal(at(200, 200), 255); assert.ok(at(361, 200) < 10, "rim"); assert.equal(at(395, 395), 0);
  const row = [200, 240, 280, 300, 320, 340, 360].map((x) => at(x, 200)); for (let i = 1; i < row.length; i++) assert.ok(row[i] <= row[i - 1]);
  assert.ok(row.some((v) => v > 40 && v < 215), "has a middle"); });
test("range that reaches the picture's edge still fades out there", () => { const f = rangeMask(new Uint8Array(w * h).fill(1), w, h); assert.ok(f.data[20 * f.w] < 40); });
