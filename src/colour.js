import { SCALES, decRain, decCover, CMIN } from "./encode.js";
export const MPH = 2.23694;
const S = {
  gust: { stops: [[0, "#1d5f78"], [10, "#1f9aa0"], [20, "#1f8f3c"], [30, "#7fae1c"], [38, "#e0b80f"], [46, "#ee7f12"], [55, "#d81e1e"], [68, "#b312a8"], [82, "#6b3fa8"], [100, "#c9cdd6"]], to: (v) => v * MPH, a: 0.94, unit: "mph" },
  cover: { stops: [[0.5, "#8fa9c4"], [2, "#dfeaf5"], [5, "#ffffff"], [10, "#a5dcff"], [25, "#4fa3f7"], [50, "#4a5fe0"], [100, "#8a3fd1"]], unit: "cm" },
  temp: { stops: [[-15, "#e9e4ff"], [-8, "#9a7be0"], [-3, "#4457c9"], [0, "#2f8be0"], [4, "#37b7c4"], [8, "#3aa856"], [13, "#b9c22d"], [18, "#f2b51d"], [24, "#ea6a1d"], [31, "#b3172b"]], to: (v) => v, a: 0.9, unit: "°C" },
};
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
export function ramp(k, v) {
  const s = S[k].stops; if (v <= s[0][0]) return hex(s[0][1]);
  for (let i = 1; i < s.length; i++) if (v <= s[i][0]) { const f = (v - s[i - 1][0]) / (s[i][0] - s[i - 1][0]), a = hex(s[i - 1][1]), b = hex(s[i][1]); return a.map((c, j) => Math.round(c + (b[j] - c) * f)); }
  return hex(s.at(-1)[1]);
}
export const css = (k, v) => `rgb(${ramp(k, v).join(",")})`;
export const legend = (k) => ({ grad: `linear-gradient(90deg,${S[k].stops.map(([v, c]) => c).join(",")})`, stops: S[k].stops.map(([v]) => v), unit: S[k].unit });
export function lut(k) {
  const o = new Uint8Array(1024);
  for (let i = 1; i < 256; i++) {
    let c, a;
    if (k === "cover") { const v = decCover(i); c = ramp(k, v); a = v < CMIN ? 0 : Math.min(0.92, 0.12 + (v - CMIN) * 0.4); }
    else if (S[k]) { const s = SCALES[k]; c = ramp(k, S[k].to(s.lo + ((i - 1) / 254) * (s.hi - s.lo))); a = S[k].a; }
    else if (k === "cloud") { const f = (i - 1) / 254; c = [206, 218, 232]; a = 0.86 * f ** 1.5; }
    else { const p = (i - 1) / 2.54, f = Math.min(1, p / 60); c = f < 0.5 ? [40, 225, 120] : [40 + 400 * (f - 0.5), 225 - 260 * (f - 0.5), 120 + 160 * (f - 0.5)]; a = p < 2 ? 0 : Math.min(0.85, 0.12 + f * 1.1); }
    o.set([c[0], c[1], c[2], a * 255], i * 4);
  }
  return o;
}
export const rainWord = (r) => (r < 0.1 ? "dry" : r < 1 ? "light rain" : r < 4 ? "rain" : r < 10 ? "heavy rain" : "torrential rain");
export { decRain };
