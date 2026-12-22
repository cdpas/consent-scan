// consent-scan consent log: a tiny Node server (no dependencies) that appends records to a JSON Lines file.
// For a site that already has a server, or a small VPS. Put it behind your HTTPS proxy.
//   ALLOWED_ORIGINS=https://example.com LOG_FILE=./consent-log.jsonl PORT=8787 node server.mjs
import { createServer } from "node:http";
import { appendFile } from "node:fs/promises";

const PORT = Number(process.env.PORT || 8787);
const FILE = process.env.LOG_FILE || "consent-log.jsonl";
const ALLOWED = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
const MAX_BODY = 4096;
const PER_ADDRESS = 30; // records in ten minutes from one address
if (!ALLOWED.length) { console.error("Set ALLOWED_ORIGINS to the address of your site, for example https://example.com"); process.exit(1); }

const seen = new Map();
setInterval(() => seen.clear(), 600_000).unref();
/** Behind a proxy: the address your own proxy adds last. */
const address = (req) => String(req.headers["x-forwarded-for"] || "").split(",").pop().trim() || req.socket.remoteAddress;
function tooMany(req) {
  const a = address(req), n = (seen.get(a) || 0) + 1;
  seen.set(a, n);
  return n > PER_ADDRESS || seen.size > 100_000;
}

createServer((req, res) => {
  const origin = req.headers.origin || "";
  if (ALLOWED.includes(origin)) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  if (req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" }); return res.end(); }
  if (req.method !== "POST" || !req.url?.startsWith("/log")) { res.writeHead(404); return res.end(); }
  if (!ALLOWED.includes(origin)) { res.writeHead(403); return res.end(); }
  if (tooMany(req)) { res.writeHead(429); return res.end(); }
  let body = "";
  req.on("data", (c) => { body += c; if (body.length > MAX_BODY) req.destroy(); });
  req.on("end", async () => {
    try {
      const r = JSON.parse(body);
      if (!/^[\w-]{8,64}$/.test(String(r.consentId || ""))) throw new Error("bad id");
      const keep = ["consentId", "action", "acceptType", "accepted", "rejected", "consentTimestamp", "lastConsentTimestamp", "revision", "bannerVersion", "language", "page"];
      const rec = Object.fromEntries(keep.map((k) => [k, r[k]]));
      rec.receivedAt = new Date().toISOString();
      await appendFile(FILE, JSON.stringify(rec) + "\n");
      res.writeHead(204); res.end();
    } catch { res.writeHead(400); res.end(); }
  });
}).listen(PORT, () => console.log(`consent log on :${PORT} -> ${FILE}`));
