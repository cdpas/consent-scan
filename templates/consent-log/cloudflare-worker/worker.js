// consent-scan consent log: Cloudflare Worker + D1 (free tier is plenty for a small site).
// Receives one JSON record per visitor choice from consent/init.js and stores it.
// Setup: see README.md in this folder.

const MAX_BODY = 4096;

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
    const cors = { "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : allowed[0] || "null", "Vary": "Origin" };

    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { ...cors, "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" } });

    // Look up a visitor's records: GET /log?id=<consentId> with header "Authorization: Bearer <ADMIN_TOKEN>".
    if (request.method === "GET" && url.pathname === "/log") {
      if (!env.ADMIN_TOKEN || request.headers.get("Authorization") !== `Bearer ${env.ADMIN_TOKEN}`) return new Response("Forbidden", { status: 403 });
      const id = url.searchParams.get("id") || "";
      const { results } = await env.DB.prepare("SELECT * FROM consent_log WHERE consent_id = ? ORDER BY received_at").bind(id).all();
      return Response.json(results);
    }

    if (request.method !== "POST" || url.pathname !== "/log") return new Response("Not found", { status: 404 });
    if (!allowed.includes(origin)) return new Response(allowed.length ? "Forbidden" : "Set ALLOWED_ORIGINS in wrangler.toml", { status: 403 });

    const text = await request.text();
    if (text.length > MAX_BODY) return new Response("Too large", { status: 413, headers: cors });
    let r;
    try { r = JSON.parse(text); } catch { return new Response("Bad JSON", { status: 400, headers: cors }); }
    const id = String(r.consentId || "");
    if (!/^[\w-]{8,64}$/.test(id)) return new Response("Bad consentId", { status: 400, headers: cors });

    const list = (v) => (Array.isArray(v) ? v.map(String).slice(0, 20).join(",") : "");
    await env.DB.prepare(
      `INSERT INTO consent_log (consent_id, action, accept_type, accepted, rejected, consent_timestamp, last_consent_timestamp, revision, banner_version, language, page, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id, String(r.action || "").slice(0, 16), String(r.acceptType || "").slice(0, 16), list(r.accepted), list(r.rejected),
      String(r.consentTimestamp || "").slice(0, 40), String(r.lastConsentTimestamp || "").slice(0, 40), Number(r.revision) || 0,
      String(r.bannerVersion || "").slice(0, 32), String(r.language || "").slice(0, 16), String(r.page || "").slice(0, 300), new Date().toISOString()
    ).run();
    return new Response(null, { status: 204, headers: cors });
  },
};
