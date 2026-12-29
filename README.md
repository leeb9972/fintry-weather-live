# Fintry Weather Live

Animated weather maps for Dundee and the UK. A static site: the browser reads every feed directly, so there is no server or API key.

- `npm install --ignore-scripts`, `npm run build`, then `node serve.mjs` and open http://localhost:4173
- `npm test` checks the map projections, data storage, rain tracking and timeline
- To put it online, upload the contents of `dist/`

| Map | Source | Updates |
|---|---|---|
| Radar | Met Office 1 km composite (AWS open data, CC BY-SA 4.0) | every 15 min |
| Forecast, wind, snow, cloud, fog | DMI HARMONIE 2 km via Open-Meteo (CC BY 4.0) | every 3 h |
| The same, from about day 3 to the end of day 6 | ECMWF IFS 9 km via Open-Meteo (CC BY 4.0) | every 6 h |
| Snow on the ground | DMI HARMONIE 2 km, then the change expected by ECMWF 0.25°, via Open-Meteo (CC BY 4.0) | every 3 h |
| Lightning | EUMETSAT MTG Lightning Imager | about 15 min behind |
| River gauges, Scotland | SEPA (state and trend from its public map, graphs from its time series service) | every 15 min |
| River gauges, England and parts of Wales | Environment Agency, Check for flooding (OGL v3) | every 15 min |
| Flood alerts and warnings | SEPA and the Environment Agency | checked every 10 min |
| Flood risk areas | SEPA Flood Maps and EA Flood Zones (OGL v3), from zoom 12 | rarely |
| Aurora | NOAA SWPC | live |
| Fintry station and Met Office warnings | leeb9972.github.io/fintry-weather | about 10 min |

Rain between radar pictures, and after the latest one, is estimated by tracking its movement (`src/flow.js`).
Open-Meteo's free service is for non-commercial use.

`?embed` gives the compact map shown on the station home page. It loads fewer pictures, rests while scrolled out of view, and moves when that page posts `{ fly: [lat, lon] }`.
