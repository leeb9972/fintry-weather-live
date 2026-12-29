# Radar upgrade plan

Spec: `docs/superpowers/specs/2026-12-29-radar-upgrade-design.md`. Repos: `HA/fintry-weather-live` (live) and `weather` (station).

- [x] 1. `src/timeline.js` with tests: `radarWindow(frames, now, failed)`, `scale(a, split, b, frac)`, `radarWeight(t, split)`. Use it in `main.js` and drop `S.mode`.
- [x] 2. `gl.js`: crisp edge, feathered radar range, `rw` handover weight, wet snow band. Thresholds live in `encode.js` as `TYPES`, shared with the wording.
- [x] 3. `?embed`: header, panel and dials hidden, two-finger pan, paused off screen, "Full screen" link, accepts `{ fly: [lat, lon] }` from the parent page.
- [x] 4. Station: replace Leaflet and RainViewer with the lazy frame, bump the service worker cache.
- [x] 5. Check in a browser at desktop and phone size.

**Review focus:** radar feed down; forecast feed down; radar more than 105 minutes old; page scroll over the embedded map; reduced motion.
