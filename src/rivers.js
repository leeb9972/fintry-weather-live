// The "Rivers and floods" map: gauges, flood warnings in force, and official flood risk areas.
import { sepaGauges, eaGauges, sepaFloods, eaFloods, LEVELS, SEVERITY } from "./floods.js";
import { km } from "./geo.js";
const AGS = "https://services-eu1.arcgis.com/jj6fR2HO7enbrICO/arcgis/rest/services/", GOV = "https://check-for-flooding.service.gov.uk";
const KIWIS = "https://timeseries.sepa.org.uk/KiWIS/KiWIS?service=kisters&type=queryServices&datasource=0&format=json&request=";
const get = async (u, as = "json") => { const r = await fetch(u, { signal: AbortSignal.timeout(25e3) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); const v = await r[as](); if (v?.error) throw new Error(v.error.message || "feed error"); return v; };
const ags = (n, where, fields, off) => get(`${AGS}${n}/FeatureServer/0/query?where=${encodeURIComponent(where)}&outFields=${fields}&outSR=4326&geometryPrecision=5${off ? `&maxAllowableOffset=${off}` : ""}&f=geojson`);
const LEVEL = { high: "#ff8a1f", normal: "#4cc3ff", low: "#a9b4c2" }, SEV = { 1: "#ffc53d", 2: "#f0372e", 3: "#d41fa8" };
export const RISK_ZOOM = 12;
const RISK = {
  scotland: ["https://map.sepa.org.uk/server/rest/services/Open/Flood_Maps/MapServer/export?bbox={bbox-epsg-3857}&bboxSR=3857&imageSR=3857&size=512,512&format=png32&transparent=true&layers=show:1,7&f=image", [-9, 54.6, -0.6, 61]],
  england: ["https://environment.data.gov.uk/spatialdata/flood-map-for-planning-flood-zones/wms?service=WMS&version=1.3.0&request=GetMap&layers=Flood_Zones_2_3_Rivers_and_Sea&styles=&crs=EPSG:3857&format=image/png&transparent=true&width=512&height=512&bbox={bbox-epsg-3857}", [-6.5, 49.8, 1.9, 55.85]],
};
const fc = (features) => ({ type: "FeatureCollection", features });
const pointOf = (o, properties) => ({ type: "Feature", geometry: { type: "Point", coordinates: [o.lon, o.lat] }, properties });

export class Rivers {
  constructor(map, onChange) { this.map = map; this.on = onChange; this.src = { sepa: null, ea: null }; this.floods = null; this.at = 0; this.risk = false; this.shapes = new Map(); this.past = new Map(); this.sel = null; }
  get gauges() { return [...(this.src.sepa || []), ...(this.src.ea || [])]; }

  async loadFloods() {
    const now = Date.now();
    const [a, b] = await Promise.allSettled([
      Promise.all([ags("Join_Features_to_Flood_Alert_Areas_2_view", "severity IS NOT NULL", "*", 0.001), ags("Flood_Warning_Areas_(public)_view", "severity IS NOT NULL", "*", 0.0003)]).then((l) => l.flatMap((g) => sepaFloods(g, now))),
      Promise.all([get(GOV + "/api/warnings.geojson"), get("https://environment.data.gov.uk/flood-monitoring/id/floods").catch(() => ({ items: [] }))]).then((l) => eaFloods(...l)),
    ]);
    this.floods = { sepa: a.value ?? null, ea: b.value ?? null };
    if (this.sel?.sev) this.sel = [...(a.value || []), ...(b.value || [])].find((f) => f.id === this.sel.id) || null;
    this.draw(); this.nearShapes(); this.on();
  }
  async loadGauges() {
    const now = Date.now();
    const one = async (k, p) => { try { this.src[k] = await p; this.at = now; } catch { if (now - this.at > 36e5) this.src[k] = null; } this.draw(); this.on(); };
    await Promise.all([
      one("sepa", ags("Water_Level_Stations_v2_VW", "1=1", "station_name,station_no,river_name,catchment_name,state,risingfalling,timestamp").then((g) => sepaGauges(g, now))),
      one("ea", get(GOV + "/api/stations.geojson").then((g) => eaGauges(g, now))),
    ]);
    this.tried = true; this.past.clear(); this.on();
  }
  // English area shapes are large, so only those in view are fetched.
  nearShapes() {
    if (!this.shown || !this.floods?.ea || this.map.getZoom() < 7.5) return;
    const b = this.map.getBounds();
    for (const f of this.floods.ea.filter((f) => f.area && !this.shapes.has(f.code) && b.contains([f.lon, f.lat])).sort((x, y) => y.sev - x.sev).slice(0, 10)) {
      this.shapes.set(f.code, null); get(f.area).then((g) => { this.shapes.set(f.code, g.features); this.draw(); }).catch(() => this.shapes.delete(f.code));
    }
  }

  add() {
    const m = this.map; if (this.ready) return; this.ready = true;
    for (const [k, c] of Object.entries(LEVEL)) for (const tr of ["rising", "falling", "steady"]) m.addImage(`g-${k}-${tr}`, mark(c, tr), { pixelRatio: 2 });
    for (const k of ["gauges", "flood-areas", "flood-points", "chosen"]) m.addSource(k, { type: "geojson", data: fc([]) });
    m.addLayer({ id: "rv-water", type: "line", source: "o", "source-layer": "waterway", minzoom: 6, filter: ["in", ["get", "class"], ["literal", ["river", "canal"]]], paint: { "line-color": "#2f74b8", "line-width": ["interpolate", ["linear"], ["zoom"], 6, 0.6, 9, 1.4, 14, 4] } });
    for (const [k, [url, bounds]] of Object.entries(RISK)) {
      m.addSource("risk-" + k, { type: "raster", tiles: [url], bounds, tileSize: 512, minzoom: RISK_ZOOM, maxzoom: 15 });
      m.addLayer({ id: "risk-" + k, type: "raster", source: "risk-" + k, minzoom: RISK_ZOOM, paint: { "raster-opacity": 0.55, "raster-fade-duration": 150 } });
    }
    // The coastal areas include the sea itself, so the sea is painted back over them.
    m.addLayer({ id: "risk-sea", type: "fill", source: "o", "source-layer": "water", minzoom: RISK_ZOOM, filter: ["==", ["get", "class"], "ocean"], paint: { "fill-color": "#06162b", "fill-antialias": false } });
    m.addLayer({ id: "rv-streets", type: "line", source: "o", "source-layer": "transportation", minzoom: 11, filter: ["in", ["get", "class"], ["literal", ["minor", "tertiary", "service"]]], paint: { "line-color": "rgba(255,255,255,.28)", "line-width": ["interpolate", ["linear"], ["zoom"], 11, 0.4, 15, 3] } });
    const sev = ["match", ["get", "sev"], 3, SEV[3], 2, SEV[2], SEV[1]];
    m.addLayer({ id: "rv-area", type: "fill", source: "flood-areas", paint: { "fill-color": sev, "fill-opacity": 0.32 } });
    m.addLayer({ id: "rv-edge", type: "line", source: "flood-areas", paint: { "line-color": sev, "line-width": 1.6 } });
    m.addLayer({ id: "rv-gauge", type: "symbol", source: "gauges", layout: { "icon-image": ["concat", "g-", ["get", "level"], "-", ["get", "trend"]], "icon-allow-overlap": true, "icon-ignore-placement": true, "symbol-sort-key": ["match", ["get", "level"], "high", 2, "normal", 1, 0],
      "icon-size": ["interpolate", ["linear"], ["zoom"], 4.5, ["match", ["get", "level"], "high", 0.62, 0.26], 7.5, ["match", ["get", "level"], "high", 0.9, 0.6], 10, 1.1] } });
    m.addLayer({ id: "rv-names", type: "symbol", source: "o", "source-layer": "transportation_name", minzoom: 13, layout: { "symbol-placement": "line", "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12 }, paint: { "text-color": "#e6eef6", "text-halo-color": "#071529", "text-halo-width": 1.4 } });
    m.addLayer({ id: "rv-warn", type: "circle", source: "flood-points", paint: { "circle-color": sev, "circle-radius": ["interpolate", ["linear"], ["zoom"], 4.5, 7, 9, 11], "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
    m.addLayer({ id: "rv-chosen", type: "circle", source: "chosen", paint: { "circle-color": "transparent", "circle-radius": 14, "circle-stroke-color": "#fff", "circle-stroke-width": 2.5 } });
    this.ids = m.getStyle().layers.map((l) => l.id).filter((i) => /^(rv|risk)-/.test(i));
    m.on("moveend", () => { this.nearShapes(); if (this.shown) this.on(); });
    for (const l of ["rv-gauge", "rv-warn"]) { m.on("mouseenter", l, () => (m.getCanvas().style.cursor = "pointer")); m.on("mouseleave", l, () => (m.getCanvas().style.cursor = "")); }
    this.draw(); this.apply();
  }
  show(on) {
    if (this.shown === on) return; this.shown = on; this.map.setMaxZoom(on ? 15 : 11); this.apply();
    if (on) { this.nearShapes(); if (Date.now() - this.at > 10 * 6e4) this.loadGauges(); }
  }
  apply() { if (!this.ready) return; for (const id of this.ids) this.map.setLayoutProperty(id, "visibility", this.shown && (this.risk || !id.startsWith("risk-")) ? "visible" : "none"); }
  setRisk(on) { this.risk = on; this.apply(); }
  draw() {
    if (!this.ready) return; const set = (k, f) => this.map.getSource(k).setData(fc(f)), fl = [...(this.floods?.sepa || []), ...(this.floods?.ea || [])];
    set("gauges", this.gauges.map((g) => pointOf(g, { id: g.id, level: g.level, trend: g.trend || "steady" })));
    set("flood-points", fl.map((f) => pointOf(f, { id: f.id, sev: f.sev })));
    set("flood-areas", fl.flatMap((f) => f.shape ? [{ type: "Feature", geometry: f.shape, properties: { id: f.id, sev: f.sev } }] : (this.shapes.get(f.code) || []).map((s) => ({ type: "Feature", geometry: s.geometry, properties: { id: f.id, sev: f.sev } }))));
    this.mark();
  }
  mark() { if (this.ready) this.map.getSource("chosen").setData(fc(this.focus ? [pointOf(this.focus, {})] : [])); }

  hit(point) { // the gauge or warning under a tap
    if (!this.shown || !this.ready) return false;
    const r = 9, f = this.map.queryRenderedFeatures([[point.x - r, point.y - r], [point.x + r, point.y + r]], { layers: ["rv-warn", "rv-gauge"] })[0] || this.map.queryRenderedFeatures(point, { layers: ["rv-area"] })[0];
    if (!f) return false; const id = f.properties.id;
    this.sel = this.gauges.find((g) => g.id === id) || [...(this.floods?.sepa || []), ...(this.floods?.ea || [])].find((g) => g.id === id) || null;
    this.on(); return !!this.sel;
  }
  nearest(place) { let best = null, d = 40; for (const g of this.gauges) { const k = km(place, g); if (k < d) { d = k; best = g; } } return best && { g: best, d }; }
  history(g) {
    let h = this.past.get(g.id); if (h) return h.rows ? h : null; h = {}; this.past.set(g.id, h);
    (g.src === "sepa"
      ? get(`${KIWIS}getTimeseriesList&station_no=${encodeURIComponent(g.ref)}&stationparameter_name=Level&ts_name=15minute&returnfields=ts_id`).then((l) => { if (!l[1]) throw new Error("no series"); return get(`${KIWIS}getTimeseriesValues&ts_id=${l[1][0]}&period=P5D&returnfields=Timestamp,Value`); }).then((v) => v[0].data.map(([t, y]) => [Date.parse(t), y]))
      : get(`${GOV}/station-csv/${g.ref}`, "text").then((x) => x.trim().split(/\r?\n/).slice(1).map((l) => l.split(",")).map(([t, y]) => [Date.parse(t), y === "" ? NaN : +y])))
      .then((r) => { h.rows = r.filter(([t, y]) => t && typeof y === "number" && Number.isFinite(y)); }).catch(() => { h.rows = []; }).finally(() => this.on());
    return null;
  }
  panel(place, esc, hm, day) {
    const near = this.nearest(place), s = this.sel || near?.g, moved = this.focus !== s; this.focus = s; if (moved) this.mark();
    if (!s) return `<p>${this.gauges.length ? "No river gauge within 40 km of here" : this.tried ? "River gauges aren't loading. Trying again shortly" : "Loading river gauges"}</p>`;
    if (s.sev) return `<p><i class="dot" style="background:${SEV[s.sev]}"></i>${SEVERITY[s.sev]}: ${esc(s.name)}</p><div class="msg">${esc(s.message.trim() || "See the official page for details.").replace(/\s*\n\s*/g, "<br>")}</div><a href="${s.src === "sepa" ? "https://floodline.sepa.org.uk/live-flood-information/" : `${GOV}/target-area/${encodeURIComponent(s.code)}`}" target="_blank" rel="noopener">Official advice from ${s.src === "sepa" ? "SEPA" : "the Environment Agency"}</a>`;
    const h = this.history(s), rows = h?.rows || [], last = rows.at(-1), d = km(place, s), v = last?.[1] ?? s.value;
    return `<p>${esc(s.river)} at ${esc(s.name)}</p><div class="lvl"><span><i class="dot" style="background:${LEVEL[s.level]}"></i>${LEVELS[s.level]}${s.trend ? ", " + s.trend : ""}</span><span>${v != null ? `${v.toFixed(2)} m at ${hm(last?.[0] ?? s.t)}` : `Reading at ${hm(s.t)}`}</span></div>`
      + (rows.length > 3 ? graph(rows, s, day) : `<small>${h ? "No recent graph for this gauge" : "Loading the last 5 days"}</small>`)
      + `<small>${this.sel ? "" : "Nearest gauge, "}${d < 1 ? "under 1" : Math.round(d)} km from ${esc(place.name)}. </small><a href="${s.src === "sepa" ? `https://waterlevels.sepa.org.uk/Station/${s.ref}` : `${GOV}/station/${s.ref}`}" target="_blank" rel="noopener">Official page</a>`;
  }
  key() {
    const dot = (c, t) => `<span><i class="dot" style="background:${c}"></i>${t}</span>`, tri = (d, t) => `<span><i class="tri ${d}"></i>${t}</span>`, close = this.map.getZoom() >= RISK_ZOOM - 0.01;
    return `<div class="basic${this.risk ? " less" : ""}"><b>River level</b><div class="set">${dot(LEVEL.high, "High")}${dot(LEVEL.normal, "Normal")}${dot(LEVEL.low, "Low")}${tri("up", "Rising")}${tri("down", "Falling")}</div><b>In force now</b><div class="set">${dot(SEV[1], "Flood alert")}${dot(SEV[2], "Flood warning")}${dot(SEV[3], "Severe")}</div></div>`
      + `<button id="risk" aria-pressed="${this.risk}">${this.risk ? "Hide flood risk areas" : "Show flood risk areas"}</button>`
      + (this.risk ? close ? `<div class="set risk"><span>Scotland</span>${dot("#0a7ea6", "River")}${dot("#347e10", "Sea")}</div><div class="set"><span>England</span>${dot("#394386", "Higher")}${dot("#649ac0", "Lower chance")}</div><p>Places that could flood, not places flooding now. Scotland's areas have about a 1 in 200 chance each year.</p>` : `<div class="hint">Zoom in to see them</div>` : `<p>Gauges cover Scotland, England and parts of Wales. Warnings cover Scotland and England.</p>`);
  }
}

function mark(color, trend) { // circle for steady, triangle up for rising, down for falling
  const n = 32, c = document.createElement("canvas"); c.width = c.height = n; const x = c.getContext("2d");
  x.beginPath();
  if (trend === "steady") x.arc(16, 16, 9, 0, 7); else { const s = trend === "rising" ? 1 : -1; x.moveTo(16, 16 - 12 * s); x.lineTo(28, 16 + 9 * s); x.lineTo(4, 16 + 9 * s); x.closePath(); }
  x.lineJoin = "round"; x.lineWidth = 4; x.strokeStyle = "#071529"; x.stroke(); x.fillStyle = color; x.fill();
  return x.getImageData(0, 0, n, n);
}
function graph(rows, s, day) {
  const W = 300, H = 74, a = rows[0][0], b = rows.at(-1)[0], ys = rows.map((r) => r[1]), band = typeof s.hi === "number";
  let lo = Math.min(...ys), hi = Math.max(...ys); if (band && s.hi - hi < (hi - lo) * 3 && lo - s.hi < (hi - lo) * 3) { hi = Math.max(hi, s.hi); lo = Math.min(lo, s.hi); } const pad = Math.max(0.03, (hi - lo) * 0.12); lo -= pad; hi += pad;
  const X = (t) => ((t - a) / (b - a || 1)) * W, Y = (v) => H - 14 - ((v - lo) / (hi - lo)) * (H - 18), step = Math.max(1, Math.floor(rows.length / 150));
  const pts = rows.filter((_, i) => i % step === 0 || i === rows.length - 1).map(([t, v]) => `${X(t).toFixed(1)} ${Y(v).toFixed(1)}`);
  let days = ""; for (let t = Math.ceil(a / 864e5) * 864e5; t < b; t += 864e5) days += `<path d="M${X(t).toFixed(1)} 0V${H}" stroke="#ffffff22"/>${X(t) < W - 26 ? `<text x="${(X(t) + 4).toFixed(1)}" y="${H - 2}">${day(t)}</text>` : ""}`;
  return `<svg class="hyd" viewBox="0 0 ${W} ${H}" role="img" aria-label="River level over the last 5 days, from ${Math.min(...ys).toFixed(2)} to ${Math.max(...ys).toFixed(2)} metres">${days}<path d="M0 ${H - 14}L${pts.join("L")}L${W} ${H - 14}Z" fill="#3da5ff30"/><path d="M${pts.join("L")}" fill="none" stroke="#5cb8ff" stroke-width="2"/>${band && s.hi < hi && s.hi > lo ? `<path d="M0 ${Y(s.hi).toFixed(1)}H${W}" stroke="${LEVEL.high}" stroke-dasharray="5 4"/><text x="${W - 2}" y="${(Y(s.hi) + (Y(s.hi) > H - 30 ? -4 : 11)).toFixed(1)}" text-anchor="end">Top of normal range</text>` : ""}</svg>`;
}
