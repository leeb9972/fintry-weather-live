import test from "node:test"; import assert from "node:assert/strict";
import { radarWindow, scale, radarWeight, AHEAD } from "../src/timeline.js"; import { precipType, TYPES } from "../src/encode.js";
const MIN = 60e3, HOUR = 3600e3, now = Date.UTC(2026, 11, 29, 13), f = (m) => ({ t: now - m * MIN });
test("radar part runs from the oldest picture to 105 minutes after the newest", () => assert.deepEqual(radarWindow([f(180), f(10)], now, false), [now - 180 * MIN, now - 10 * MIN + AHEAD]));
test("while radar loads, its place on the timeline is held", () => assert.deepEqual(radarWindow([], now, false), [now - 3 * HOUR, now + AHEAD]));
test("if radar is down, the timeline is forecast only", () => assert.deepEqual(radarWindow([], now, true), [now, now]));
test("radar that stopped long ago is treated as down", () => assert.deepEqual(radarWindow([f(300), f(120)], now, false), [now, now]));
test("both halves of the timeline map to the screen and back", () => {
  const a = now - 3 * HOUR, s = now + AHEAD, b = now + 48 * HOUR, k = scale(a, s, b, 0.5);
  assert.equal(k.x(a), 0); assert.equal(k.x(s), 0.5); assert.equal(k.x(b), 1);
  for (const t of [a, now, s, now + 9 * HOUR, b]) assert.ok(Math.abs(k.t(k.x(t)) - t) < 1);
  assert.equal(k.t(-1), a); assert.equal(k.t(2), b);
});
test("a timeline with only one half uses the whole width", () => {
  const r = scale(now - HOUR, now, now, 0.5); assert.equal(r.x(now), 1); assert.equal(r.t(1), now); // no forecast
  const m = scale(now, now, now + HOUR, 0.5); assert.equal(m.x(now), 0); assert.equal(m.t(0.5), now + HOUR / 2); // no radar
});
test("radar hands over to the forecast gradually", () => { const s = now + AHEAD; assert.equal(radarWeight(now, s), 1); assert.equal(radarWeight(s, s), 0); const h = radarWeight(s - 20 * MIN, s); assert.ok(h > 0 && h < 1); });
test("precipitation type follows the snow share", () => assert.deepEqual([0, TYPES.sleet, TYPES.wetSnow, TYPES.snow, 1].map(precipType), ["rain", "sleet", "wet snow", "snow", "snow"]));
