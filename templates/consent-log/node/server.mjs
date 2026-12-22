// consent-scan consent log: a tiny Node server (no dependencies) that appends records to a JSON Lines file.
// For a site that already has a server, or a small VPS. Put it behind your HTTPS proxy.
//   ALLOWED_ORIGINS=https://example.com LOG_FILE=./consent-log.jsonl PORT=8787 node server.mjs
import { createServer } from "node:http";
import { appendFile } from "node:fs/promises";

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || "127.0.0.1"; // only your own proxy reaches it, and the limit per address relies on that proxy
const FILE = process.env.LOG_FILE || "consent-log.jsonl";
const ALLOWED = (process.env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
const MAX_BODY = 4096;
const PER_ADDRESS = 30; // records in ten minutes from one address
if (!ALLOWED.length) { console.error("Set ALLOWED_ORIGINS to the address of your site, for example https://example.com"); process.exit(1); }

const DATE = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/;
/** What the banner sends, and nothing else. */
const FORMS = {
  consentId: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, action: /^(first|change|renewed|signal)$/, acceptType: /^(all|necessary|custom)$/,
  consentTimestamp: DATE, lastConsentTimestamp: DATE, revision: /^\d{1,15}$/, bannerVersion: /^[0-9a-f]{12}$/,
  language: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, page: /^https?:\/\/[^\s\x00-\x1f<>"?#{}`\\]{1,1000}$/,
};
const isText = (v) => typeof v === "string" || typeof v === "number";
const isList = (v) => Array.isArray(v) && v.length <= 10 && v.every((n) => typeof n === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(n));
const isRecord = (r) => !!r && typeof r === "object" && isList(r.accepted) && isList(r.rejected) && Object.entries(FORMS).every(([k, form]) => isText(r[k]) && form.test(String(r[k])));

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
      if (!isRecord(r)) throw new Error("not a record of the banner");
      const rec = Object.fromEntries([...Object.keys(FORMS), "accepted", "rejected"].map((k) => [k, r[k]]));
      rec.receivedAt = new Date().toISOString();
      await appendFile(FILE, JSON.stringify(rec) + "\n");
      res.writeHead(204); res.end();
    } catch { res.writeHead(400); res.end(); }
  });
}).listen(PORT, HOST, () => console.log(`consent log on :${PORT} -> ${FILE}`));
