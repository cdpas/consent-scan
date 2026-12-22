import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_CONFIG } from "../src/config.js";
import { addPhpLog } from "../src/consent-log.js";

// Runs the real script in PHP's own web server. Skipped where PHP is not installed.
const skip = spawnSync("php", ["-v"]).status !== 0 && "PHP is not installed";
const dir = mkdtempSync(join(tmpdir(), "cs-phplog-"));
const root = join(dir, "httpdocs");
const month = new Date().toISOString().slice(0, 7);
let php: ChildProcess | undefined;
let base = "";

const record = {
  consentId: "3be3540f-6455-4311-8e95-0cb48bf0ee7d", action: "first", acceptType: "custom", accepted: ["necessary", "analytics"], rejected: ["marketing"],
  consentTimestamp: "2026-12-22T13:26:27.139Z", lastConsentTimestamp: "2026-12-22T13:26:27.139Z", revision: 0, bannerVersion: "6f4befdfa682", language: "en", page: "https://t.test/a/",
};
const read = (name: string) => readFileSync(join(dir, "consent-log-httpdocs", name), "utf8");
const saved = () => read(`consent-${month}.php`).split("\n").slice(1).filter(Boolean).map((l) => JSON.parse(l));
let visitor = 0;
/** Each call comes from a new address unless one is given. */
async function post(body: unknown, headers: Record<string, string> = {}): Promise<number> {
  const r = await fetch(`${base}/consent-log.php`, {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: { Origin: base, "X-Forwarded-For": `198.51.${++visitor >> 8}.${visitor & 255}`, ...headers },
  });
  return r.status;
}

before(async () => {
  if (skip) return;
  mkdirSync(root);
  addPhpLog({ ...DEFAULT_CONFIG, consentLog: { endpoint: "", php: true, keepMonths: 36 } }, root);
  const port = await new Promise<number>((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => done(p)); }); });
  base = `http://127.0.0.1:${port}`;
  php = spawn("php", ["-S", `127.0.0.1:${port}`, "-t", root], { stdio: "ignore", env: { ...process.env, PHP_CLI_SERVER_WORKERS: "4" } });
  for (let i = 0; i < 100; i++) { try { await fetch(base); return; } catch { await new Promise((r) => setTimeout(r, 50)); } }
});
after(() => { php?.kill(); rmSync(dir, { recursive: true, force: true }); });

test("php log: saves a choice next to the web root and deletes old months", { skip }, async () => {
  assert.equal(await (await fetch(`${base}/consent-log.php`)).text(), "The consent log is ready.");
  writeFileSync(join(dir, "consent-log-httpdocs", "consent-2020-01.php"), "old");
  assert.equal(await post({ ...record, extra: "dropped" }), 204);
  const [{ receivedAt, ...rest }] = saved();
  assert.deepEqual(rest, record);
  assert.match(receivedAt, /^\d{4}-/);
  assert.equal(existsSync(join(dir, "consent-log-httpdocs", "consent-2020-01.php")), false);
  assert.equal(existsSync(join(root, "consent-log")), false);
});

test("php log: an old browser that sends no Origin is known by its page", { skip }, async () => {
  assert.equal(await post(record, { Origin: "", Referer: `${base}/about/?a=b` }), 204);
});

test("php log: refuses other sites and anything the banner does not send", { skip }, async () => {
  const before = saved().length;
  for (const Origin of ["https://evil.test", "null", `${base}.evil.test`, "http://", "", base.replace("http://", "")]) assert.equal(await post(record, { Origin }), 403, Origin);
  assert.equal(await post(record, { Origin: "https://evil.test", "Sec-Fetch-Site": "cross-site" }), 403);
  for (const Referer of ["https://evil.test/", `https://evil.test/?${base}/`, `${base}.evil.test/`, `${base}@evil.test/`, "http:///", "nonsense"]) assert.equal(await post(record, { Origin: "", Referer }), 403, Referer);
  assert.equal(await post(record, { Origin: "", Referer: `${base}/`, "Sec-Fetch-Site": "cross-site" }), 403);
  assert.equal(await post(record, { Origin: "https://evil.test", Referer: `${base}/` }), 403);
  const wrong: Record<string, unknown[]> = {
    consentId: ["", "../../x", "abcdefgh", [record.consentId], `${record.consentId}\n`], action: ["x", {}, null], acceptType: ["<b>"], accepted: ["all", [["a"]], ["<?php"], Array(11).fill("a")],
    rejected: [null], consentTimestamp: ["now"], lastConsentTimestamp: [5], revision: [-1, 1.5, true, "x"], bannerVersion: ["zz"], language: ["en\n", "<x>"],
    page: ["javascript:alert(1)", "https://t.test/?email=a@b.c", "https://t.test/<?php", "https://t.test/<?=1?>", "https://t.test/{$a}", "https://t.test/`id`", "https://t.test/\u0000.php", "https://t.test/a\\b", `https://t.test/${"x".repeat(1100)}`],
  };
  for (const [field, values] of Object.entries(wrong)) for (const v of values) assert.equal(await post({ ...record, [field]: v }), 400, `${field}: ${JSON.stringify(v)}`);
  for (const body of ["", "{", "5", "[]", "[".repeat(3000)]) assert.equal(await post(body), 400, body.slice(0, 9));
  assert.equal(await post("x".repeat(5000)), 413);
  assert.equal((await fetch(`${base}/consent-log.php`, { method: "DELETE" })).status, 405);
  assert.equal(saved().length, before);
});

test("php log: limits one address, also with a made-up forwarding header or another IPv6 address", { skip }, async () => {
  const flood = async (ip: (i: number) => string) => {
    const codes = await Promise.all(Array.from({ length: 50 }, (_, i) => post(record, { "X-Forwarded-For": ip(i) })));
    return codes.filter((c) => c === 204).length;
  };
  assert.equal(await flood(() => "203.0.113.1"), 30);
  assert.equal(await flood((i) => `10.9.8.${i}, 203.0.113.2`), 30);
  assert.equal(await flood((i) => `2001:db8:1:2::${i + 1}`), 30);
  assert.equal(await flood((i) => `203.0.114.${i}`), 50, "other visitors are not affected");
  assert.doesNotMatch(read("limits.php") + read(`consent-${month}.php`), /203\.0\.113/);
});

test("php log: limits the whole site per day, and starts again the next day", { skip }, async () => {
  const edit = (change: (l: { day: string; bytes: number }) => void) => {
    const [first, json] = read("limits.php").split("\n");
    const l = JSON.parse(json!); change(l);
    writeFileSync(join(dir, "consent-log-httpdocs", "limits.php"), `${first}\n${JSON.stringify(l)}`);
  };
  edit((l) => { l.bytes = 5_000_000; });
  assert.equal(await post(record), 429);
  edit((l) => { l.day = "2020-01-01"; });
  assert.equal(await post(record), 204);
  const [first, json] = read("limits.php").split("\n");
  for (const damaged of ["", "broken", `${first}\n5`, `${first}\n${JSON.stringify({ day: JSON.parse(json!).day, key: 5, visitors: "x" })}`, json!.replace(/"visitors":.*/, '"visitors":{"a":1}}').replace(/^/, `${first}\n`)]) {
    writeFileSync(join(dir, "consent-log-httpdocs", "limits.php"), damaged);
    assert.equal(await post(record), 204, `a damaged file does not stop the log: ${damaged}`);
  }
});
