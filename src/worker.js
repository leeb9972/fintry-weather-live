// Downloads and decodes the raw feeds away from the page, so the map never stutters.
import { OmFileReader, OmDataType } from "@openmeteo/file-reader";
import { File as H5File } from "jsfive";
import { MODEL } from "./geo.js";
import { enc, encRain, encCover, snowCm, sample, wetBulb } from "./encode.js";
import { shrink, flow } from "./flow.js";
import { rangeMask } from "./mask.js";
import { regridder, POINTS, COARSE, CELL, regridCoarse } from "./longrange.js";

const BASE = "https://openmeteo.s3.amazonaws.com/data_spatial/", NEAR = "dmi_harmonie_arome_europe/", FAR = "ecmwf_ifs/", COVER = "ecmwf_ifs025/";
const RADAR = "https://met-office-radar-obs-data.s3.eu-west-2.amazonaws.com/";
const BS = 384 * 1024;

async function get(url, opt, tries = 3) {
  for (let i = 1; ; i++) {
    try { const r = await fetch(url, opt); if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { status: r.status }); return r; }
    catch (e) { if (i >= tries || (e.status >= 400 && e.status < 500)) throw e; await new Promise((k) => setTimeout(k, 500 * i)); }
  }
}
// Reads a remote file in large blocks. The stock reader makes dozens of tiny requests, which is slow over the internet.
class Blocks {
  constructor(url) { this.url = url; this.map = new Map(); }
  count() { return (this.size ??= get(this.url, { method: "HEAD" }).then((r) => Number(r.headers.get("content-length")))); }
  block(i, size) {
    let p = this.map.get(i);
    if (!p) {
      p = get(this.url, { headers: { Range: `bytes=${i * BS}-${Math.min(size, (i + 1) * BS) - 1}` } }).then((r) => r.arrayBuffer()).then((b) => new Uint8Array(b));
      p.catch(() => this.map.delete(i)); this.map.set(i, p);
    }
    return p;
  }
  async getBytes(o, n) {
    o = Number(o); n = Number(n);
    const size = await this.count(), a = Math.floor(o / BS), z = Math.floor((o + n - 1) / BS), out = new Uint8Array(n);
    const bs = await Promise.all(Array.from({ length: z - a + 1 }, (_, k) => this.block(a + k, size)));
    let w = 0;
    bs.forEach((b, k) => { const s = Math.max(o - (a + k) * BS, 0), e = Math.min(o + n - (a + k) * BS, b.length); out.set(b.subarray(s, e), w); w += e - s; });
    return out;
  }
  async collectPrefetchTasks(o, n) { return [() => this.getBytes(o, n)]; }
  async close() {}
}
const files = new Map();
function open(url) {
  let f = files.get(url);
  if (!f) {
    const b = new Blocks(url);
    f = { b, r: OmFileReader.create(b) }; f.r.catch(() => files.delete(url)); files.set(url, f);
    if (files.size > 5) files.delete(files.keys().next().value);
  }
  return f;
}
async function field(url, name) {
  const r = await open(url).r, c = await r.getChildByName(name);
  if (!c) throw new Error("missing " + name);
  return c.read({ type: OmDataType.FloatArray, ranges: [{ start: MODEL.y0, end: MODEL.y1 }, { start: MODEL.x0, end: MODEL.x1 }] });
}
function pack(src, st, fn) {
  const w = MODEL.w / st, h = MODEL.h / st, o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o[y * w + x] = fn((y * st + (st >> 1)) * MODEL.w + x * st + (st >> 1));
  return { data: o, w, h };
}
function blur(a, w, h, r) {
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = -r; x < w; x++) { if (x + r < w) s += a[y * w + x + r]; if (x - r - 1 >= 0) s -= a[y * w + x - r - 1]; if (x >= 0) t[y * w + x] = s; } }
  for (let x = 0; x < w; x++) { let s = 0; for (let y = -r; y < h; y++) { if (y + r < h) s += t[(y + r) * w + x]; if (y - r - 1 >= 0) s -= t[(y - r - 1) * w + x]; if (y >= 0) o[y * w + x] = s; } }
  return o;
}

const latest = async (dir) => { const j = await (await get(BASE + dir + "latest.json", { cache: "no-store" })).json(); return { ref: Date.parse(j.reference_time), times: j.valid_times.map((t) => Date.parse(t)) }; };
let grid;
async function farField(url, name) { // one ECMWF field, moved onto the HARMONIE grid
  const r = await open(url).r, c = await r.getChildByName(name);
  if (!c) throw new Error("missing " + name);
  if (Number(c.getDimensions()[1]) !== POINTS) throw new Error("ECMWF grid changed");
  grid ??= regridder();
  return grid.apply(await c.read({ type: OmDataType.FloatArray, ranges: [{ start: 0, end: 1 }, { start: grid.lo, end: grid.hi }] }));
}
async function far(url, kind, hours) {
  const f = (n) => farField(url, n), out = (a, fn) => ({ data: Uint8Array.from(a, fn), w: grid.w, h: grid.h });
  if (kind === "gust") return out(await f("wind_gusts_10m"), (v) => enc("gust", v));
  if (kind === "temp") return out(await f("temperature_2m"), (v) => enc("temp", v));
  if (kind === "cloud") return out(await f("cloud_cover"), (v) => enc("cloud", v));
  if (kind === "vis") return out(await f("visibility"), (v) => enc("vis", v / 1000));
  if (kind === "rain") return out(await f("precipitation"), (v) => encRain(v / hours)); // a total, so share it over its hours
  if (kind === "uv") { const u = out(await f("wind_u_component_10m"), (v) => enc("uv", v)), v = out(await f("wind_v_component_10m"), (q) => enc("uv", q)); return { ...u, data2: v.data }; }
  if (kind === "snow") { const p = await f("precipitation"), s = await f("snowfall_water_equivalent"), bp = blur(p, grid.w, grid.h, 1), bs = blur(s, grid.w, grid.h, 1); return out(bp, (v, i) => enc("frac", v > 0.02 ? bs[i] / v : 0)); }
  throw new Error("unknown field " + kind);
}

const kept = new Map(); // the two starting grids, shared by every later step
function keep(key, make) { let p = kept.get(key); if (!p) { p = make(); p.catch(() => kept.delete(key)); kept.set(key, p); if (kept.size > 2) kept.delete(kept.keys().next().value); } return p; }
async function coarse(url) { // ECMWF snow depth in cm
  const r = await open(url).r, c = await r.getChildByName("snow_depth");
  if (!c) throw new Error("missing snow_depth");
  if (c.getDimensions().map(Number).join() !== "721,1440") throw new Error("ECMWF grid changed");
  return regridCoarse(await c.read({ type: OmDataType.FloatArray, ranges: [{ start: COARSE.y0, end: COARSE.y1 }, { start: COARSE.x0, end: COARSE.x1 }] })).map((m) => m * 100);
}
async function farCover({ path, near0, cover0, st }) { // HARMONIE's last detailed picture, plus the change ECMWF expects since then
  const [h, a, b] = await Promise.all([keep(near0, () => field(BASE + NEAR + near0, "snow_depth_water_equivalent")), keep(cover0, () => coarse(BASE + COVER + cover0)), coarse(BASE + COVER + path)]);
  const d = b.map((v, i) => v - a[i]), w = MODEL.w / CELL, H = MODEL.h / CELL;
  return pack(h, st, (i) => encCover(snowCm(h[i]) + sample(d, w, H, ((i % MODEL.w) + 0.5) / MODEL.w, (Math.floor(i / MODEL.w) + 0.5) / MODEL.h)));
}

const api = {
  async run() { const [near, far, cover] = await Promise.all([latest(NEAR), latest(FAR).catch(() => null), latest(COVER).catch(() => null)]); return { ...near, far, cover }; },
  async model(q) {
    const { path, kind, st, hours, isFar } = q;
    if (isFar && kind === "cover") return farCover(q);
    const url = BASE + (isFar ? FAR : NEAR) + path;
    if (isFar) return far(url, kind, hours);
    if (kind === "gust") { const a = await field(url, "wind_gusts_10m"); return pack(a, st, (i) => enc("gust", a[i])); }
    if (kind === "temp") { const a = await field(url, "temperature_2m"); return pack(a, st, (i) => enc("temp", a[i])); }
    if (kind === "cloud") { const a = await field(url, "cloud_cover"); return pack(a, st, (i) => enc("cloud", a[i])); }
    if (kind === "vis") { const a = await field(url, "visibility"); return pack(a, st, (i) => enc("vis", a[i] / 1000)); }
    if (kind === "cover") { const a = await field(url, "snow_depth_water_equivalent"); return pack(a, st, (i) => encCover(snowCm(a[i]))); }
    if (kind === "rain") { const a = await field(url, "precipitation"); return pack(a, st, (i) => encRain(a[i])); }
    if (kind === "uv") {
      const s = await field(url, "wind_speed_10m"), d = await field(url, "wind_direction_10m"), k = Math.PI / 180;
      const u = pack(s, 4, (i) => enc("uv", -s[i] * Math.sin(d[i] * k))), v = pack(s, 4, (i) => enc("uv", -s[i] * Math.cos(d[i] * k)));
      return { data: u.data, data2: v.data, w: u.w, h: u.h };
    }
    if (kind === "wet") { // how snowy falling precipitation would be right now, from wet-bulb temperature
      const t = await field(url, "temperature_2m"), q = await field(url, "relative_humidity_2m");
      return pack(t, st, (i) => enc("frac", (2 - wetBulb(t[i], q[i])) / 2));
    }
    if (kind === "snow") { // snow's share of the model's precipitation, spread slightly so edges keep their type
      const p = await field(url, "precipitation"), s = await field(url, "snowfall_water_equivalent");
      const bp = blur(p, MODEL.w, MODEL.h, 3), bs = blur(s, MODEL.w, MODEL.h, 3);
      return pack(p, st, (i) => enc("frac", bp[i] > 0.02 ? bs[i] / bp[i] : 0));
    }
    throw new Error("unknown field " + kind);
  },
  async radarList({ from }) {
    const pad = (n) => String(n).padStart(2, "0"), d = new Date(from), day = `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}`;
    const after = `radar/${day}/${day.replaceAll("/", "")}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
    const x = await (await get(`${RADAR}?list-type=2&prefix=radar/&start-after=${after}`, { cache: "no-store" })).text();
    return [...x.matchAll(/<Key>(radar\/[\d/]+\/(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)_ODIM_ng_radar_rainrate_composite_1km_UK\.h5)<\/Key>/g)]
      .map((m) => ({ key: m[1], t: Date.UTC(m[2], m[3] - 1, m[4], m[5], m[6]) }));
  },
  async radar({ key }) {
    const buf = await (await get(RADAR + key)).arrayBuffer();
    const ds = new H5File(buf).get("dataset1/data1/data"), v = ds.value, [h, w] = ds.shape, o = new Uint8Array(v.length);
    if (w !== 1725 || h !== 2175) throw new Error("radar grid changed");
    for (let i = 0; i < o.length; i++) o[i] = encRain(v[i]);
    return { data: o, w, h, mask: rangeMask(o, w, h) };
  },
  async flow({ a, b, w, h, d, s }) { return flow(shrink(a, w, h, d), shrink(b, w, h, d), d, s); },
};
onmessage = async ({ data: { id, fn, arg } }) => {
  try {
    const r = await api[fn](arg);
    postMessage({ id, r }, [r?.data?.buffer, r?.data2?.buffer].filter(Boolean));
  } catch (e) { postMessage({ id, err: String(e?.message || e) }); }
};
