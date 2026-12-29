// Builds the static site into dist/. No server code is needed: every feed is read by the browser.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
await build({ ...common, entryPoints: ["src/worker.js"], outfile: "dist/worker.js", external: ["module", "fs", "fs/promises"] });
// Browsers keep files for 10 minutes. A version on each address stops a new page running an old script.
const stamp = (...files) => { const h = createHash("sha256"); for (const f of files) h.update(readFileSync(f)); return h.digest("hex").slice(0, 10); };
await build({ ...common, define: { BUILD: JSON.stringify(stamp("dist/worker.js")) }, entryPoints: ["src/main.js"], outfile: "dist/main.js", external: ["./vendor/*"] });
let page = readFileSync("dist/index.html", "utf8");
for (const f of ["style.css", "main.js"]) {
  const next = page.replace(`"${f}"`, `"${f}?v=${stamp("dist/" + f)}"`);
  if (next === page) throw new Error(`index.html does not load ${f}`);
  page = next;
}
writeFileSync("dist/index.html", page);
