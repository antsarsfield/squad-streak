// Local preview without the Netlify CLI: `npm run dev`, then open http://localhost:8888
// Uses a local Blobs store in .blobs-dev/ and admin login anthony / devpass123 (override with env vars).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { BlobsServer } from "@netlify/blobs/server";

const root = path.resolve("public"), port = +process.env.PORT || 8888;
const blobs = new BlobsServer({ directory: ".blobs-dev", token: "dev" });
const { port: bp } = await blobs.start();
const url = `http://localhost:${bp}`;
process.env.NETLIFY_BLOBS_CONTEXT = Buffer.from(JSON.stringify({ edgeURL: url, uncachedEdgeURL: url, token: "dev", siteID: "dev" })).toString("base64");
process.env.SESSION_SECRET ||= "dev-secret-dev-secret-dev-secret";
process.env.ADMIN_USERNAME ||= "anthony";
process.env.ADMIN_PASSWORD ||= "devpass123";
const api = (await import("../netlify/functions/api.mjs")).default;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json", ".txt": "text/plain" };

http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://localhost:${port}`);
  if (u.pathname.startsWith("/api/")) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const r = await api(new Request(u, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }), {});
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer())); return;
  }
  let f = path.join(root, decodeURIComponent(u.pathname));
  if (!f.startsWith(root)) { res.writeHead(403); return res.end(); }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "content-type": types[path.extname(f)] || "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(port, () => console.log(`Squad Streak dev: http://localhost:${port}  (login ${process.env.ADMIN_USERNAME} / ${process.env.ADMIN_PASSWORD})`));
