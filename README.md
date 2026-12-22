# Fintry Weather Live

Animated weather maps for Dundee and the UK. A static site: the browser reads every feed directly, so there is no server or API key.

- `npm install --ignore-scripts`, `npm run build`, then `node serve.mjs` and open http://localhost:4173
- `npm test` checks the map projections, data storage and rain tracking
- To put it online, upload the contents of `dist/`

| Map | Source | Updates |
|---|---|---|
| Radar | Met Office 1 km composite (AWS open data, CC BY-SA 4.0) | every 15 min |
| Forecast, wind, snow, cloud, fog | DMI HARMONIE 2 km via Open-Meteo (CC BY 4.0) | every 3 h |
| Lightning | EUMETSAT MTG Lightning Imager | about 15 min behind |
| Aurora | NOAA SWPC | live |
| Fintry station and Met Office warnings | leeb9972.github.io/fintry-weather | about 10 min |

Rain between radar pictures, and after the latest one, is estimated by tracking its movement (`src/flow.js`).
Open-Meteo's free service is for non-commercial use.
