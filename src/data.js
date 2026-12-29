import { HOME } from "./places.js";
import { snowCm } from "./encode.js";
import { plan, coverPlan, bracket, dayEnd } from "./longrange.js";
export const HOUR = 3600e3, MIN = 60e3;
let seq = 0;
class Remote {
  constructor() { this.w = new Worker(new URL("./worker.js?v=" + BUILD, import.meta.url), { type: "module" }); this.p = new Map(); this.w.onmessage = ({ data: d }) => { const q = this.p.get(d.id); this.p.delete(d.id); d.err ? q[1](new Error(d.err)) : q[0](d.r); }; }
  call(fn, arg) { return new Promise((a, b) => { const id = ++seq; this.p.set(id, [a, b]); this.w.postMessage({ id, fn, arg }); }); }
}
const wModel = new Remote(), wRadar = new Remote(), wFlow = new Remote();
export const small = matchMedia("(max-width: 760px)").matches;
export const embed = new URLSearchParams(location.search).has("embed"); // the compact map on the station home page
const ST = small ? 2 : 1, CAP = small ? 16e6 : 180e6; // bytes of forecast kept in memory
const DAYS = 5; // how many days after today the forecast runs to
const iso = (t) => new Date(t).toISOString();
const path = (ref, t) => { const r = iso(ref), v = iso(t); return `${r.slice(0, 10).replaceAll("-", "/")}/${r.slice(11, 13)}${r.slice(14, 16)}Z/${v.slice(0, 13)}${v.slice(14, 16)}.om`; };

export class Weather {
  constructor(onChange) { this.on = onChange; this.fields = new Map(); this.flows = new Map(); this.frames = []; this.run = null; this.errors = {}; }

  // ---- forecast model ----
  async loadRun() {
    try {
      const r = await wModel.call("run");
      const far = r.far ?? this.run?.far ?? null, cov = r.cover ?? this.run?.cov ?? null, id = [r.ref, far?.ref, cov?.ref].join("/"); // if ECMWF fails, HARMONIE still works alone
      if (id !== this.run?.id) { (this.drop ??= []).push(...this.fields.values()); this.fields.clear(); for (const k of [...this.flows.keys()]) if (k[0] === "m") this.flows.delete(k); }
      const end = dayEnd(Date.now(), DAYS), p = plan(r.times.slice(1), far?.times ?? [], end), z = p.steps.length - 1;
      this.run = { id, ref: r.ref, far, cov, cover: coverPlan(r.times.slice(1), cov?.times ?? [], end), ...p, by3: p.steps.filter((s, i) => i === 0 || i === z || s.t % (3 * HOUR) === 0) };
      delete this.errors.model;
    } catch (e) { this.errors.model = e.message; }
    this.on();
  }
  field(kind, step) { // returns the grid if it is ready, otherwise starts the download
    const t = step.t, k = kind + t; let f = this.fields.get(k);
    if (f) { if (f.ready) { this.fields.delete(k); this.fields.set(k, f); return f; } if (!f.failed || Date.now() - f.failed < 20e3) return null; }
    f = { kind, t }; this.fields.set(k, f);
    const R = this.run, id = R.id, lying = kind === "cover" && step.far, ref = !step.far ? R.ref : lying ? R.cov.ref : R.far.ref;
    wModel.call("model", { kind, st: ST, hours: step.hours, isFar: step.far, path: path(ref, t), ...(lying && { near0: path(R.ref, R.cover.base), cover0: path(R.cov.ref, R.cover.base) }) })
      .then((g) => { if (id !== this.run.id) return; Object.assign(f, g, { ready: true }); delete f.failed; delete this.errors.model; this.trim(); this.on(); })
      .catch((e) => { if (id !== this.run.id) return; f.failed = Date.now(); this.errors.model = e.message; this.on(); });
    return null;
  }
  trim() { let n = 0; for (const f of this.fields.values()) n += f.data?.length || 0; for (const [k, f] of this.fields) { if (n <= CAP) break; if (f.ready) { n -= f.data.length; this.fields.delete(k); (this.drop ??= []).push(f); } } }
  pair(kind, t, step = HOUR) { // the two grids either side of time t
    if (!this.run) return null;
    const s = this.around(kind, t, step), A = this.field(kind, s.a), B = this.field(kind, s.b);
    if (!A || !B) return null;
    return { a: A, b: B, mix: A === B ? 0 : s.mix };
  }
  list(kind, step) { return kind === "cover" ? this.run.cover.steps : step === HOUR ? this.run.steps : this.run.by3; }
  around(kind, t, step = HOUR) { return bracket(this.list(kind, step), t, kind === "rain" || kind === "snow" ? "mid" : "t"); }
  ahead(kind, t, n, step = HOUR) { // start downloading the next n grids
    const l = this.list(kind, step), i = this.around(kind, t, step).i;
    for (const s of l.slice(i + 1, i + 1 + n)) this.field(kind, s);
  }
  modelFlow(p) {
    if (p.a === p.b || p.a.w !== p.b.w) return null; // where the two forecasts meet, one fades into the other
    const k = "m" + p.a.t; let f = this.flows.get(k);
    if (!f) { f = {}; this.flows.set(k, f); wFlow.call("flow", { a: p.a.data, b: p.b.data, w: p.a.w, h: p.a.h, ...(p.b.t - p.a.t > HOUR ? { d: 2, s: 18 } : { d: p.a.w / 304, s: 12 }) }).then((r) => { Object.assign(f, r, { ready: true }); this.on(); }).catch(() => {}); }
    return f.ready ? f : null;
  }

  // ---- radar ----
  loadRadar() { return (this.busy ??= this.fetchRadar().finally(() => { this.busy = null; })); }
  async fetchRadar() {
    try {
      const now = Date.now(), list = (await wRadar.call("radarList", { from: now - 3 * HOUR - 10 * MIN })).slice(embed ? (small ? -5 : -9) : small ? -9 : -13);
      if (!list.length) throw new Error("no recent radar pictures");
      this.expected = list.length;
      const keep = new Set(list.map((l) => l.t));
      for (const f of this.frames) if (!keep.has(f.t)) (this.drop ??= []).push(f, f.mask);
      this.frames = this.frames.filter((f) => keep.has(f.t));
      // Newest first, so the live picture appears straight away.
      const todo = list.reverse().filter((l) => !this.frames.some((f) => f.t === l.t));
      const one = async (l) => { try { const g = await wRadar.call("radar", { key: l.key }); this.frames.push({ ...g, t: l.t }); this.frames.sort((a, b) => a.t - b.t); this.linkFlows(); this.on("radar"); } catch (e) { if (!this.frames.length) this.errors.radar = e.message; } };
      if (todo.length) await one(todo.shift());
      const run = async () => { while (todo.length) await one(todo.shift()); };
      await Promise.all([run(), run(), run()]);
      if (this.frames.length) delete this.errors.radar;
    } catch (e) { this.errors.radar = e.message; }
    this.on("radar");
  }
  linkFlows() {
    for (let i = this.frames.length - 1; i > 0; i--) {
      const a = this.frames[i - 1], b = this.frames[i], k = "r" + a.t + "_" + b.t;
      if (this.flows.has(k)) continue;
      const f = {}; this.flows.set(k, f);
      wFlow.call("flow", { a: a.data, b: b.data, w: a.w, h: a.h, d: 8, s: Math.min(12, Math.round(5 * (b.t - a.t) / (15 * MIN))) }).then((r) => { Object.assign(f, r, { ready: true, dt: b.t - a.t }); this.on("radar"); }).catch(() => {});
    }
  }
  radarFlow(a, b) { const f = this.flows.get("r" + a.t + "_" + b.t); return f?.ready ? f : null; }
  drift() { // average movement over the last hour, used to carry the latest picture forward
    const fs = []; for (let i = this.frames.length - 1; i > 0 && fs.length < 4; i--) { const f = this.radarFlow(this.frames[i - 1], this.frames[i]); if (f) fs.push(f); }
    if (!fs.length) return null;
    const key = fs.map((f) => f.dt).join() + fs.length + this.frames.at(-1).t;
    if (this._drift?.key === key) return this._drift;
    const data = new Float32Array(fs[0].data.length); let W = 0;
    fs.forEach((f, i) => { const w = 0.7 ** i; W += w; for (let k = 0; k < data.length; k++) data[k] += f.data[k] * w * ((15 * MIN) / f.dt); });
    for (let k = 0; k < data.length; k++) data[k] /= W;
    return (this._drift = { data, w: fs[0].w, h: fs[0].h, key, ready: true });
  }
}

// ---- small feeds ----
const json = async (u, o) => { const r = await fetch(u, o); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
const HA = "https://leeb9972.github.io/fintry-weather/";
export const station = async () => { const s = await json(HA + "station.json?t=" + Math.floor(Date.now() / MIN), { cache: "no-store" }); return s.online !== false && Date.now() - Date.parse(s.updated) < 90 * MIN ? s : null; };
export async function warnings() {
  const r = await fetch(HA + "met-office-warnings.xml?t=" + Math.floor(Date.now() / (5 * MIN))); if (!r.ok) throw new Error(r.status);
  const x = new DOMParser().parseFromString(await r.text(), "text/xml"), at = Date.parse(x.documentElement.getAttribute("data-fetched-at"));
  if (!(Date.now() - at < 4 * HOUR)) throw new Error("stale");
  return { at, items: [...x.querySelectorAll("item")].map((i) => ({ title: i.querySelector("title")?.textContent.trim() || "Weather warning", link: i.querySelector("link")?.textContent.trim() || "" })) };
}
export async function pointForecast(p) {
  const f = async (m) => json(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}&hourly=temperature_2m,precipitation,snowfall,wind_gusts_10m,wind_direction_10m,cloud_cover&models=${m}&timeformat=unixtime&wind_speed_unit=ms&forecast_days=7&timezone=GMT`);
  const h = (await f("dmi_seamless")).hourly;
  return h.time.map((t, i) => ({ t: t * 1000, temp: h.temperature_2m[i], rain: h.precipitation[i], snow: h.snowfall[i], gust: h.wind_gusts_10m[i], dir: h.wind_direction_10m[i], cloud: h.cloud_cover[i] }));
}
export async function pointCover(p) { // lying snow at one place, joined the same way as the map
  const j = await json(`https://api.open-meteo.com/v1/forecast?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}&hourly=snow_depth,snow_depth_water_equivalent&models=dmi_harmonie_arome_europe,ecmwf_ifs025&timeformat=unixtime&forecast_days=7&timezone=GMT`);
  const h = j.hourly, a = h.snow_depth_water_equivalent_dmi_harmonie_arome_europe, e = h.snow_depth_ecmwf_ifs025, n = a.findLastIndex((v) => v != null);
  if (n < 0) throw new Error("no snow depth");
  return h.time.map((t, i) => ({ t: t * 1000, cm: i <= n ? (a[i] == null ? null : snowCm(a[i])) : e[i] == null || e[n] == null ? null : Math.max(0, snowCm(a[n]) + (e[i] - e[n]) * 100) })).filter((q) => q.cm != null);
}
export async function aurora() {
  const [o, k] = await Promise.all([json("https://services.swpc.noaa.gov/json/ovation_aurora_latest.json"), json("https://services.swpc.noaa.gov/products/noaa-planetary-k-index-forecast.json")]);
  const data = new Uint8Array(361 * 181); // column 0 = 180 degrees west, row 0 = south pole
  for (const [lon, lat, v] of o.coordinates) { const x = (lon + 180) % 360, b = 1 + Math.round(2.54 * v); data[(lat + 90) * 361 + x] = b; if (x === 0) data[(lat + 90) * 361 + 360] = b; }
  return { data, w: 361, h: 181, t: Date.parse(o["Forecast Time"]), kp: k.map((r) => ({ t: Date.parse(r.time_tag + "Z"), kp: +r.kp, seen: r.observed === "observed" })) };
}
export const search = async (q) => ((await json(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en`)).results || [])
  .filter((r) => ["GB", "IE", "IM", "JE", "GG", "NO", "NL", "BE", "DK", "FR", "DE", "FO"].includes(r.country_code)).sort((a, b) => (b.country_code === "GB") - (a.country_code === "GB"))
  .map((r) => ({ name: r.name, sub: [r.admin2, r.admin1 || r.country].filter(Boolean).join(", "), lat: r.latitude, lon: r.longitude }));
export { HOME };
