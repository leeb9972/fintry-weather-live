# Radar upgrade design (approved 29 December 2026)

**Why:** VeryWeather's radar looks better than the station home page's. The live maps site is already close, so bring it to the home page and close the remaining gaps.

**Goals**
1. The home page shows a compact live map centred on Fintry, with town temperatures, play and full screen. It loads only when scrolled to.
2. One rain timeline: last 3 hours of radar, estimated movement for up to 105 minutes, then the 2-day forecast. No Radar / Next 2 days switch.
3. Crisper rain edges, stronger snow colours, a separate wet snow colour.
4. No visible circle where UK radar range ends.

**Not now:** forecast to Sunday, snow cover, ice colour. **Never:** using VeryWeather's own images.

**Approaches**
- *Embed the live map in the home page (chosen):* one radar to maintain, and every improvement shows in both places.
- *Restyle the RainViewer map:* smaller change, but its tiles stop at zoom 7 and have no snow types or forecast.
- *Copy the live map code into the station repo:* two copies to keep in step.

**Calls made while building**
- Autoplay loops the radar part only, so opening the page does not download two days of forecast. Pressing Play runs the whole timeline.
- Wet snow is violet, not VeryWeather's orange, because orange already means very heavy rain here.
- On phones the hourly dials stay hidden on the rain map, to leave room for the map.
- Nothing is pushed until Lee has seen it: both repos deploy from main.
