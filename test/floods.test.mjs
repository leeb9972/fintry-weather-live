import test from "node:test";
import assert from "node:assert/strict";
import { sepaTime, sepaGauges, eaGauges, severity, sepaFloods, eaFloods, summary } from "../src/floods.js";
const now = Date.parse("2026-12-22T15:00:00Z"), pt = (x, y) => ({ type: "Point", coordinates: [x, y] });
test("SEPA times follow UK clocks", () => {
  assert.equal(sepaTime("22 December 2026 at 14:00"), Date.parse("2026-12-22T14:00:00Z"));
  assert.equal(sepaTime("1 July 2026 at 00:15"), Date.parse("2026-06-30T23:15:00Z"));
  assert.ok(Number.isNaN(sepaTime(null)));
});
test("gauges get a level, and old readings are dropped", () => {
  const s = (state, timestamp) => ({ geometry: pt(-3, 56), properties: { station_no: 1, station_name: "A", river_name: "Tay", state, risingfalling: "-1", timestamp } });
  const g = sepaGauges({ features: [s("Normal", "22 December 2026 at 14:00"), s("High", "14 December 2026 at 19:00"), s(null, "22 December 2026 at 14:00")] }, now);
  assert.equal(g.length, 1); assert.equal(g[0].level, "normal"); assert.equal(g[0].trend, "falling");
  const e = (value, type = "S", hi = 2) => ({ id: "stations.9", geometry: pt(-1, 52), properties: { type, status: "Active", name: "B", value, value_date: "2026-12-22T14:00:00Z", trend: "rising", percentile_5: hi, percentile_95: 1 } });
  assert.deepEqual(eaGauges({ features: [e(2.1), e(1.5), e(0.9), e(1, "C"), e(null), e(1, "S", null)] }, now).map((x) => x.level), ["high", "normal", "low"]);
  const two = ["u", "d"].map((direction) => { const x = e(1.5, "M"); x.properties.direction = direction; return x; });
  assert.deepEqual(eaGauges({ features: two }, now).map((x) => x.name), ["B (upstream)", "B (downstream)"]);
});
test("warnings are graded and ended ones are dropped", () => {
  assert.deepEqual(["Severe Flood Warning", "Flood warning", "Flood Alert", "Warning no longer in force", null, "Something new"].map(severity), [3, 2, 1, 0, 0, 1]);
  const f = (severity, endTime) => ({ geometry: { type: "Polygon", coordinates: [[[-3, 56], [-2, 56], [-2, 57], [-3, 56]]] }, properties: { id: 1, name: "Tayside", severity, endTime } });
  const r = sepaFloods({ features: [f("Flood Alert", null), f("Flood Alert", "2026-12-21T00:00:00Z"), f(null, null)] }, now);
  assert.equal(r.length, 1); assert.deepEqual([r[0].lon, r[0].lat], [-2.5, 56.5]);
  const e = eaFloods({ features: [{ geometry: pt(0, 51), properties: { ta_code: "X", ta_name: "Avon", severity: "Flood alert" } }, { geometry: pt(0, 51), properties: { ta_code: "Y", severity: "Warning no longer in force" } }] }, { items: [{ floodAreaID: "X", message: "Hi", floodArea: { polygon: "http://a/b" } }] });
  assert.equal(e.length, 1); assert.equal(e[0].message, "Hi"); assert.equal(e[0].area, "https://a/b");
});
test("the summary never calls a failed feed clear", () => {
  assert.equal(summary({ sepa: [], ea: [] }), "None in force in Scotland or England");
  assert.equal(summary({ sepa: null, ea: [] }), "None in force in England, couldn't check Scotland");
  assert.equal(summary({ sepa: [], ea: [{ sev: 1 }, { sev: 1 }, { sev: 3 }] }), "1 severe flood warning, 2 flood alerts in England, none in force in Scotland");
  assert.equal(summary({ sepa: null, ea: null }), "Couldn't check Scotland or England");
});
