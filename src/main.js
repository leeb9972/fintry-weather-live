import * as maplibregl from "./vendor/maplibre-gl.mjs";
import { Weather, station, warnings, pointForecast, pointCover, aurora, search, HOME, HOUR, MIN, small, embed } from "./data.js";
import { WeatherLayer } from "./gl.js";
import { PLACES, isUK } from "./places.js";
import { modelUV, radarUV, lonOf, latOf, mercX, mercY, km, RADAR } from "./geo.js";
import { sample, dec, decRain, decCover, precipType, TYPES } from "./encode.js";
import { flowAt } from "./flow.js";
import { radarWindow, scale, radarWeight } from "./timeline.js";
import { css, legend, MPH, rainWord } from "./colour.js";
import { Rivers, RISK_ZOOM } from "./rivers.js";
import { summary } from "./floods.js";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (t, o) => new Date(t).toLocaleString("en-GB", { timeZone: "Europe/London", ...o });
const hm = (t) => fmt(t, { hour: "2-digit", minute: "2-digit" });
const day = (t) => fmt(t, { weekday: "short" });
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const store = { get: (k) => { try { return JSON.parse(localStorage.getItem("fwl-" + k)); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem("fwl-" + k, JSON.stringify(v)); } catch {} } };

const LAYERS = [["rain", "Rain and snow"], ["cover", "Snow cover"], ["wind", "Wind"], ["temp", "Temperature"], ["cloud", "Cloud and fog"], ["lightning", "Lightning"], ["rivers", "Rivers and floods"], ["aurora", "Aurora"]].slice(0, embed ? 2 : 8); // the home page map only offers rain and snow cover
document.body.classList.toggle("embed", embed);
if (!document.createElement("canvas").getContext("webgl2")) { $("note").textContent = "This browser can't draw the live map."; throw new Error("WebGL2 is not available"); }
// loop: playback repeats the radar part only, so nobody downloads days of forecast without asking
const S = { layer: "rain", t: Date.now(), playing: false, loop: false, live: true, cov: null, place: (!embed && store.get("place")) || HOME, fc: null, st: null, au: null, warn: null };
const wx = new Weather(() => { dirty = true; map.triggerRepaint(); later(); });
const layer = new WeatherLayer();
const still = () => S.layer === "aurora" || S.layer === "rivers"; // maps with no timeline
let dirty = true, waiting = false, away = false, behind = false; // behind: the map on screen is for another time, because the chosen one is still loading

// ---------- map ----------
const line = (id, cls, minzoom, color, width) => ({ id, type: "line", source: "o", "source-layer": "transportation", minzoom, filter: ["in", ["get", "class"], ["literal", cls]], paint: { "line-color": color, "line-width": width } });
const map = new maplibregl.Map({
  container: "map", cooperativeGestures: embed, center: embed ? [HOME.lon, HOME.lat] : small ? [-3.6, 56.6] : [-5.4, 56.6], zoom: embed ? (small ? 7 : 7.8) : small ? 5.1 : 5.5, minZoom: small ? 3.8 : 4.3, maxZoom: 11, maxBounds: [[-32, 44], [21, 66]],
  dragRotate: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false, attributionControl: false, fadeDuration: 0,
  style: { version: 8, sources: { o: { type: "vector", url: "https://tiles.openfreemap.org/planet" } }, layers: [
    { id: "land", type: "background", paint: { "background-color": "#1d232c" } },
    { id: "sea", type: "fill", source: "o", "source-layer": "water", paint: { "fill-color": "#06162b", "fill-antialias": false } },
    line("minor", ["primary", "secondary"], 8, "rgba(255,255,255,.17)", 0.8),
    line("trunk", ["trunk"], 5.5, "rgba(255,255,255,.26)", ["interpolate", ["linear"], ["zoom"], 5, 0.5, 11, 2]),
    line("motorway", ["motorway"], 4, "rgba(255,255,255,.4)", ["interpolate", ["linear"], ["zoom"], 5, 0.6, 11, 2.6]),
    { id: "border", type: "line", source: "o", "source-layer": "boundary", filter: ["all", ["<=", ["get", "admin_level"], 4], ["!=", ["get", "maritime"], 1]], paint: { "line-color": "rgba(255,255,255,.35)", "line-width": 0.7, "line-dasharray": [3, 2] } },
    { id: "coast", type: "line", source: "o", "source-layer": "water", filter: ["==", ["get", "class"], "ocean"], paint: { "line-color": "#e6eef6", "line-width": ["interpolate", ["linear"], ["zoom"], 4, 0.8, 9, 1.5] } },
  ] },
});
layer.map = map; map.touchZoomRotate.disableRotation(); map.keyboard.disableRotation();
map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
const locate = new maplibregl.GeolocateControl({ showUserLocation: false });
locate.on("geolocate", (e) => choose({ name: "Your location", lat: e.coords.latitude, lon: e.coords.longitude }, false));
map.addControl(locate, "top-right");
map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: 'Radar: <a href="https://registry.opendata.aws/met-office-uk-radar-observations/">Met Office</a> (CC BY-SA 4.0, processed). Forecast: DMI HARMONIE, then ECMWF, via <a href="https://open-meteo.com/">Open-Meteo</a> (CC BY 4.0). Lightning: EUMETSAT. Aurora: NOAA. Rivers and floods: contains SEPA data © <a href="https://www.sepa.org.uk/">SEPA</a> and <a href="https://check-for-flooding.service.gov.uk/">Environment Agency</a> data, under the Open Government Licence v3.0' }));
map.on("style.load", () => { map.addLayer(layer, S.layer === "cover" ? "sea" : "minor"); document.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"); rivers.add(); dirty = true; });
const rivers = new Rivers(map, () => { later(); if (S.layer === "rivers") { key(); dirty = true; } });
const pin = new maplibregl.Marker({ element: Object.assign(document.createElement("div"), { className: "pin" }) }).setLngLat([S.place.lon, S.place.lat]).addTo(map);
map.on("click", (e) => { if (embed) return; if (rivers.hit(e.point)) return; const p = { lat: e.lngLat.lat, lon: e.lngLat.lng }, n = PLACES.map((q) => [km(p, q), q]).sort((a, b) => a[0] - b[0])[0]; choose({ ...p, name: n[0] < 3 ? n[1].name : `${Math.round(n[0])} km from ${n[1].name}` }, false); });

// ---------- time ----------
const now = () => Date.now();
function range() {
  if (S.layer === "lightning") return [now() - 2 * HOUR, now()];
  if (still()) return [now(), now() + 1];
  if (S.layer === "rain") { const [a, split] = radarPart(); return [a, Math.max(split, wx.run?.last ?? split)]; }
  return [now(), (S.layer === "cover" ? wx.run?.cover.last : wx.run?.last) ?? now() + 48 * HOUR];
}
const radarPart = () => radarWindow(wx.frames, now(), !!wx.errors.radar);
const isRadar = () => { if (S.layer !== "rain") return false; const [a, split] = radarPart(); return split > a && S.t <= split; };
const isFar = () => !!wx.run && S.t > wx.run.near; // past the end of HARMONIE
const ruler = () => { const [a, b] = range(); return scale(a, S.layer === "rain" ? radarPart()[1] : a, b, 0.4); };

// ---------- what to draw ----------
function scene() {
  if (S.layer === "rivers") return null;
  if (S.layer === "aurora") return S.au ? { type: "field", lut: "prob", f: { a: S.au, b: S.au, mix: 0 } } : null;
  if (S.layer === "lightning") return rainScene(true, Math.max(S.t, wx.frames[0]?.t ?? S.t));
  if (S.layer === "rain") return rainScene(isRadar(), S.t);
  const kind = { wind: "gust", temp: "temp", cloud: "cloud", cover: "cover" }[S.layer], f = wx.pair(kind, S.t);
  if (!f) return null;
  const s = { type: "field", lut: kind, f };
  if (S.layer === "cloud") s.vis = wx.pair("vis", S.t);
  return s;
}
function rainScene(radar, t) {
  const s = { type: "rain" };
  if (radar) {
    const f = wx.frames; if (!f.length) return null;
    const l = f.at(-1);
    if (t >= l.t) s.radar = { a: l, b: l, ahead: true, k: (t - l.t) / (15 * MIN), flow: wx.drift() };
    else { let i = f.findIndex((x) => x.t > t); if (i < 1) i = Math.min(1, f.length - 1); const a = f[Math.max(0, i - 1)], b = f[i]; s.radar = { a, b, mix: a === b ? 0 : Math.max(0, (t - a.t) / (b.t - a.t)), flow: a === b ? null : wx.radarFlow(a, b) }; }
    if (S.layer === "rain") s.radar.weight = wx.run ? radarWeight(t, radarPart()[1]) : 1;
    s.snow = wx.pair("wet", now());
  } else s.snow = wx.pair("snow", t);
  s.model = wx.pair("rain", t);
  if (s.model) s.mflow = wx.modelFlow(s.model);
  return radar || s.model ? s : null;
}
function prefetch() {
  if (!wx.run || (isRadar() && !(S.playing && !S.loop && S.t > radarPart()[1] - HOUR)) || S.layer === "lightning" || still()) return;
  const kinds = { rain: ["rain", "snow"], wind: ["gust"], temp: ["temp"], cloud: ["cloud", "vis"], cover: ["cover"] }[S.layer], n = S.playing ? 6 : 2;
  if (S.layer === "rain") wx.ahead("temp", S.t, 2, 3 * HOUR);
  for (const k of kinds) wx.ahead(k, S.t, n);
}

// ---------- lightning (EUMETSAT satellite) ----------
let flashes = [];
function flashLayers() {
  const on = S.layer === "lightning", end = Math.floor((now() - 14 * MIN) / (10 * MIN)) * 10 * MIN;
  if (on && flashes[0]?.end !== end) {
    for (const f of flashes) { map.removeLayer(f.id); map.removeSource(f.id); }
    flashes = Array.from({ length: 12 }, (_, i) => { const t = end - i * 10 * MIN, id = "li" + t;
      map.addSource(id, { type: "raster", tileSize: 512, tiles: [`https://view.eumetsat.int/geoserver/wms?service=WMS&version=1.3.0&request=GetMap&layers=mtg_fd:li_afa&styles=&format=image/png&transparent=true&crs=EPSG:3857&bbox={bbox-epsg-3857}&width=512&height=512&time=${new Date(t).toISOString()}`], maxzoom: 7 });
      map.addLayer({ id, type: "raster", source: id, paint: { "raster-opacity": 0, "raster-opacity-transition": { duration: 0 }, "raster-fade-duration": 0, "raster-brightness-min": 0.25 } });
      return { id, t, end }; });
  }
  for (const f of flashes) { const age = (S.t - f.t) / (10 * MIN), o = !on || age < -0.01 || age > 7 ? 0 : 1 - age / 8; if (f.o !== o) { map.setPaintProperty(f.id, "raster-opacity", (f.o = o)); map.setLayoutProperty(f.id, "visibility", on ? "visible" : "none"); } }
}

// ---------- labels and wind trails ----------
const cv = $("over"), ctx = cv.getContext("2d"), tr = document.createElement("canvas"), tx = tr.getContext("2d");
let W = 0, H = 0, dpr = 1, grid = null, parts = [], moving = false;
function resize() { W = cv.clientWidth; H = cv.clientHeight; dpr = Math.min(2, devicePixelRatio || 1); for (const c of [cv, tr]) { c.width = W * dpr; c.height = H * dpr; } parts = []; grid = null; dirty = true; }
new ResizeObserver(resize).observe(cv);
map.on("movestart", () => { moving = true; tx.clearRect(0, 0, tr.width, tr.height); });
map.on("moveend", () => { moving = false; grid = null; parts = []; dirty = true; });
const G = 18;
function windGrid() {
  const p = wx.pair("uv", S.t, 3 * HOUR); if (!p) return null;
  if (grid && grid.a === p.a && Math.abs(grid.t - S.t) < 15 * MIN) return grid;
  const b = layer.bounds(), w = Math.ceil(W / G) + 1, h = Math.ceil(H / G) + 1, u = new Float32Array(w * h), v = new Float32Array(w * h);
  for (let j = 0; j < h; j++) { const lat = latOf(b.y0 + ((b.y1 - b.y0) * j * G) / H); for (let i = 0; i < w; i++) {
    const [x, y] = modelUV(lonOf(b.x0 + ((b.x1 - b.x0) * i * G) / W), lat); if (x < 0.02 || y < 0.02 || x > 0.98 || y > 0.98) { u[j * w + i] = NaN; continue; }
    const g = (d) => sample(p.a[d], p.a.w, p.a.h, x, y) * (1 - p.mix) + sample(p.b[d], p.b.w, p.b.h, x, y) * p.mix;
    u[j * w + i] = dec("uv", g("data")); v[j * w + i] = -dec("uv", g("data2"));
  } }
  return (grid = { a: p.a, t: S.t, u, v, w, h });
}
function trails(dt) {
  const g = windGrid(); if (!g || moving) return;
  const n = Math.min(3600, (W * H) / (small ? 300 : 420));
  while (parts.length < n) parts.push({ x: Math.random() * W, y: Math.random() * H, a: Math.random() * 90 });
  parts.length = Math.floor(n);
  tx.setTransform(1, 0, 0, 1, 0, 0); tx.globalCompositeOperation = "destination-in"; tx.fillStyle = `rgba(0,0,0,${0.93 ** (dt / 16.7)})`; tx.fillRect(0, 0, tr.width, tr.height);
  tx.globalCompositeOperation = "source-over"; tx.setTransform(dpr, 0, 0, dpr, 0, 0); tx.lineWidth = 1.15; tx.strokeStyle = "rgba(255,255,255,.62)"; tx.beginPath();
  const k = (dt / 16.7) * 0.085 * 2 ** ((map.getZoom() - 5) * 0.35);
  for (const p of parts) {
    const i = Math.round(p.y / G) * g.w + Math.round(p.x / G), u = g.u[i], v = g.v[i]; p.a += dt / 16.7;
    if (u !== u || u === undefined || p.a > 90 || p.x < 0 || p.y < 0 || p.x > W || p.y > H) { p.x = Math.random() * W; p.y = Math.random() * H; p.a = Math.random() * 30; continue; }
    const x = p.x + u * k, y = p.y + v * k; tx.moveTo(p.x, p.y); tx.lineTo(x, y); p.x = x; p.y = y;
  }
  tx.stroke();
}
function at(kind, p, t = S.t, step = HOUR) { const f = wx.pair(kind, t, step); if (!f) return null; const [u, v] = modelUV(p.lon, p.lat), a = sample(f.a.data, f.a.w, f.a.h, u, v), b = sample(f.b.data, f.b.w, f.b.h, u, v); if (a < 1 || b < 1) return null; if (kind === "cover") return decCover(a * (1 - f.mix) + b * f.mix); return dec(kind === "wet" ? "frac" : kind, a * (1 - f.mix) + b * f.mix); }
function reading(p) {
  if (S.layer === "wind") { const v = at("gust", p); return v == null ? null : `${Math.round(v * MPH)}`; }
  if (S.layer === "cloud") { const v = at("cloud", p); return v == null ? null : `${Math.round(v)}%`; }
  if (S.layer === "cover") { const v = at("cover", p); return v >= 0.5 ? cms(v) : ""; }
  if (S.layer === "aurora") return S.au ? `${Math.round(auroraAt(p))}%` : null;
  if (S.layer === "lightning" || S.layer === "rivers") return "";
  const v = S.layer === "rain" ? at("temp", p, isRadar() ? now() : S.t, 3 * HOUR) : at("temp", p); return v == null ? null : `${Math.round(v) || 0}°`;
}
const cms = (v) => (v < 1 ? "<1 cm" : `${Math.round(v)} cm`);
const hourly = () => (S.layer === "cover" ? S.cov : S.fc); // hourly figures for the chosen place
const auroraAt = (p) => Math.max(0, dec("prob", sample(S.au.data, 361, 181, (p.lon + 180.5) / 361, (p.lat + 90.5) / 181)));
function labels() {
  const z = map.getZoom() + (small ? -0.1 : 0), b = layer.bounds(), boxes = [], home = S.st && !still() && S.layer !== "lightning";
  const xy = (p) => [((mercX(p.lon) - b.x0) / (b.x1 - b.x0)) * W, ((mercY(p.lat) - b.y0) / (b.y1 - b.y0)) * H];
  ctx.textAlign = "center"; ctx.lineJoin = "round"; ctx.strokeStyle = "rgba(4,12,24,.85)";
  const txt = (s, x, y, f, w) => { ctx.font = f; ctx.lineWidth = w; ctx.strokeText(s, x, y); ctx.fillStyle = "#fff"; ctx.fillText(s, x, y); };
  const [px, py] = xy(S.place); boxes.push([px - 12, py - 12, px + 12, py + 12]);
  if (home) { const [x, y] = xy(HOME), v = S.layer === "wind" ? `${Math.round(S.st.gust_mph)} mph` : `${S.st.temp_c.toFixed(1)}°`, s = "Fintry station " + v; ctx.font = "600 13px Barlow"; const w = ctx.measureText(s).width + 16;
    if (S.live || isRadar()) { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.roundRect(x - w / 2, y - 36, w, 22, 4); ctx.fill(); ctx.fillStyle = "#071529"; ctx.fillText(s, x, y - 20.5); boxes.push([x - w / 2 - 4, y - 38, x + w / 2 + 4, y - 12]); } }
  for (const p of PLACES) {
    if (p.z > z) continue;
    const [x, y] = xy(p); if (x < -30 || y < -20 || x > W + 30 || y > H + 20) continue;
    ctx.font = "500 12.5px Barlow"; const w = Math.max(30, ctx.measureText(p.name).width) / 2 + 5, bx = [x - w, y - 17, x + w, y + 17];
    if (boxes.some((q) => q[0] < bx[2] && q[2] > bx[0] && q[1] < bx[3] && q[3] > bx[1])) continue;
    boxes.push(bx); const v = reading(p);
    if (v) txt(v, x, y - 1, '600 17px "Barlow Semi"', 3.5);
    txt(p.name, x, y + 13, "500 12.5px Barlow", 3);
    if (p.hill) { ctx.beginPath(); ctx.moveTo(x, y - 25); ctx.lineTo(x + 5, y - 17); ctx.lineTo(x - 5, y - 17); ctx.closePath(); ctx.fill(); }
  }
}

// ---------- the loop ----------
let last = performance.now(), hold = 0, shown = null;
function frame(ts) {
  const dt = Math.min(60, ts - last); last = ts;
  if (away) return requestAnimationFrame(frame);
  const [a, end] = range(), b = S.loop && S.layer === "rain" && radarPart()[1] > a ? radarPart()[1] : end;
  if (S.live && !S.playing) S.t = now();
  if (S.playing) {
    if (hold > 0) { hold -= dt; if (hold <= 0) S.t = a; }
    else if (!waiting) { S.t += dt * (S.layer === "lightning" || isRadar() ? 900 : (S.layer === "rain" ? 5400 : 2700) * (isFar() ? 2 : 1)); if (S.t >= b) { S.t = b; hold = 1300; } }
    S.live = false; dirty = true;
  }
  if (!still()) S.t = Math.min(end, Math.max(a, S.t));
  if (dirty || S.playing) {
    const s = scene(); behind = !s && !still(); waiting = S.playing && behind && !wx.errors.model;
    if (s) { layer.scene = s; shown = S.layer; } else if (shown !== S.layer) layer.scene = null;
    layer.fade = S.layer === "lightning" ? 0.45 : behind && !S.playing ? 0.3 : 1;
    if (map.isStyleLoaded() || flashes.length) flashLayers();
    prefetch(); if (wx.drop?.length && layer.gl) { layer.free(wx.drop); wx.drop = []; }
    map.triggerRepaint(); clock(); ribbon();
  }
  const wind = S.layer === "wind" && !calm; if (wind) trails(dt);
  if (dirty || wind || moving || S.playing) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); if (wind && !moving) ctx.drawImage(tr, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); labels(); }
  dirty = false; requestAnimationFrame(frame);
}
map.on("move", () => { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); labels(); });

// ---------- bottom bar ----------
let lastClock = "", stripAt = 0;
function clock() {
  const l = wx.frames.at(-1)?.t, r = isRadar();
  const near = r || S.layer === "lightning" ? 5 * MIN : S.live ? 1 : 15 * MIN, T = Math.round(S.t / near) * near;
  let w = `${day(T)} ${hm(T)}`, d = isFar() ? "ECMWF forecast" : "HARMONIE forecast";
  if (r) d = !l ? "Loading radar" : S.t <= l + MIN ? "Met Office radar" : S.t < now() ? `Moved on from the ${hm(l)} radar` : "Estimated from rain movement";
  if (S.layer === "lightning") d = "Seen by satellite, about 15 minutes behind";
  if (S.layer === "aurora") { w = S.au ? `${day(S.au.t)} ${hm(S.au.t)}` : "Loading"; d = "NOAA short-range forecast"; }
  if (S.layer === "rivers") { w = rivers.at ? `${day(rivers.at)} ${hm(rivers.at)}` : "Loading"; d = rivers.at ? "River readings last checked" : "Loading map"; }
  if (behind || (!layer.scene && !still())) d = "Loading map";
  const k = w + d + S.live + S.playing; if (k === lastClock) return; lastClock = k;
  $("when").textContent = w; $("what").textContent = d; $("live").classList.toggle("on", S.live); $("live").hidden = $("play").hidden = still();
  $("play").innerHTML = S.playing ? '<svg viewBox="0 0 18 18"><path fill="currentColor" d="M3 2h4v14H3zM11 2h4v14h-4z"/></svg>' : '<svg viewBox="0 0 18 18"><path fill="currentColor" d="M4 1.5 16 9 4 16.500z"/></svg>'; $("play").setAttribute("aria-label", S.playing ? "Pause" : "Play");
  const h = Math.floor(S.t / HOUR) * HOUR; for (const e of $("strip").children) e.classList.toggle("on", +e.dataset.t === h);
  if (h !== stripAt) { stripAt = h; const e = $("strip").querySelector(".on"); if (e) $("strip").scrollLeft = e.offsetLeft - $("strip").clientWidth / 2 + 31; }
}
const rb = $("ribbon"), rc = rb.getContext("2d");
function ribbon() {
  const w = rb.clientWidth, h = rb.clientHeight, [a, b] = range(), k = ruler(), split = S.layer === "rain" ? radarPart()[1] : a; if (!w) return;
  if (rb.width !== w * dpr) { rb.width = w * dpr; rb.height = h * dpr; }
  rc.setTransform(dpr, 0, 0, dpr, 0, 0); rc.clearRect(0, 0, w, h);
  const X = (t) => k.x(t) * w; rc.font = "500 12px Barlow"; rc.textAlign = "left";
  if (S.layer === "rivers") { rc.fillStyle = "#a9bcd2"; rc.fillText(small ? "In danger? Call 999. Floodline: 0345 988 1188" : "In danger from flooding? Call 999. For flood advice in Scotland, England and Wales, call Floodline on 0345 988 1188.", 14, h / 2 + 4); return; }
  if (S.layer === "aurora") { rc.fillStyle = "#a9bcd2"; rc.fillText("Kp shows how strong the aurora is. Dundee usually needs Kp 5 or more, a dark sky and a clear view north.", 14, h / 2 + 4); return; }
  if (split > a || S.layer === "lightning") {
    const to = S.layer === "rain" ? split : b, step = [30, 60, 120].find((m) => X(a + m * MIN) >= 46) || 180;
    if (S.layer === "rain") { const s = series(); for (const q of s) { const v = Math.min(1, Math.log1p(q.r * 3) / 3.4); rc.fillStyle = q.t > (wx.frames.at(-1)?.t ?? 0) ? "#2f79c4" : "#3da5ff"; if (q.r >= 0.1) rc.fillRect(X(q.t - 2 * MIN), h - v * (h - 16), X(a + 4 * MIN), v * (h - 16)); } }
    for (let t = Math.ceil(a / (step * MIN)) * step * MIN; t < to; t += step * MIN) { rc.fillStyle = "#ffffff30"; rc.fillRect(X(t), 0, 1, h); rc.fillStyle = "#a9bcd2"; if (X(to) - X(t) > 40) rc.fillText(hm(t), X(t) + 5, 13); }
  }
  const fc = hourly(); if (fc && S.layer !== "lightning" && b > split) {
    rc.save(); rc.beginPath(); rc.rect(X(split), 0, w, h); rc.clip(); if (split > a) { rc.fillStyle = "#ffffff0d"; rc.fillRect(X(split), 0, w, h); }
    const v = fc.filter((q) => q.t >= split - HOUR && q.t <= b + HOUR), top = Math.max(40, ...v.map((q) => q.gust * MPH)), K = { cover: (q) => [Math.log1p(q.cm) / 4.6, css("cover", q.cm)], wind: (q) => [(q.gust * MPH) / top, css("gust", q.gust * MPH)], temp: (q) => [(q.temp + 10) / 40, css("temp", q.temp)], cloud: (q) => [q.cloud / 100, "#8fa3ba"], rain: (q) => [Math.log1p(q.rain * 3) / 3.4, q.snow > 0 ? "#f08fd0" : "#3da5ff"] }[S.layer];
    v.forEach((q, i) => { const n = v[i + 1]; if (!n || q.temp === null || n.temp === null) return; const [y1, c1] = K(q), [y2, c2] = K(n), x1 = X(q.t), x2 = X(n.t), g = rc.createLinearGradient(x1, 0, x2, 0); g.addColorStop(0, c1); g.addColorStop(1, c2); rc.fillStyle = g; const y = (f) => h - Math.min(1, Math.max(0, f)) * (h - 17); rc.beginPath(); rc.moveTo(x1, h); rc.lineTo(x1, y(y1)); rc.lineTo(x2 + 0.5, y(y2)); rc.lineTo(x2 + 0.5, h); rc.fill(); });
    let d = "", px = -99; for (let t = Math.ceil(split / HOUR) * HOUR; t < b; t += HOUR) { const n = day(t); if (n !== d) { const first = !d; d = n; const x = first ? X(split) : X(t); rc.fillStyle = "#ffffff50"; rc.fillRect(x, 0, 1, h); if (x - px < 30) continue; px = x; rc.fillStyle = "#dfe8f2"; rc.fillText(n, x + 6, 13); } }
    rc.restore();
  }
  if (now() > a && now() < b) { rc.fillStyle = "#e5342f"; rc.fillRect(X(now()) - 0.5, 0, 1.5, h); }
  const x = Math.min(w - 2, Math.max(1, X(S.t))); rc.fillStyle = "#fff"; rc.fillRect(x - 1, 0, 2.5, h); rc.beginPath(); rc.arc(x, h - 6, 6, 0, 7); rc.fill();
  rb.setAttribute("aria-valuenow", Math.round(k.x(S.t) * 100)); rb.setAttribute("aria-valuetext", `${day(S.t)} ${hm(S.t)}`);
}
const seek = (t) => { S.playing = false; S.live = Math.abs(t - now()) < 4 * MIN; S.t = t; hold = 0; dirty = true; };
const drag = (e) => { const r = rb.getBoundingClientRect(); seek(ruler().t((e.clientX - r.left) / r.width)); };
rb.onpointerdown = (e) => { rb.setPointerCapture(e.pointerId); drag(e); rb.onpointermove = drag; }; rb.onpointerup = rb.onpointercancel = () => (rb.onpointermove = null);
rb.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); seek(S.t + d * (isRadar() ? 5 * MIN : HOUR)); } };
$("play").onclick = () => { S.playing = !S.playing; S.loop = false; const [a, b] = range(); if (S.playing && S.t > b - 2 * MIN) S.t = a; hold = 0; dirty = true; };
$("live").onclick = () => { S.playing = false; S.live = true; dirty = true; };

function dial(v, max, col, label, dir) {
  const r = 16, c = 2 * Math.PI * r, f = Math.min(1, v / max) * 0.75;
  return `<svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="${r}" fill="none" stroke="#ffffff1f" stroke-width="3" stroke-dasharray="${c * 0.75} ${c}" transform="rotate(135 22 22)"/><circle cx="22" cy="22" r="${r}" fill="none" stroke="${col}" stroke-width="3.500" stroke-dasharray="${c * f} ${c}" transform="rotate(135 22 22)"/>${dir == null ? "" : `<path d="M22 -1 26 6 18 6z" fill="#fff" transform="rotate(${dir + 180} 22 22)"/>`}<text x="22" y="27" text-anchor="middle" fill="#fff" font-family="Barlow Semi" font-weight="600" font-size="15">${label}</text></svg>`;
}
function strip() {
  const el = $("strip");
  if (S.layer === "aurora") {
    el.hidden = !S.au; if (!S.au) return; let d = "";
    el.innerHTML = S.au.kp.filter((q) => q.t > now() - 3 * HOUR).map((q) => { const n = day(q.t), nw = n !== d; d = n; return `<button class="${nw ? "day" : ""}" tabindex="-1">${n}<b>${hm(q.t)}</b>${dial(q.kp, 9, q.kp >= 5 ? "#ff6fae" : q.kp >= 4 ? "#ffd34d" : "#3ddc84", q.kp.toFixed(1))}</button>`; }).join(""); return;
  }
  el.hidden = S.layer === "rivers" || embed || S.layer === "lightning" || !hourly(); if (el.hidden) return;
  const [, b] = range(); let d = "";
  el.innerHTML = hourly().filter((q) => q.t > now() - HOUR && q.t < b && q.temp !== null).map((q) => {
    const n = day(q.t), nw = n !== d; d = n; const g = q.gust * MPH;
    const art = S.layer === "cover" ? dial(Math.log1p(q.cm), 4.6, css("cover", q.cm), q.cm >= 0.5 && q.cm < 1 ? "<1" : Math.round(q.cm)) : S.layer === "wind" ? dial(g, 80, css("gust", g), Math.round(g), q.dir) : S.layer === "temp" ? dial(q.temp + 10, 40, css("temp", q.temp), Math.round(q.temp) + "°") : S.layer === "cloud" ? dial(q.cloud, 100, "#b9c8d8", Math.round(q.cloud)) : dial(Math.log1p(q.rain * 3), 3.4, q.snow > 0 ? "#f08fd0" : "#3da5ff", q.rain >= 0.1 ? q.rain.toFixed(1) : "0");
    return `<button data-t="${q.t}" class="${nw ? "day" : ""}">${n}<b>${hm(q.t)}</b>${art}</button>`; }).join("");
  lastClock = ""; stripAt = 0;
}
$("strip").onclick = (e) => { const b = e.target.closest("[data-t]"); if (b) seek(Math.max(+b.dataset.t, now())); };

// ---------- rain at one place, minute by minute ----------
const rainAt = (f, u, v) => { let s = 0; for (const [x, y] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) s += decRain(sample(f.data, f.w, f.h, u + x / f.w, v + y / f.h)); return s / 5; };
let memo = {};
function series() {
  const l = wx.frames.at(-1); if (!l) return [];
  const d = wx.drift(), k = [S.place.lat, S.place.lon, l.t, wx.frames.length, d?.key].join(); if (memo.k === k) return memo.v;
  const [u, v] = radarUV(S.place.lon, S.place.lat), out = [];
  if (sample(l.data, l.w, l.h, u, v) >= 0.9) {
    for (const f of wx.frames) out.push({ t: f.t, r: rainAt(f, u, v) });
    if (d) { const [x, y] = flowAt(d, u, v); for (let m = 5; m <= 105; m += 5) out.push({ t: l.t + m * MIN, r: rainAt(l, u - (x * m) / 15 / RADAR.w, v - (y * m) / 15 / RADAR.h) }); }
  }
  memo = { k, v: out }; return out;
}
function soon() {
  if (S.layer === "rivers") { const h = rivers.panel(S.place, esc, hm, day); if ($("soon")._h !== h) { $("soon").innerHTML = h; $("soon")._h = h; } return; }
  $("soon")._h = null;
  if (S.layer === "cover") { const q = S.cov?.findLast((x) => x.t <= now()), top = S.cov?.filter((x) => x.t > now() && x.t < range()[1]).sort((a, b) => b.cm - a.cm)[0], n = q?.cm >= 0.5;
    $("soon").innerHTML = `<p>${!q ? (S.covErr ? "Snow depth is unavailable for this place" : "Loading snow depth") : (n ? `About ${cms(q.cm)} of snow lying here now` : "No snow lying here now") + (top && top.cm >= 0.5 && top.cm > q.cm + 0.5 ? `, up to ${cms(top.cm)} by ${day(top.t)} ${hm(top.t)}` : "")}</p>`; return; }
  const el = $("soon"), n = now(), s = series().filter((q) => q.t > n - 6 * MIN), type = precipType(at("wet", S.place, n) ?? 0), snowy = type === "snow" || type === "wet snow", w = type, W1 = w[0].toUpperCase() + w.slice(1);
  if (!wx.frames.length) { el.innerHTML = `<p>${wx.errors.radar ? "Radar is unavailable right now" : "Loading radar"}</p>`; return; }
  if (!series().length) { el.innerHTML = "<p>This place is outside UK radar range</p>"; return; }
  if (s.length < 3) { el.innerHTML = "<p>Working out how the rain is moving</p>"; return; }
  const end = Math.round((s.at(-1).t - n) / MIN), mins = (t) => Math.max(5, Math.round((t - n) / (5 * MIN)) * 5), wet = (q) => q.r >= 0.1; let m;
  if (wet(s[0])) { const i = s.findIndex((q, j) => !wet(q) && !(s[j + 1] && wet(s[j + 1]))); m = i < 0 ? `${W1} for at least the next ${Math.floor(end / 5) * 5} minutes` : `${W1} easing off in about ${mins(s[i].t)} minutes`; }
  else { const i = s.findIndex(wet); m = i < 0 ? `No ${w} heading here in the next ${Math.floor(end / 5) * 5} minutes` : `${w !== "rain" ? W1 : rainWord(Math.max(...s.slice(i, i + 4).map((q) => q.r))).replace(/^./, (c) => c.toUpperCase())} may arrive in about ${mins(s[i].t)} minutes`; }
  const bw = 300 / s.length, any = s.some(wet);
  el.innerHTML = `<p>${m}</p>` + (any ? `<svg viewBox="0 0 300 46" preserveAspectRatio="none" role="img" aria-label="Rain over the next ${end} minutes"><path d="M0 45.500H300" stroke="#ffffff40"/>${s.map((q, i) => { const y = Math.min(44, Math.log1p(q.r * 3) * 13); return wet(q) ? `<rect x="${i * bw + 1}" y="${45 - y}" width="${bw - 2}" height="${y}" fill="${snowy ? "#f08fd0" : "#3da5ff"}"/>` : ""; }).join("")}</svg>` : "");
}

// ---------- panel ----------
function placeCard() {
  const p = S.place, home = km(p, HOME) < 1.5 && S.st, q = S.fc?.findLast((x) => x.t <= now()); let h = `<h2>${esc(p.name)}</h2>`;
  if (home) h += `<div class="big"><b>${S.st.temp_c.toFixed(1)}°</b><span>${esc(S.st.sky || "")}</span></div><p>Station reading ${hm(Date.parse(S.st.updated))}. Feels ${S.st.feels_like_c.toFixed(1)}°, gusts ${Math.round(S.st.gust_mph)} mph</p>`;
  else if (q && q.temp != null) h += `<div class="big"><b>${Math.round(q.temp)}°</b><span>forecast for now</span></div><p>Gusts ${Math.round(q.gust * MPH)} mph, cloud ${Math.round(q.cloud)}%</p>`;
  else h += `<p>${S.fcErr ? "Forecast unavailable for this place" : "Loading forecast"}</p>`;
  $("place").innerHTML = h;
}
let scan = {};
function heaviest() { // strongest radar echo over Britain and Ireland, with the nearest named place
  const f = wx.frames.at(-1), wet = wx.pair("wet", now()); if (!f) return null; const k = f.t + (wet ? "w" : ""); if (scan.k === k) return scan.v;
  const near = PLACES.filter(isUK).map((p) => { const [u, v] = radarUV(p.lon, p.lat), [a, b] = modelUV(p.lon, p.lat); let r = 0; const x = Math.round(u * f.w), y = Math.round(v * f.h);
    for (let j = -12; j <= 12; j += 2) for (let i = -12; i <= 12; i += 2) { const c = f.data[(y + j) * f.w + x + i]; if (c > r) r = c; }
    return { p, r: decRain(r), s: wet ? dec("frac", sample(wet.a.data, wet.a.w, wet.a.h, a, b)) : 0 }; });
  const top = (l) => l.sort((a, b) => b.r - a.r)[0];
  scan = { k, v: { rain: top(near.filter((q) => q.s < TYPES.wetSnow)), snow: top(near.filter((q) => q.s >= TYPES.wetSnow)) } }; return scan.v;
}
function news() {
  const out = [], go = (l, p) => `data-l="${l}"${p ? ` data-p="${p.lat},${p.lon}"` : ""}`, add = (k, s, a) => out.push(`<li><button ${a}><b>${k}</b><span>${s}</span></button></li>`);
  if (S.warn) out.push(`<li><a class="${S.warn.items.length ? "hot" : ""}" href="https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings" target="_blank" rel="noopener"><b>Warnings</b><span>${S.warn.items.length ? esc(S.warn.items[0].title) + (S.warn.items.length > 1 ? ` and ${S.warn.items.length - 1} more` : "") : "None from the Met Office for Tayside, Fife and Central"}</span></a></li>`);
  else if (S.warnErr) out.push('<li><a href="https://weather.metoffice.gov.uk/warnings-and-advice/uk-warnings" target="_blank" rel="noopener"><b>Warnings</b><span>Feed unavailable. Check the Met Office site</span></a></li>');
  if (rivers.floods) { const f = rivers.floods, w = summary(f), bad = [...(f.sepa || []), ...(f.ea || [])].some((x) => x.sev > 1); out.push(`<li><button class="${bad ? "hot" : ""}" ${go("rivers")}><b>Flooding</b><span>${esc(w)}</span></button></li>`); }
  const g = PLACES.filter((p) => isUK(p)).map((p) => [at("gust", p, now()), p]).filter((x) => x[0] != null).sort((a, b) => b[0] - a[0])[0];
  if (g) add("Wind", `Strongest gusts about ${Math.round(g[0] * MPH)} mph, ${g[1].name}`, go("wind", g[1]));
  const h = heaviest();
  if (h?.rain) add("Rain", h.rain.r < 0.2 ? "Mostly dry around UK towns" : `${rainWord(h.rain.r).replace(/^./, (c) => c.toUpperCase())} near ${h.rain.p.name}, ${h.rain.r < 10 ? h.rain.r.toFixed(1) : Math.round(h.rain.r)} mm/h`, go("rain", h.rain.p));
  if (h?.snow?.r >= 0.1) add("Snow", `Falling near ${h.snow.p.name}`, go("rain", h.snow.p));
  if (S.st?.lightning_count_1h > 0) add("Lightning", `${S.st.lightning_count_1h} strikes detected by the Fintry sensor in the last hour`, go("lightning"));
  if (S.au) { const m = Math.max(...S.au.kp.filter((q) => q.t > now() - 3 * HOUR && q.t < now() + 24 * HOUR).map((q) => q.kp)); add("Aurora", m >= 6 ? `Good chance if skies clear, Kp up to ${m.toFixed(1)}` : m >= 5 ? `Possible low in the north, Kp up to ${m.toFixed(1)}` : `Unlikely tonight, Kp up to ${m.toFixed(1)}`, go("aurora")); }
  const html = out.join(""); if ($("news")._h !== html) { $("news").innerHTML = html; $("news")._h = html; }
}
$("news").onclick = (e) => { const b = e.target.closest("[data-l]"); if (!b) return; setLayer(b.dataset.l); if (b.dataset.p) { const [lat, lon] = b.dataset.p.split(",").map(Number); map.flyTo({ center: [lon, lat], zoom: 7, duration: calm ? 0 : 1400 }); } };
function key() {
  if (S.layer === "rivers") { const h = rivers.key(); if ($("key")._h !== h) { $("key").innerHTML = h; $("key")._h = h; } return; }
  $("key")._h = null;
  const L = S.layer, bar = (k) => { const l = legend(k); return `${{ gust: "Gusts, mph", temp: "Temperature, °C", cover: "Snow on the ground, cm" }[k]}<i style="background:${l.grad}"></i><div class="t">${l.stops.map((v) => `<span>${v}</span>`).join("")}</div>`; };
  const row = (n, g) => `<div class="r"><span>${n}</span><i style="background:linear-gradient(90deg,${g})"></i></div>`;
  $("key").innerHTML = L === "wind" ? bar("gust") : L === "temp" ? bar("temp") : L === "cover" ? bar("cover") + "<p>Worked out by the forecast, not measured. Less certain after the first two days.</p>" : L === "cloud" ? row("Cloud", "#1d232c,#cedae8") + row("Fog", "#fac76b,#fac76b") : L === "aurora" ? "Chance of aurora overhead" + `<i style="background:linear-gradient(90deg,#14502f,#28e178,#f05fc8)"></i><div class="t"><span>5%</span><span>30%</span><span>60%+</span></div>`
    : L === "lightning" ? row("Flash", "#ffe98a,#d33") + "<p>Newest flashes are brightest. Rain radar is shown faintly behind.</p>" : row("Rain", "#295cb8,#218cfa,#5cdbff,#ffe659,#ff6b1a") + row("Sleet", "#0d7a45,#66ff8c") + row("Wet snow", "#6b33c7,#cca3ff") + row("Snow", "#db339e,#ffd6f2") + "<p>Beyond UK radar range, the map shows forecast rain.</p>";
}
const problems = () => { const e = []; if (wx.errors.radar && !wx.frames.length) e.push("Met Office radar isn't loading."); if (wx.errors.model) e.push("The forecast maps aren't loading."); $("note").textContent = e.length ? e.join(" ") + " Trying again shortly." : ""; };
let timer; function later() { clearTimeout(timer); timer = setTimeout(() => { news(); soon(); placeCard(); problems(); }, 120); }

function setLayer(l) {
  S.layer = l; S.live = true; S.playing = false; hold = 0; layer.scene = null; dirty = true; grid = null; tx.clearRect(0, 0, tr.width, tr.height);
  for (const b of $("tabs").children) b.setAttribute("aria-selected", b.dataset.l === l);
  if (map.getLayer("weather")) map.moveLayer("weather", l === "cover" ? "sea" : "minor"); // the sea hides anything past the coast
  if (l === "cover") loadCover();
  rivers.show(l === "rivers"); $("key").classList.toggle("wide", l === "rivers"); document.body.dataset.layer = l; soon();
  history.replaceState(null, "", "#" + l); document.querySelector(".full").href = "./#" + l; key(); strip(); lastClock = "";
}
$("tabs").innerHTML = LAYERS.map(([k, n]) => `<button role="tab" data-l="${k}">${n}</button>`).join("");
$("tabs").onclick = (e) => { const l = e.target.dataset.l; if (!l) return; if (embed && l !== S.layer) frameFor(l); setLayer(l); e.target.scrollIntoView({ inline: "center", block: "nearest" }); };
// Home page map: snow mostly lies in the Highlands, so show Scotland for it and go back to Fintry for the radar
function frameFor(l) { const o = { duration: calm ? 0 : 1000 }; if (l === "cover") map.fitBounds([[-6.4, 55.7], [-1.8, 58.7]], o); else map.flyTo({ center: [HOME.lon, HOME.lat], zoom: small ? 7 : 7.8, ...o }); }

$("key").onclick = (e) => { if (e.target.id !== "risk") return; rivers.setRisk(!rivers.risk); key(); if (rivers.risk && map.getZoom() < RISK_ZOOM) { const c = rivers.focus || S.place; map.flyTo({ center: [c.lon, c.lat], zoom: RISK_ZOOM + 0.6, duration: calm ? 0 : 1800 }); } };

async function loadCover(again) {
  const p = S.place; if (S.cov && !again) return;
  try { const c = await pointCover(p); if (S.place === p) { S.cov = c; S.covErr = false; } } catch { if (S.place === p) S.covErr = true; }
  if (S.layer === "cover") { dirty = true; soon(); strip(); }
}
async function choose(p, fly = true) {
  rivers.sel = null;
  S.place = p; S.fc = null; S.fcErr = false; S.cov = null; S.covErr = false; if (S.layer === "cover") loadCover(); if (!embed) store.set("place", p); pin.setLngLat([p.lon, p.lat]); if (fly) map.flyTo({ center: [p.lon, p.lat], zoom: Math.max(map.getZoom(), 7.5), duration: calm ? 0 : 1400 });
  dirty = true; placeCard(); soon(); strip();
  try { const f = await pointForecast(p); if (S.place === p) S.fc = f; } catch { if (S.place === p) S.fcErr = true; }
  dirty = true; placeCard(); strip();
}
let qt; const hits = $("hits");
const pick = (r) => { hits.innerHTML = ""; $("q").value = ""; $("q").blur(); choose({ name: r.name, lat: r.lat, lon: r.lon }); };
$("q").oninput = () => { clearTimeout(qt); const q = $("q").value.trim(); if (q.length < 2) { hits.innerHTML = ""; return; } qt = setTimeout(async () => {
  const list = "fintry dundee".includes(q.toLowerCase().replace(",", "")) ? [{ ...HOME, sub: "Your weather station" }] : [];
  try { list.push(...await search(q)); } catch { hits.innerHTML = "<li><button disabled>Search isn't available. Tap the map instead</button></li>"; return; }
  if ($("q").value.trim() !== q) return; hits._l = list; hits.innerHTML = list.length ? list.slice(0, 6).map((r, i) => `<li><button data-i="${i}">${esc(r.name)}<small>${esc(r.sub)}</small></button></li>`).join("") : "<li><button disabled>No matching place</button></li>"; }, 220); };
hits.onclick = (e) => { const b = e.target.closest("[data-i]"); if (b) pick(hits._l[b.dataset.i]); };
$("q").onkeydown = (e) => { if (e.key === "Enter" && hits._l?.length && hits.innerHTML) pick(hits._l[0]); if (e.key === "Escape") hits.innerHTML = ""; };

// ---------- start, then keep it fresh ----------
const feeds = { floods: () => rivers.loadFloods(), station: async () => { S.st = await station().catch(() => null); }, warn: async () => { try { S.warn = await warnings(); S.warnErr = false; } catch { S.warn = null; S.warnErr = true; } }, aurora: async () => { try { S.au = await aurora(); if (S.layer === "aurora") strip(); } catch {} } };
const every = (ms, fn) => setInterval(() => { if (!document.hidden && !away) fn(); }, ms), run = (k) => feeds[k]().then(() => { dirty = true; later(); });
const h0 = location.hash.slice(1).split("-"); setLayer(LAYERS.some((l) => l[0] === h0[0]) ? h0[0] : "rain");
$("tabs").querySelector("[aria-selected=true]")?.scrollIntoView({ inline: "center", block: "nearest" });
// The compact map only needs the station reading. It rests while scrolled out of view.
const used = embed ? ["station"] : Object.keys(feeds);
if (embed) {
  new IntersectionObserver(([e]) => { away = !e.isIntersecting; dirty = true; }).observe($("map"));
  addEventListener("message", (e) => { const p = e.source === parent && e.data?.fly; if (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) map.flyTo({ center: [p[1], p[0]], duration: calm ? 0 : 1200 }); });
}
used.forEach(run); choose(S.place, false); requestAnimationFrame(frame);
wx.loadRun().then(() => { if (h0[1] === "forecast" && S.layer === "rain") seek(radarPart()[1] + HOUR); strip(); }); // old links to the forecast still work
wx.loadRadar().then(() => { if (!calm && isRadar() && S.live) { S.t = range()[0]; S.playing = S.loop = true; } });
every(2 * MIN, () => wx.loadRadar()); every(3 * MIN, () => run("station")); every(10 * MIN, () => { wx.loadRun().then(strip); for (const k of used) if (k !== "station") run(k); if (S.layer === "rivers") rivers.loadGauges(); }); every(30 * MIN, () => pointForecast(S.place).then((f) => { S.fc = f; strip(); dirty = true; if (S.layer === "cover") loadCover(true); else S.cov = null; }).catch(() => {})); every(MIN, () => { if (S.live) dirty = true; later(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) { wx.loadRadar(); wx.loadRun(); run("station"); if (!embed) run("floods"); if (S.layer === "rivers") rivers.loadGauges(); } });
if (location.hostname === "localhost") window.__wx = { S, wx, map, layer, rivers }; // for testing only
