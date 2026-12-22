// consent-scan consent log for Cloudflare: Pages, or a Worker, with a D1 database.
// "consentLog": { "cloudflare": true } in consent.config.json writes this file to functions/consent-log.js.
// Open /consent-log on your site in a browser to see whether it can save. Setup: docs/consent-log.md in consent-scan.

// Records older than this many months are deleted. 0 keeps everything.
const KEEP_MONTHS = 36;

const PATHS = ["/consent-log", "/log"];
const MAX_BODY = 4096;
const MAX_PER_VISITOR = 30;    // records from one address...
const VISITOR_SECONDS = 600;   // ...in this time
const MAX_PER_DAY = 10000;     // records of the whole site, so that nobody can fill the database

// The database makes its own tables at the first request.
const TABLES = [
  `CREATE TABLE IF NOT EXISTS consent_log (id INTEGER PRIMARY KEY AUTOINCREMENT, consent_id TEXT NOT NULL, action TEXT, accept_type TEXT, accepted TEXT, rejected TEXT,
    consent_timestamp TEXT, last_consent_timestamp TEXT, revision INTEGER, banner_version TEXT, language TEXT, page TEXT, received_at TEXT NOT NULL)`,
  "CREATE INDEX IF NOT EXISTS consent_log_id ON consent_log (consent_id)",
  "CREATE TABLE IF NOT EXISTS consent_log_days (day TEXT PRIMARY KEY, secret TEXT NOT NULL, records INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS consent_log_visitors (mark TEXT PRIMARY KEY, since INTEGER NOT NULL, records INTEGER NOT NULL)",
];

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

const answer = (status, text = "", headers = {}) =>
  new Response(status === 204 ? null : text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex", "Cache-Control": "no-store", ...headers } });
const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** The body, or undefined when it is longer than any record. */
async function readBody(request) {
  const parts = [];
  let size = 0;
  for (const reader = request.body?.getReader(); reader;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > MAX_BODY) { await reader.cancel(); return undefined; }
    parts.push(value);
  }
  return new Blob(parts).text();
}

/** The visitor's address. One IPv6 connection has all addresses of its first half, so only that half counts. */
function visitorAddress(request) {
  const address = request.headers.get("CF-Connecting-IP") || "unknown"; // Cloudflare sets it: a visitor cannot
  if (!address.includes(":")) return address;
  const [start, end] = address.split("::");
  const groups = start.split(":").filter(Boolean), rest = (end || "").split(":").filter(Boolean);
  if (end !== undefined) while (groups.length + rest.length < 8) groups.push("0");
  return [...groups, ...rest].slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "").toLowerCase()).join(":");
}

/** Counts this record. False when its address or the whole site has sent too many. */
async function withinLimits(db, request) {
  const now = Math.floor(Date.now() / 1000), day = new Date().toISOString().slice(0, 10);
  let today = await db.prepare("SELECT secret, records FROM consent_log_days WHERE day = ?").bind(day).first();
  if (!today) {
    // A new day: a new secret, so the marks below cannot follow anyone, and time to clean up.
    await db.prepare("INSERT OR IGNORE INTO consent_log_days (day, secret, records) VALUES (?, ?, 0)").bind(day, hex(crypto.getRandomValues(new Uint8Array(32)))).run();
    const old = [db.prepare("DELETE FROM consent_log_days WHERE day < ?").bind(day), db.prepare("DELETE FROM consent_log_visitors WHERE since < ?").bind(now - VISITOR_SECONDS)];
    if (KEEP_MONTHS > 0) old.push(db.prepare("DELETE FROM consent_log WHERE received_at < date('now', ?)").bind(`-${KEEP_MONTHS} months`));
    await db.batch(old);
    today = await db.prepare("SELECT secret, records FROM consent_log_days WHERE day = ?").bind(day).first();
  }
  if (today.records >= MAX_PER_DAY) return false;
  const mark = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(today.secret + visitorAddress(request)))).slice(0, 32);
  // Reading is cheaper than writing: somebody who is over the limit writes nothing.
  const seen = await db.prepare("SELECT since, records FROM consent_log_visitors WHERE mark = ?").bind(mark).first();
  if (seen && seen.since > now - VISITOR_SECONDS && seen.records >= MAX_PER_VISITOR) return false;
  const [visitor, site] = await db.batch([
    db.prepare(`INSERT INTO consent_log_visitors (mark, since, records) VALUES (?1, ?2, 1) ON CONFLICT (mark) DO UPDATE SET
      records = CASE WHEN since > ?3 THEN records + 1 ELSE 1 END, since = CASE WHEN since > ?3 THEN since ELSE ?2 END RETURNING records`).bind(mark, now, now - VISITOR_SECONDS),
    db.prepare("UPDATE consent_log_days SET records = records + 1 WHERE day = ? RETURNING records").bind(day),
  ]);
  return visitor.results[0].records <= MAX_PER_VISITOR && site.results[0].records <= MAX_PER_DAY;
}

const save = (db, r) => db.prepare(
  `INSERT INTO consent_log (consent_id, action, accept_type, accepted, rejected, consent_timestamp, last_consent_timestamp, revision, banner_version, language, page, received_at)
   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
).bind(r.consentId, r.action, r.acceptType, r.accepted.join(","), r.rejected.join(","), r.consentTimestamp, r.lastConsentTimestamp, Number(r.revision), r.bannerVersion, r.language, r.page, new Date().toISOString()).run();

/** Runs `work`, after making the tables when they are not there yet. */
async function withTables(db, work) {
  try { return await work(); } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await db.batch(TABLES.map((t) => db.prepare(t)));
    return work();
  }
}

async function handle(request, env) {
  const db = env.CONSENT_LOG || env.DB; // DB: the name in the first version of this template
  const url = new URL(request.url);
  let origin = request.headers.get("Origin") || "";
  // Old browsers that send neither Origin nor Sec-Fetch-Site: the address of the page.
  const page = request.headers.get("Referer") || "";
  if (!origin && !request.headers.get("Sec-Fetch-Site") && URL.canParse(page)) origin = new URL(page).origin;
  // Other sites that may send records here, comma-separated in the variable ALLOWED_ORIGINS. The site it is on always may.
  const listed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean).includes(origin);
  const cors = listed ? { "Access-Control-Allow-Origin": origin, "Vary": "Origin" } : {};

  if (request.method === "OPTIONS") return answer(204, "", { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" });
  if (!["GET", "POST"].includes(request.method)) return answer(405);
  if (request.method === "POST" && !listed && origin !== url.origin && request.headers.get("Sec-Fetch-Site") !== "same-origin") return answer(403);
  if (!db) return answer(500, 'The consent log cannot save: connect a D1 database with the name CONSENT_LOG.');
  try {
    if (request.method === "GET") {
      const id = url.searchParams.get("id");
      if (id === null) {
        await withTables(db, () => db.prepare("SELECT id FROM consent_log LIMIT 1").first());
        return answer(200, "The consent log is ready.");
      }
      // A visitor's records: ?id=<consent id> with the header "Authorization: Bearer <ADMIN_TOKEN>".
      if (!env.ADMIN_TOKEN || request.headers.get("Authorization") !== `Bearer ${env.ADMIN_TOKEN}`) return answer(403);
      const { results } = await withTables(db, () => db.prepare("SELECT * FROM consent_log WHERE consent_id = ? ORDER BY received_at").bind(id).all());
      return answer(200, JSON.stringify(results), { "Content-Type": "application/json" });
    }
    const body = await readBody(request);
    if (body === undefined) return answer(413, "", cors);
    let record;
    try { record = JSON.parse(body); } catch { return answer(400, "", cors); }
    if (!isRecord(record)) return answer(400, "", cors);
    if (!await withTables(db, () => withinLimits(db, request))) return answer(429, "", cors);
    await save(db, record);
    return answer(204, "", cors);
  } catch (e) {
    console.error("consent log:", e);
    return answer(500, "The consent log cannot save. The reason is in the logs on Cloudflare.", cors);
  }
}

/** Cloudflare Pages: the file name functions/consent-log.js gives the address /consent-log. */
export const onRequest = ({ request, env }) => handle(request, env);

/** A Worker: on its own, or in front of the static files of a site (binding ASSETS). */
export default {
  fetch(request, env) {
    if (PATHS.includes(new URL(request.url).pathname)) return handle(request, env);
    return env.ASSETS ? env.ASSETS.fetch(request) : answer(404);
  },
};
