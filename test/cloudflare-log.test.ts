/** The consent log for Cloudflare, with SQLite in place of D1 (which is SQLite too). Skipped on Node 20, which has none. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { main } from "../src/cli.js";
import { PKG_ROOT } from "../src/paths.js";

const sqlite: any = await import("node:sqlite" as string).catch(() => undefined);
const skip = !sqlite && "this Node has no SQLite";

/** The few parts of D1 that the worker uses. */
function d1(db: any) {
  const statement = (sql: string, values: unknown[] = []) => ({
    bind: (...v: unknown[]) => statement(sql, v),
    first: async () => db.prepare(sql).get(...values) ?? null,
    all: async () => ({ results: db.prepare(sql).all(...values) }),
    run: async () => { db.prepare(sql).run(...values); },
  });
  return { prepare: (sql: string) => statement(sql), batch: async (list: any[]) => { const out = []; for (const s of list) out.push(await s.all()); return out; } };
}

const record = {
  consentId: "3be3540f-6455-4311-8e95-0cb48bf0ee7d", action: "first", acceptType: "custom", accepted: ["necessary", "analytics"], rejected: ["marketing"],
  consentTimestamp: "2026-12-22T13:26:27.139Z", lastConsentTimestamp: "2026-12-22T13:26:27.139Z", revision: 0, bannerVersion: "6f4befdfa682", language: "en", page: "https://t.test/a/",
};

async function log() {
  const worker = await import(pathToFileURL(join(PKG_ROOT, "templates/consent-log/cloudflare-worker/worker.js")).href);
  const db = new sqlite.DatabaseSync(":memory:");
  const env = { CONSENT_LOG: d1(db), ALLOWED_ORIGINS: "https://shop.test", ADMIN_TOKEN: "secret" };
  let visitor = 0;
  const call = (path: string, init: RequestInit = {}, e: object = env): Promise<Response> => worker.default.fetch(new Request(`https://t.test${path}`, init), e);
  const post = async (body: unknown, headers: Record<string, string> = {}) =>
    (await call("/consent-log", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { Origin: "https://t.test", "CF-Connecting-IP": `198.51.100.${++visitor % 250}`, ...headers } })).status;
  return { db, env, call, post, worker, saved: () => db.prepare("SELECT * FROM consent_log").all() as any[] };
}

test("cloudflare log: makes its tables, saves a choice and shows it with the token only", { skip }, async () => {
  const { call, post, saved, worker, env } = await log();
  assert.equal(await (await worker.onRequest({ request: new Request("https://t.test/consent-log"), env })).text(), "The consent log is ready.");
  assert.match(await (await call("/consent-log", {}, {})).text(), /connect a D1 database with the name CONSENT_LOG/);
  assert.equal(await post({ ...record, extra: "dropped" }), 204);
  assert.deepEqual([saved().length, saved()[0].accepted, saved()[0].page], [1, "necessary,analytics", record.page]);
  const find = (token?: string) => call(`/consent-log?id=${record.consentId}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
  assert.deepEqual([(await find()).status, (await find("wrong")).status], [403, 403]);
  assert.equal((await (await find("secret")).json()).length, 1);
  assert.equal((await call("/other")).status, 404);
  assert.equal(await (await call("/other", {}, { ...env, ASSETS: { fetch: async () => new Response("page") } })).text(), "page");
});

test("cloudflare log: refuses other sites and anything the banner does not send", { skip }, async () => {
  const { call, post, saved } = await log();
  for (const Origin of ["https://evil.test", "null", "https://t.test.evil.test", ""]) assert.equal(await post(record, { Origin }), 403, Origin);
  assert.equal(await post(record, { Origin: "https://shop.test" }), 204);
  assert.equal(await post(record, { Origin: "", Referer: "https://t.test/about/" }), 204);
  for (const Referer of ["https://evil.test/", "https://t.test.evil.test/", "https://t.test@evil.test/", "nonsense"]) assert.equal(await post(record, { Origin: "", Referer }), 403, Referer);
  const before = saved().length;
  const wrong: Record<string, unknown[]> = {
    consentId: ["", "x' OR 1=1--", [record.consentId], `${record.consentId}\n`], action: ["x", {}, null], accepted: ["all", [["a"]], ["a'b"], Array(11).fill("a"), { length: 1 }], rejected: [null],
    lastConsentTimestamp: [5], revision: [-1, 1.5, true], language: ["en\n"], page: ["javascript:alert(1)", "https://t.test/?email=a@b.c", "https://t.test/<x>", `https://t.test/${"x".repeat(1100)}`],
  };
  for (const [field, values] of Object.entries(wrong)) for (const v of values) assert.equal(await post({ ...record, [field]: v }), 400, `${field}: ${JSON.stringify(v)}`);
  for (const body of ["{", "5", "null", "[]"]) assert.equal(await post(body), 400, body);
  assert.equal(await post("x".repeat(5000)), 413);
  assert.equal((await call("/consent-log", { method: "DELETE" })).status, 405);
  assert.equal(saved().length, before);
});

test("cloudflare log: limits one visitor and the whole day, and deletes old records", { skip }, async () => {
  const { db, post, saved } = await log();
  const flood = async (ip: (i: number) => string) => { let ok = 0; for (let i = 0; i < 40; i++) if (await post(record, { "CF-Connecting-IP": ip(i) }) === 204) ok++; return ok; };
  assert.equal(await flood(() => "203.0.113.1"), 30);
  assert.equal(await flood((i) => `2001:db8:1:2::${i + 1}`), 30);
  assert.equal(await flood((i) => `203.0.114.${i}`), 40, "other visitors are not affected");
  assert.doesNotMatch(JSON.stringify([db.prepare("SELECT * FROM consent_log_visitors").all(), saved()]), /203\.0\.113/);
  db.exec("UPDATE consent_log_visitors SET since = since - 700");
  assert.equal(await post(record, { "CF-Connecting-IP": "203.0.113.1" }), 204, "allowed again later");
  db.exec("UPDATE consent_log_days SET records = 10000");
  assert.equal(await post(record), 429);
  db.exec("UPDATE consent_log_days SET day = '2020-01-01'; UPDATE consent_log SET received_at = '2020-01-01T00:00:00.000Z'");
  assert.equal(await post(record), 204);
  assert.equal(saved().length, 1);
});

test('"cloudflare": true writes the function, and check wants it in the repository', async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-cf-")), file = join(dir, "functions/consent-log.js");
  const lines: string[] = [];
  const run = (...args: string[]) => main(args, dir, { log: (s) => lines.push(s), error: (s) => lines.push(s) });
  const config = (consentLog: object) => writeFileSync(join(dir, "consent.config.json"), JSON.stringify({ buildDir: "dist", consentLog }));
  try {
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist/index.html"), "<h1>x</h1>");
    config({ cloudflare: true, keepMonths: 12 });
    await run("generate");
    assert.match(readFileSync(file, "utf8"), /const KEEP_MONTHS = 12;/);
    assert.match(readFileSync(join(dir, "consent/init.js"), "utf8"), /LOG_ENDPOINT = "\/consent-log"/);
    assert.equal(await run("check", "--no-browser"), 0, lines.join("\n"));
    rmSync(file);
    assert.equal(await run("check", "--no-browser"), 1);
    assert.match(lines.join("\n"), /functions\/consent-log\.js is missing/);
    writeFileSync(file, "export const onRequest = mine;");
    await assert.rejects(run("generate"), /is not from consent-scan/);
    assert.ok(existsSync(file));
    config({ cloudflare: true, php: true });
    await assert.rejects(run("check"), /not both/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
