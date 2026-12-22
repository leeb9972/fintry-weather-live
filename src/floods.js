// River gauges and flood warnings: turns the SEPA and Environment Agency feeds into one common shape.
const DAY = 864e5;
export const LEVELS = { high: "High", normal: "Normal", low: "Low" };
export const SEVERITY = { 1: "Flood alert", 2: "Flood warning", 3: "Severe flood warning" };

// SEPA writes times as "22 December 2026 at 14:00", in UK local time.
export function sepaTime(s) {
  const m = /^(\d{1,2}) (\w+) (\d{4}) at (\d{1,2}):(\d{2})$/.exec(s || ""); if (!m) return NaN;
  const utc = Date.parse(`${m[1]} ${m[2]} ${m[3]} ${m[4]}:${m[5]} UTC`);
  const h = +new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(utc);
  return utc - ((h - new Date(utc).getUTCHours() + 24) % 24) * 36e5;
}
const trendOf = (v) => ({ "1": "rising", "0": "steady", "-1": "falling", rising: "rising", steady: "steady", falling: "falling" })[String(v)] || "";

export function sepaGauges(geo, now) {
  return geo.features.filter((f) => f.geometry).map(({ properties: p, geometry: g }) => {
    const t = sepaTime(p.timestamp), level = String(p.state || "").toLowerCase();
    return { id: "s" + p.station_no, ref: String(p.station_no), src: "sepa", name: p.station_name, river: p.river_name || p.catchment_name || "", lon: g.coordinates[0], lat: g.coordinates[1], t, trend: trendOf(p.risingfalling), level: LEVELS[level] ? level : "" };
  }).filter((g) => g.level && now - g.t < DAY);
}
export function eaGauges(geo, now) { // river gauges only: S = single, M = either side of a lock or weir
  return geo.features.filter((f) => f.geometry && /^[SM]$/.test(f.properties.type) && f.properties.status === "Active").map(({ id, properties: p, geometry: g }) => {
    const v = p.value, hi = p.percentile_5, lo = p.percentile_95, known = typeof v === "number" && typeof hi === "number" && typeof lo === "number";
    return { id: "e" + id.replace(/^stations\./, ""), ref: id.replace(/^stations\./, ""), src: "ea", name: p.type === "M" ? `${p.name} (${p.direction === "d" ? "downstream" : "upstream"})` : p.name, river: p.river_name || p.river || "", lon: g.coordinates[0], lat: g.coordinates[1], t: Date.parse(p.value_date), trend: trendOf(p.trend), value: v, hi, lo, level: !known ? "" : v > hi ? "high" : v < lo ? "low" : "normal" };
  }).filter((g) => g.level && now - g.t < DAY);
}

// Anything that is in force but worded in a way we don't recognise is kept, as an alert, rather than hidden.
export function severity(s) {
  s = String(s ?? "").toLowerCase(); if (!s || /no longer|removed|cancel|not in force/.test(s)) return 0;
  return /severe/.test(s) ? 3 : /warning/.test(s) ? 2 : 1;
}
export function sepaFloods(geo, now) {
  return geo.features.map((f) => {
    const p = f.properties, end = Date.parse(p.endTime);
    return { id: "s" + (p.map_id ?? p.id) + (p.fwa_name ? "w" : "a"), src: "sepa", name: p.fwa_name || p.name, sev: end < now ? 0 : severity(p.severity), message: p.message || "", shape: f.geometry, ...middle(f.geometry) };
  }).filter((f) => f.sev && f.lat != null);
}
export function eaFloods(points, list) {
  const more = new Map(list.items.map((i) => [i.floodAreaID, i]));
  return points.features.map(({ properties: p, geometry: g }) => {
    const m = more.get(p.ta_code);
    return { id: "e" + p.ta_code, src: "ea", code: p.ta_code, name: p.ta_name, sev: severity(p.severity), message: m?.message || "", area: m?.floodArea?.polygon?.replace(/^http:/, "https:"), lon: g.coordinates[0], lat: g.coordinates[1] };
  }).filter((f) => f.sev);
}
export function middle(g) { // centre of the box around a shape
  let a = 999, b = 999, c = -999, d = -999;
  const walk = (x) => { if (typeof x[0] === "number") { a = Math.min(a, x[0]); c = Math.max(c, x[0]); b = Math.min(b, x[1]); d = Math.max(d, x[1]); } else x.forEach(walk); };
  if (g?.coordinates) walk(g.coordinates);
  return a > 900 ? {} : { lon: (a + c) / 2, lat: (b + d) / 2 };
}

// One line for the side panel. A feed that failed is always said, never shown as "none".
export function summary(f) {
  const part = (l, where) => {
    if (!l) return null;
    const n = [3, 2, 1].map((s) => [l.filter((x) => x.sev === s).length, SEVERITY[s].toLowerCase()]).filter((x) => x[0]);
    return n.length ? `${n.map(([c, w]) => `${c} ${w}${c > 1 ? "s" : ""}`).join(", ")} in ${where}` : "";
  };
  const all = [["Scotland", part(f.sepa, "Scotland")], ["England", part(f.ea, "England")]];
  const some = all.filter((x) => x[1]).map((x) => x[1]), none = all.filter((x) => x[1] === "").map((x) => x[0]), bad = all.filter((x) => x[1] === null).map((x) => x[0]);
  if (none.length) some.push(`${some.length ? "none" : "None"} in force in ${none.join(" or ")}`);
  if (bad.length) some.push(`${some.length ? "c" : "C"}ouldn't check ${bad.join(" or ")}`);
  return some.join(", ");
}
