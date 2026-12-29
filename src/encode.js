// Every grid is stored as one byte per cell: 0 = no data, 1-255 = value. Small, and quick to draw.
export const SCALES = {
  gust: { lo: 0, hi: 63.5 },   // m/s
  temp: { lo: -28, hi: 35.5 }, // deg C
  cloud: { lo: 0, hi: 100 },   // %
  vis: { lo: 0, hi: 25.4 },    // km, capped
  uv: { lo: -50, hi: 50 },     // m/s
  frac: { lo: 0, hi: 1 },      // 0 rain .. 1 snow
  prob: { lo: 0, hi: 100 },
};
export const enc = (k, v) => { if (v !== v) return 0; const s = SCALES[k]; return 1 + Math.round(254 * Math.min(1, Math.max(0, (v - s.lo) / (s.hi - s.lo)))); };
export const dec = (k, b) => { const s = SCALES[k]; return s.lo + ((b - 1) / 254) * (s.hi - s.lo); };
// Rain is logarithmic: 1 = dry, 2-255 = 0.05 to 100 mm/h.
export const RMIN = 0.05, RLOG = Math.log(100 / RMIN);
export const encRain = (r) => (r !== r || r < 0 ? 0 : r < RMIN ? 1 : Math.min(255, 2 + Math.round((253 * Math.log(r / RMIN)) / RLOG)));
export const decRain = (b) => (b < 2 ? 0 : RMIN * Math.exp(((b - 2) / 253) * RLOG));
// Snow lying on the ground is logarithmic too: 1 = none, 2-255 = 0.5 to 200 cm.
export const CMIN = 0.5, CLOG = Math.log(200 / CMIN);
export const encCover = (cm) => (cm !== cm ? 0 : cm < CMIN ? 1 : Math.min(255, 2 + Math.round((253 * Math.log(cm / CMIN)) / CLOG)));
export const decCover = (b) => (b < 2 ? 0 : CMIN * Math.exp(((b - 2) / 253) * CLOG));
// HARMONIE gives lying snow as its weight in water (mm). Fresh snow is light and deep snow packs down;
// this curve is fitted to KNMI's HARMONIE, which publishes both weight and depth.
export const snowCm = (mm) => (100 * mm) / Math.min(280, 100 + 1.7 * mm);
// Stull (2011) wet-bulb temperature. It decides rain or snow better than air temperature does.
export const wetBulb = (t, rh) => t * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) + Math.atan(t + rh) - Math.atan(rh - 1.676331) + 0.00391838 * rh ** 1.5 * Math.atan(0.023101 * rh) - 4.686035;
export function sample(a, w, h, u, v) {
  const x = Math.min(w - 1, Math.max(0, u * w - 0.5)), y = Math.min(h - 1, Math.max(0, v * h - 0.5));
  if (u < 0 || v < 0 || u > 1 || v > 1) return 0;
  const i = Math.min(w - 2, x | 0), j = Math.min(h - 2, y | 0), fx = x - i, fy = y - j, k = j * w + i;
  return (a[k] * (1 - fx) + a[k + 1] * fx) * (1 - fy) + (a[k + w] * (1 - fx) + a[k + w + 1] * fx) * fy;
}
// Where each kind of precipitation starts, by snow's share. Used by the map colours and the wording.
export const TYPES = { sleet: 0.25, wetSnow: 0.5, snow: 0.72 };
export const precipType = (s) => (s >= TYPES.snow ? "snow" : s >= TYPES.wetSnow ? "wet snow" : s >= TYPES.sleet ? "sleet" : "rain");
