// consent-scan consent log: a tiny Node server (no dependencies) that appends records to a JSON Lines file.
// For a site that already has a server, or a small VPS. Put it behind your HTTPS proxy.
//   ALLOWED_ORIGINS=https://example.com LOG_FILE=./consent-log.jsonl PORT=8787 node server.mjs
import { createServer } from "node:http";
import { appendFile } from "node:fs/promises";

const PORT = Number(process.env.PORT || 8787);
const FILE = process.env.LOG_FILE || "consent-log.jsonl";
const ALLOWED = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
const MAX_BODY = 4096;

createServer((req, res) => {
  const origin = req.headers.origin || "";
  if (ALLOWED.includes(origin)) { res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin"); }
  if (req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" }); return res.end(); }
  if (req.method !== "POST" || !req.url?.startsWith("/log")) { res.writeHead(404); return res.end(); }
  if (ALLOWED.length && !ALLOWED.includes(origin)) { res.writeHead(403); return res.end(); }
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
