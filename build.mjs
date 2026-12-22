// Builds the static site into dist/. No server code is needed: every feed is read by the browser.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
rmSync("dist", { recursive: true, force: true });
mkdirSync("dist/vendor", { recursive: true });
mkdirSync("dist/fonts", { recursive: true });
cpSync("public", "dist", { recursive: true });
for (const f of ["maplibre-gl.mjs", "maplibre-gl-shared.mjs", "maplibre-gl-worker.mjs", "maplibre-gl.css"])
  cpSync(`node_modules/maplibre-gl/dist/${f}`, `dist/vendor/${f}`);
cpSync("node_modules/@openmeteo/file-format-wasm/dist/om_file_format.web.wasm", "dist/om_file_format.web.wasm");
for (const [fam, w] of [["barlow", 400], ["barlow", 500], ["barlow", 600], ["barlow-semi-condensed", 500], ["barlow-semi-condensed", 600]])
  cpSync(`node_modules/@fontsource/${fam}/files/${fam}-latin-${w}-normal.woff2`, `dist/fonts/${fam}-${w}.woff2`);
const common = { bundle: true, format: "esm", minify: true, target: "es2022", sourcemap: true, conditions: ["browser"], logLevel: "info" };
await build({ ...common, entryPoints: ["src/main.js"], outfile: "dist/main.js", external: ["./vendor/*"] });
await build({ ...common, entryPoints: ["src/worker.js"], outfile: "dist/worker.js", external: ["module", "fs", "fs/promises"] });
