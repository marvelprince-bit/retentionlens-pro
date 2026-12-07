// Local stand-in for Vercel: static files from public/, functions from api/.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
const root = new URL("../", import.meta.url).pathname;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".txt": "text/plain", ".png": "image/png", ".csv": "text/csv" };
http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (o) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); };
  if (url.pathname.startsWith("/api/")) {
    const name = url.pathname.slice(5).replace(/[^a-z]/g, "");
    let body = ""; for await (const ch of req) body += ch;
    try { req.body = body ? JSON.parse(body) : undefined; } catch { req.body = undefined; }
    try { const mod = await import(join(root, "api", name + ".js")); return mod.default(req, res); }
    catch (e) { res.statusCode = 500; return res.end(String(e.stack)); }
  }
  const p = normalize(join(root, "public", url.pathname === "/" ? "index.html" : url.pathname));
  try { const d = await readFile(p); res.setHeader("Content-Type", types[extname(p)] || "application/octet-stream"); res.end(d); }
  catch { res.statusCode = 404; res.end("not found"); }
}).listen(process.env.PORT || 3000, () => console.log("dev on", process.env.PORT || 3000));
