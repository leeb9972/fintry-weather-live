// Local preview: node serve.mjs, then open http://localhost:4173
import { createServer } from "node:http"; import { readFile } from "node:fs/promises"; import { extname, join, normalize, resolve } from "node:path"; import { fileURLToPath } from "node:url";
const root = join(resolve(fileURLToPath(import.meta.url), ".."), "dist"), T = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".wasm": "application/wasm", ".woff2": "font/woff2", ".map": "application/json" };
createServer(async (q, r) => { const p = normalize(decodeURIComponent(new URL(q.url, "http://x").pathname)), f = join(root, p.endsWith("\\") || p.endsWith("/") ? p + "index.html" : p);
  if (!f.startsWith(root)) return r.writeHead(403).end();
  try { const b = await readFile(f); r.writeHead(200, { "content-type": T[extname(f)] || "application/octet-stream", "cache-control": "no-store" }).end(b); } catch { r.writeHead(404).end("Not found"); } }).listen(4173, "127.0.0.1", () => console.log("http://localhost:4173"));
