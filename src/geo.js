// Map projections for the two grids we draw. Plain functions, shared by the page, workers and tests.
const D = Math.PI / 180;

// HARMONIE (DMI): Lambert conformal conic on a sphere, 2 km, row 0 is the southern edge.
const R = 6371229, P0 = 55.5 * D, L0 = -8, N = Math.sin(P0);
const F = (Math.cos(P0) * Math.tan(Math.PI / 4 + P0 / 2) ** N) / N;
const rho = (lat) => (R * F) / Math.tan(Math.PI / 4 + (lat * D) / 2) ** N;
const RHO0 = rho(55.5);
const lcc = (lon, lat) => { const r = rho(lat), t = N * (lon - L0) * D; return [r * Math.sin(t), RHO0 - r * Math.cos(t)]; };
const [OX, OY] = lcc(-25.421997, 39.671);
// The part of the grid we download: Iceland's south coast to northern France, mid-Atlantic to Denmark.
export const MODEL = { nx: 1906, ny: 1606, x0: 320, x1: 1536, y0: 480, y1: 1600, step: 2000 };
MODEL.w = MODEL.x1 - MODEL.x0; MODEL.h = MODEL.y1 - MODEL.y0;
export function modelUV(lon, lat) {
  const [x, y] = lcc(lon, lat);
  return [((x - OX) / 2000 - MODEL.x0 + 0.5) / MODEL.w, ((y - OY) / 2000 - MODEL.y0 + 0.5) / MODEL.h];
}

export function modelLonLat(u, v) { // the way back
  const x = (u * MODEL.w + MODEL.x0 - 0.5) * 2000 + OX, y = RHO0 - ((v * MODEL.h + MODEL.y0 - 0.5) * 2000 + OY);
  return [Math.atan2(x, y) / N / D + L0, (2 * Math.atan(((R * F) / Math.hypot(x, y)) ** (1 / N))) / D - 90];
}

// Met Office radar composite: British National Grid (transverse Mercator, Airy 1830), 1 km, row 0 is the northern edge.
const A = 6377563.396, B = 6356256.909, K = 0.999601, E2 = 1 - (B * B) / (A * A), n = (A - B) / (A + B), PH0 = 49 * D;
export function osgb(lon, lat) {
  const p = lat * D, dl = (lon + 2) * D, s = Math.sin(p), c = Math.cos(p), t2 = Math.tan(p) ** 2;
  const nu = (A * K) / Math.sqrt(1 - E2 * s * s), rh = (A * K * (1 - E2)) / (1 - E2 * s * s) ** 1.5, eta = nu / rh - 1;
  const d = p - PH0, q = p + PH0;
  const M = B * K * ((1 + n + 1.25 * n * n + 1.25 * n ** 3) * d - (3 * n + 3 * n * n + 2.625 * n ** 3) * Math.sin(d) * Math.cos(q)
    + (1.875 * n * n + 1.875 * n ** 3) * Math.sin(2 * d) * Math.cos(2 * q) - (35 / 24) * n ** 3 * Math.sin(3 * d) * Math.cos(3 * q));
  const N_ = M - 100000 + (nu / 2) * s * c * dl ** 2 + (nu / 24) * s * c ** 3 * (5 - t2 + 9 * eta) * dl ** 4
    + (nu / 720) * s * c ** 5 * (61 - 58 * t2 + t2 * t2) * dl ** 6;
  const E_ = 400000 + nu * c * dl + (nu / 6) * c ** 3 * (nu / rh - t2) * dl ** 3
    + (nu / 120) * c ** 5 * (5 - 18 * t2 + t2 * t2 + 14 * eta - 58 * t2 * eta) * dl ** 5;
  return [E_, N_];
}
export const RADAR = { w: 1725, h: 2175, left: -405000, top: 1550000 };
export function radarUV(lon, lat) {
  const [e, no] = osgb(lon, lat);
  return [(e - RADAR.left) / 1000 / RADAR.w, (RADAR.top - no) / 1000 / RADAR.h];
}

export const mercX = (lon) => (lon + 180) / 360;
export const mercY = (lat) => (1 - Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2)) / Math.PI) / 2;
export const lonOf = (x) => x * 360 - 180;
export const latOf = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / D);
export function km(a, b) {
  const x = (b.lon - a.lon) * D * Math.cos(((a.lat + b.lat) / 2) * D), y = (b.lat - a.lat) * D;
  return Math.hypot(x, y) * 6371;
}
