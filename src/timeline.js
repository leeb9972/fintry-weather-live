// The rain timeline: radar and estimated movement on the left, the hourly forecast on the right.
const MIN = 60e3, HOUR = 3600e3, HANDOVER = 40 * MIN;
export const AHEAD = 105 * MIN; // how far past the newest picture rain movement is trusted
export function radarWindow(frames, now, failed) { // start and end of the radar part; equal when there is none
  if (!frames.length) return failed ? [now, now] : [now - 3 * HOUR, now + AHEAD];
  const end = frames.at(-1).t + AHEAD;
  return end <= now ? [now, now] : [frames[0].t, end];
}
// The radar part gets a fixed share of the width, or two days of forecast would squash it to a sliver.
export function scale(a, split, b, share) {
  const s = split <= a ? 0 : b <= split ? 1 : share, part = (v, lo, hi) => (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0);
  return {
    x: (t) => (t <= split && s ? part(t, a, split) * s : s + part(t, split, b) * (1 - s)),
    t: (x) => (x <= s && s ? a + part(x, 0, s) * (split - a) : split + part(x, s, 1) * (b - split)),
  };
}
export function radarWeight(t, split) { const k = Math.min(1, Math.max(0, (split - t) / HANDOVER)); return k * k * (3 - 2 * k); }
