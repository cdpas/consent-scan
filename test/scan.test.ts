import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PKG_ROOT } from "../src/paths.js";
import { scanDir, scanHtml } from "../src/scan.js";
import { CATEGORIES, SERVICES, classify, serviceForUrl } from "../src/classify.js";
import type { Result } from "../src/types.js";
import { main } from "../src/cli.js";
import { buildDb } from "../src/ocdb.js";
import { analyze, hasViolations } from "../src/runtime/analyze.js";

const fx = (n: string) => join(PKG_ROOT, "test", "fixtures", n);
const cfg = { siteUrl: "https://mysite.test", hosts: {}, ignore: [] as string[] };
const ids = (r: Result) => r.services.map((s) => s.service.id).sort();
const quiet = { log() {}, error() {} };

test("clean site has no third-party resources", () => {
  const r = classify(scanDir(fx("clean")), cfg);
  assert.deepEqual(r.services, []);
  assert.deepEqual(r.unclassified, []);
});

test("tracked site: finds known services and the unknown host", () => {
  const r = classify(scanDir(fx("tracked")), cfg);
  assert.deepEqual(ids(r), ["ga4", "google-fonts", "meta-pixel", "youtube"]);
  assert.deepEqual(r.unclassified.map((u) => u.host), ["cdn.unknown-tracker.io"]);
  assert.ok(r.unblocked.length >= 3);
});

test("blocked site: non-necessary services are blocked, necessary ones are not flagged", () => {
  const r = classify(scanDir(fx("blocked")), cfg);
  assert.deepEqual(ids(r), ["ga4", "stripe", "youtube"]);
  assert.deepEqual(r.unblocked, []);
});

test("config can classify unknown hosts and override services", () => {
  const c = { ...cfg, hosts: { "cdn.unknown-tracker.io": { name: "Mystery", category: "analytics" as const } }, services: { "google-fonts": { enabled: false } } };
  const r = classify(scanDir(fx("tracked")), c);
  assert.deepEqual(r.unclassified, []);
  assert.ok(!ids(r).includes("google-fonts"));
});

test("check exits 1 on tracked, 0 on clean and blocked; generate writes English policy", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site" }));
  cpSync(fx("tracked"), join(d, "site"), { recursive: true });
  assert.equal(await main(["check", "--no-browser"], d, quiet), 1);
  cpSync(fx("blocked"), join(d, "site"), { recursive: true, force: true });
  // the tracked index.html was overwritten by the blocked one
  assert.equal(await main(["check", "--no-browser"], d, quiet), 1); // not generated yet: stale
  assert.equal(await main(["generate"], d, quiet), 0);
  assert.equal(await main(["check", "--no-browser"], d, quiet), 0);
  const md = readFileSync(join(d, "consent", "policy.en.md"), "utf8");
  assert.match(md, /Google Analytics 4/);
  assert.match(md, /Stripe/);
  const banner = readFileSync(join(d, "consent", "banner.config.js"), "utf8");
  assert.match(banner, /"analytics"/);
  assert.match(banner, /\/\^_ga/);
  // each category lists its services and cookies in the preferences window
  assert.match(banner, /"cookieTable"/);
  assert.match(banner, /"service": "Google Analytics 4/);
  assert.match(banner, /cc_cookie \(6 months\)/);
});

test("missing language file gives a helpful error", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site", languages: ["xx"] }));
  cpSync(fx("clean"), join(d, "site"), { recursive: true });
  await assert.rejects(async () => main(["generate"], d, quiet), /adding-a-language/);
});

test("every bundled language file has the same keys as en.json", async () => {
  const { readdirSync } = await import("node:fs");
  const dir = join(PKG_ROOT, "i18n");
  const keys = (o: Record<string, unknown>, p = ""): string[] => Object.entries(o).flatMap(([k, v]) => (typeof v === "object" && v ? keys(v as Record<string, unknown>, p + k + ".") : [p + k])).sort();
  const en = keys(JSON.parse(readFileSync(join(dir, "en.json"), "utf8")));
  const required = (k: string) => !k.startsWith("units.") && !k.startsWith("services.");
  const ids = new Set(SERVICES.map((s) => s.id));
  for (const f of readdirSync(dir)) {
    const all = keys(JSON.parse(readFileSync(join(dir, f), "utf8")));
    assert.deepEqual(all.filter(required), en.filter(required), f);
    for (const k of all.filter((k) => k.startsWith("services."))) assert.ok(ids.has(k.slice(9)), `${f}: unknown service ${k}`);
  }
});

test("Open Cookie Database: CSV parsing, filtering, enrichment and stale detection", async () => {
  const csv = 'ID,Platform,Category,Cookie / Data Key name,Domain,Description,Retention period,Data Controller,User Privacy & GDPR Rights Portals,Wildcard match\n' +
    '1,Stripe,Analytics,_ga,,"Distinguishes users, with a comma",2 years,Google,https://x,0\n' +
    '2,Stripe,Analytics,_gid,,Second,1 day,Google,https://x,0\n' +
    '3,Stripe,Analytics,_gat_,,Wild,1 minute,Google,https://x,1\n' +
    '4,Some Other Platform,Marketing,zzz,,Not ours,1 day,X,https://x,0\n';
  const db = buildDb(csv, "test", "2026-01-01");
  assert.deepEqual(Object.keys(db.platforms), ["Stripe"]);
  assert.equal(db.platforms["Stripe"]?.[0]?.description, "Distinguishes users, with a comma");

  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site" }));
  writeFileSync(join(d, "db.csv"), csv);
  cpSync(fx("blocked"), join(d, "site"), { recursive: true });
  await main(["generate"], d, quiet);
  assert.equal(await main(["check", "--no-browser"], d, quiet), 0);
  assert.equal(await main(["update-db", "--file", join(d, "db.csv")], d, quiet), 0);
  assert.equal(await main(["check", "--no-browser"], d, quiet), 1); // cookie list changed: policy is stale
  await main(["generate"], d, quiet);
  assert.equal(await main(["check", "--no-browser"], d, quiet), 0);
  assert.match(readFileSync(join(d, "consent", "policy.en.md"), "utf8"), /_gat_\* \(1 minute\)/);
});

test("a runtime blocker (iubenda auto-blocking) is detected, so unblocked tags are not reported", () => {
  const html = '<script src="https://cs.iubenda.com/autoblocking/1.js"></script><script async src="https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4"></script>';
  const res = scanHtml(html, "i.html");
  const auto = classify(res, cfg);
  assert.equal(auto.externalBlocking, "iubenda auto-blocking");
  assert.deepEqual(auto.unblocked, []);
  assert.ok(ids(auto).includes("iubenda") && ids(auto).includes("ga4"));
  const manual = classify(res, { ...cfg, blocking: "manual" as const });
  assert.equal(manual.unblocked.length, 1);
});

test("generate writes init.js with Consent Mode for Google tags and a theme file", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site", theme: { "--cc-bg": "#101010" } }));
  cpSync(fx("blocked"), join(d, "site"), { recursive: true });
  await main(["generate"], d, quiet);
  const init = readFileSync(join(d, "consent", "init.js"), "utf8");
  assert.match(init, /const MODE = true;/);
  assert.match(init, /gtag\("consent", "default"/);
  assert.match(init, /whenAllowed/);
  assert.match(readFileSync(join(d, "consent", "theme.css"), "utf8"), /--cc-bg: #101010;/);
  cpSync(fx("clean"), join(d, "site"), { recursive: true, force: true });
  rmSync(join(d, "site", "index.html")); writeFileSync(join(d, "site", "index.html"), "<html></html>");
  await main(["generate"], d, quiet);
  assert.match(readFileSync(join(d, "consent", "init.js"), "utf8"), /const MODE = false;/);
});

test("inline loaders gated with consentScan.whenAllowed count as blocked", () => {
  const html = '<script>window.consentScan.whenAllowed("analytics", function(){ var s=document.createElement("script"); s.src="https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4"; document.head.appendChild(s); });</script>';
  const r = classify(scanHtml(html, "a.html"), cfg);
  assert.deepEqual(ids(r), ["ga4"]);
  assert.deepEqual(r.unblocked, []);
});

test("policy always lists the banner's own cc_cookie as a necessary cookie", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site" }));
  cpSync(fx("clean"), join(d, "site"), { recursive: true });
  await main(["generate"], d, quiet);
  const md = readFileSync(join(d, "consent", "policy.en.md"), "utf8");
  assert.match(md, /Cookie consent \(this website\)/);
  assert.match(md, /cc_cookie \(6 months\)/);
  assert.match(md, /No third-party services were detected/);
});

test("runtime analysis: before consent, after reject and unknown hosts", () => {
  const site = "127.0.0.1";
  const none = { requests: ["http://127.0.0.1/app.js", "https://www.googletagmanager.com/gtag/js?id=G-1"], cookies: ["cc_cookie", "_ga"] };
  const acc = { requests: ["https://connect.facebook.net/en_US/fbevents.js", "https://cdn.mystery.io/x.js"], cookies: ["_fbp", "weird_cookie", "cc_cookie"] };
  const rej = { requests: ["https://www.clarity.ms/tag/abc"], cookies: ["cc_cookie"] };
  const f = analyze(none, acc, rej, [site]);
  assert.deepEqual(f.beforeConsent.map((h) => h.service), ["ga4"]);
  assert.deepEqual(f.afterReject.map((h) => h.service), ["clarity"]);
  assert.deepEqual(f.unknownAfterAccept, ["cdn.mystery.io"]);
  const own = analyze({ requests: ["https://data.mysite.test/api"], cookies: [] }, acc, rej, ["mysite.test"]);
  assert.deepEqual(own.beforeConsent, []); // own subdomain is first party
  const unk = analyze({ requests: ["https://api.other.io/x"], cookies: [] }, acc, rej, ["mysite.test"]);
  assert.deepEqual(unk.unknownBeforeConsent, ["api.other.io"]); // nobody classified it: a problem
  assert.ok(hasViolations({ ...own, unknownBeforeConsent: ["api.other.io"] }));
  assert.deepEqual(unk.beforeConsent, []);
  assert.deepEqual(f.unknownCookies, ["weird_cookie"]);
  assert.deepEqual(f.cookiesBeforeConsent, ["_ga"]);
  assert.deepEqual(f.cookiesAfterReject, []);
  assert.ok(hasViolations(f));
  assert.ok(!hasViolations(analyze({ requests: [], cookies: ["cc_cookie"] }, acc, { requests: [], cookies: [] }, [site])));
});

test("one inline script with several providers yields all of them", () => {
  const html = '<script>window.consentScan.whenAllowed("analytics", function(){ s.src="https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4"; c.src="https://www.clarity.ms/tag/x"; });</script>';
  const r = classify(scanHtml(html, "a.html"), cfg);
  assert.deepEqual(ids(r), ["clarity", "ga4"]);
});

test("commented-out tags are ignored; query strings do not create matches", () => {
  const html = '<!-- <script src="https://connect.facebook.net/en_US/fbevents.js"></script> --><img src="/share.png?from=facebook.com/tr">';
  const r = classify(scanHtml(html, "a.html"), cfg);
  assert.deepEqual(r.services, []);
});

test("a tag waiting for the wrong category is reported", () => {
  const html = '<script>window.consentScan.whenAllowed("analytics", function(){ s.src="https://connect.facebook.net/en_US/fbevents.js"; });</script>' +
    '<script type="text/plain" data-category="marketing" src="https://connect.facebook.net/en_US/fbevents.js"></script>';
  const r = classify(scanHtml(html, "a.html"), cfg);
  assert.deepEqual(r.unblocked, []);
  assert.equal(r.mismatched.length, 1);
  assert.equal(r.mismatched[0]?.category, "marketing");
});

test("policy shows at most maxCookiesPerService cookies, banner autoClear keeps all", async () => {
  const csv = "ID,Platform,Category,Cookie / Data Key name,Domain,Description,Retention period,Data Controller,User Privacy & GDPR Rights Portals,Wildcard match\n" +
    Array.from({ length: 5 }, (_, i) => `${i},Hotjar,Analytics,_c${i},,d,1 day,Google,https://x,0`).join("\n") + "\n";
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site", maxCookiesPerService: 2 }));
  writeFileSync(join(d, "db.csv"), csv);
  mkdirSync(join(d, "site"));
  writeFileSync(join(d, "site", "index.html"), '<head></head><script type="text/plain" data-category="analytics" src="https://static.hotjar.com/c/hotjar-1.js"></script>');
  await main(["update-db", "--file", join(d, "db.csv")], d, quiet);
  await main(["generate"], d, quiet);
  const md = readFileSync(join(d, "consent", "policy.en.md"), "utf8");
  // the service's own cookies come first, database entries after (7 in all, 2 shown)
  assert.match(md, /_hjSessionUser_\* \([^)]+\), _hjSession_\* \([^)]+\), and 5 more/);
  const banner = readFileSync(join(d, "consent", "banner.config.js"), "utf8");
  for (let i = 0; i < 5; i++) assert.match(banner, new RegExp(`"_c${i}"`));
});

test("durations from the database are normalised and translated", async () => {
  const { duration } = await import("../src/policy.js");
  const en = JSON.parse(readFileSync(new URL("../../i18n/en.json", import.meta.url), "utf8"));
  const it = JSON.parse(readFileSync(new URL("../../i18n/it.json", import.meta.url), "utf8"));
  assert.equal(duration("2 year", en), "2 years");
  assert.equal(duration("90 Days", en), "90 days");
  assert.equal(duration("Session", en), "session");
  assert.equal(duration("1 years", en), "1 year");
  assert.equal(duration("10 years from set/ update", en), "10 years");
  assert.equal(duration("10 years from set/ update", it), "10 anni");
  assert.equal(duration("until the browser closes", en), "until the browser closes");
  assert.equal(duration("2 year", { ...en, units: undefined }), "2 years");
});

test("theme: arrow gets a visible colour only when it matches its circle", async () => {
  const { arrowFix } = await import("../src/banner.js");
  assert.equal(arrowFix({}), "");
  assert.equal(arrowFix({ "--cc-primary-color": "#111" }), "");
  assert.match(arrowFix({ "--cc-btn-secondary-color": "#15161A", "--cc-toggle-readonly-bg": "#15161a" }), /pm__section-arrow svg/);
  assert.match(arrowFix({ "--cc-primary-color": "#222", "--cc-toggle-readonly-bg": "#222" }), /pm__section-arrow svg/);
});

test("runtime: two services on one host are both reported", () => {
  const acc = { requests: ["https://www.googletagmanager.com/gtag/js?id=G-1", "https://www.googletagmanager.com/gtm.js?id=GTM-1"], cookies: [] };
  const f = analyze({ requests: [], cookies: [] }, acc, { requests: [], cookies: [] }, ["mysite.test"]);
  assert.deepEqual(f.servicesAfterAccept.sort(), ["ga4", "gtm"]);
});

test("runtime: tracker storage is a violation, other storage is to review", () => {
  const none = { requests: [], cookies: [], storage: ["local:_hjSessionUser_123", "local:theme", "session:cart"] };
  const f = analyze(none, none, { requests: [], cookies: [], storage: [] }, ["mysite.test"], { necessaryStorage: ["cart"] });
  assert.deepEqual(f.trackerStorage, ["local:_hjSessionUser_123"]);
  assert.deepEqual(f.storageToReview, ["local:theme"]);
  assert.ok(hasViolations(f));
});

test("services can be included although the static scan cannot see them", () => {
  const r = classify([], { ...cfg, services: { youtube: { include: true } } });
  assert.deepEqual(ids(r), ["youtube"]);
  assert.equal(r.services[0]?.category, "embedded-media");
});

test("a script URL goes to the most specific service", () => {
  assert.equal(serviceForUrl("connect.facebook.net/en_US/fbevents.js")?.id, "meta-pixel");
  assert.equal(serviceForUrl("www.facebook.com/plugins/post.php")?.id, "facebook-embed");
  assert.equal(serviceForUrl("bat.bing.com/bat.js")?.id, "bing-uet");
  assert.equal(serviceForUrl("cdn.example.com/app.js"), undefined);
});

test("service list: unique ids, valid categories, no domain claimed twice", () => {
  const seen = new Map<string, string>();
  for (const s of SERVICES) {
    assert.ok(CATEGORIES.includes(s.category), s.id);
    assert.ok(/^https:\/\//.test(s.policyUrl), s.id);
    for (const d of s.domains) {
      assert.ok(!seen.has(d), `${d}: ${seen.get(d)} and ${s.id}`);
      seen.set(d, s.id);
    }
    for (const f of s.fingerprints) new RegExp(f.replace(/\($/, "\\("));
  }
  assert.equal(new Set(SERVICES.map((s) => s.id)).size, SERVICES.length);
});

test("init on a Nuxt project hooks the check after generate and builds into .output/public", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-nuxt-"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { generate: "nuxt generate" }, dependencies: { nuxt: "^4" } }));
  const logs: string[] = [];
  assert.equal(await main(["init"], dir, { log: (m: string) => logs.push(m), error: (m: string) => logs.push(m) } as never), 0);
  const pj = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.equal(pj.scripts.postgenerate, "consent-scan check");
  assert.equal(pj.scripts.postbuild, undefined);
  assert.equal(JSON.parse(readFileSync(join(dir, "consent.config.json"), "utf8")).buildDir, ".output/public");
  rmSync(dir, { recursive: true, force: true });
});

test("policy controller line skips an empty address", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-ctl-"));
  cpSync(join(PKG_ROOT, "test", "fixtures", "clean"), join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "consent.config.json"), JSON.stringify({ controller: { name: "Me", address: "", email: "me@example.com" } }));
  await main(["generate"], dir, { log() {}, error() {} } as never);
  const md = readFileSync(join(dir, "consent", "policy.en.md"), "utf8");
  assert.match(md, /Controller: Me\. Contact: me@example\.com\./);
  rmSync(dir, { recursive: true, force: true });
});

test("Italian policy: purposes and durations translated", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-it-"));
  cpSync(join(PKG_ROOT, "test", "fixtures", "tracked"), join(dir, "dist"), { recursive: true });
  writeFileSync(join(dir, "consent.config.json"), JSON.stringify({ languages: ["en", "it"] }));
  await main(["generate"], dir, { log() {}, error() {} } as never);
  const md = readFileSync(join(dir, "consent", "policy.it.md"), "utf8");
  assert.match(md, /cc_cookie \(6 mesi\)/);
  assert.match(md, /_ga \(2 anni\)/);
  assert.match(md, /misura come i visitatori usano il sito/);
  assert.match(readFileSync(join(dir, "consent", "policy.en.md"), "utf8"), /_ga \(2 years\)/);
  rmSync(dir, { recursive: true, force: true });
});

test("consent log: off by default, endpoint and banner version in init.js when set", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-log-"));
  cpSync(join(PKG_ROOT, "test", "fixtures", "tracked"), join(dir, "dist"), { recursive: true });
  await main(["generate"], dir, { log() {}, error() {} } as never);
  assert.match(readFileSync(join(dir, "consent", "init.js"), "utf8"), /const LOG_ENDPOINT = "";/);
  writeFileSync(join(dir, "consent.config.json"), JSON.stringify({ consentLog: { endpoint: "https://log.example/log" } }));
  await main(["generate"], dir, { log() {}, error() {} } as never);
  const init = readFileSync(join(dir, "consent", "init.js"), "utf8");
  assert.match(init, /const LOG_ENDPOINT = "https:\/\/log\.example\/log";/);
  assert.match(init, /const BANNER_VERSION = "[0-9a-f]{12}";/);
  assert.match(init, /onFirstConsent: .*logConsent\(logAction\)/);
  rmSync(dir, { recursive: true, force: true });
});

test("consent log on PHP hosting: one setting, the check adds the file, the policy names the retention", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-php-"));
  cpSync(fx("blocked"), join(d, "dist"), { recursive: true });
  const php = join(d, "dist", "consent-log.php");
  const config = (consentLog: unknown) => writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", languages: ["en", "it"], consentLog }));
  const file = (name: string) => readFileSync(join(d, "consent", name), "utf8");

  config({ endpoint: "https://log.example/log" });
  await main(["generate"], d, quiet);
  await main(["check", "--no-browser"], d, quiet);
  assert.equal(existsSync(php), false);
  assert.match(file("policy.en.md"), /As proof of your choice/);
  assert.doesNotMatch(file("policy.en.md"), /deleted after/);

  config({ php: true });
  await main(["generate"], d, quiet);
  assert.equal(existsSync(php), false, "generate leaves the build alone");
  assert.match(file("init.js"), /const LOG_ENDPOINT = "\/consent-log\.php";/);
  assert.match(file("policy.en.html"), /deleted after 36 months/);
  assert.match(file("policy.it.md"), /cancellate dopo 36 mesi/);
  await main(["check", "--no-browser"], d, quiet);
  assert.match(readFileSync(php, "utf8"), /const KEEP_MONTHS = 36;/);

  config({ php: true, keepMonths: 0, endpoint: "/shop/consent-log.php" });
  await main(["generate"], d, quiet);
  await main(["check", "--no-browser"], d, quiet);
  assert.match(readFileSync(php, "utf8"), /const KEEP_MONTHS = 0;/);
  assert.match(file("init.js"), /const LOG_ENDPOINT = "\/shop\/consent-log\.php";/);
  assert.doesNotMatch(file("policy.en.md"), /deleted after/);

  config({ php: true, ipHeader: "CF-Connecting-IP" });
  await main(["check", "--no-browser"], d, quiet);
  assert.match(readFileSync(php, "utf8"), /const IP_HEADER = 'CF-Connecting-IP';/);

  config({ php: true, ipHeader: "x'; evil();" });
  await assert.rejects(main(["check", "--no-browser"], d, quiet), /ipHeader/);
  config({ php: true, keepMonths: "1; evil()" });
  await assert.rejects(main(["check", "--no-browser"], d, quiet), /keepMonths/);
  rmSync(d, { recursive: true, force: true });
});

test("check without consent.config.json says how to start", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  cpSync(fx("blocked"), join(d, "dist"), { recursive: true });
  const errors: string[] = [];
  assert.equal(await main(["check", "--no-browser"], d, { log() {}, error: (s: string) => errors.push(s) }), 1);
  assert.match(errors.join("\n"), /no consent\.config\.json.*consent-scan init/);
});

test("check ok line separates services that wait for consent from necessary ones; provider override", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test", buildDir: "site", services: { matomo: { include: true, provider: "Me (self-hosted)" } } }));
  cpSync(fx("blocked"), join(d, "site"), { recursive: true });
  await main(["generate"], d, quiet);
  const logs: string[] = [];
  assert.equal(await main(["check", "--no-browser"], d, { log: (s: string) => logs.push(s), error() {} }), 0);
  assert.match(logs.join("\n"), /ok \(\d+ service\(s\) classified: \d+ waits? for consent, 1 necessary, loads without consent\)/);
  assert.match(readFileSync(join(d, "consent", "policy.en.md"), "utf8"), /Matomo.*\| Me \(self-hosted\) \|/);
});

test("astro integration: injects the banner and stops the build on problems", async () => {
  const { default: consentScan } = await import("../src/astro.js");
  const { pathToFileURL } = await import("node:url");
  const d = mkdtempSync(join(tmpdir(), "cs-"));
  writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl: "https://mysite.test" }));
  cpSync(fx("tracked"), join(d, "dist"), { recursive: true });
  await main(["generate", "--dir", join(d, "dist")], d, quiet);
  const logger = { info() {}, warn() {}, error() {} };
  const injected: [string, string][] = [];
  const middleware: { entrypoint: string | URL; order: string }[] = [];
  const plugins: any[] = [];
  const integ = consentScan();
  integ.hooks["astro:config:setup"]!({ config: { root: pathToFileURL(d + "/") }, command: "build", logger,
    injectScript: (s, c) => injected.push([s, c]), addMiddleware: (m) => middleware.push(m), updateConfig: (c) => plugins.push(...c.vite.plugins) });
  // CSS only survives the build in "page-ssr"; the banner script is a "page" script
  const ssr = injected.find(([st]) => st === "page-ssr")?.[1] ?? "";
  assert.match(ssr, /cookieconsent\.css/);
  assert.match(ssr, /theme\.css/);
  const page = injected.find(([st]) => st === "page")?.[1] ?? "";
  assert.match(page, /init\.js/);
  assert.doesNotMatch(page, /\.css/);
  assert.equal(middleware[0]?.order, "pre");
  const plugin = plugins[0];
  const id = plugin.resolveId("virtual:consent-scan/head");
  assert.match(plugin.load(id), /gtag\(\\"consent\\", \\"default\\"/);
  // the middleware puts head.html right after <head>, before the page's own scripts
  const { onRequest } = await import("../src/astro-middleware.js").catch(() => ({ onRequest: null as any }));
  assert.equal(onRequest, null); // needs the virtual module: only importable inside Astro/Vite
  // the tracked fixture loads trackers without consent: the build must stop
  await assert.rejects(integ.hooks["astro:build:done"]!({ dir: pathToFileURL(join(d, "dist") + "/"), logger }), /consent-scan check failed/);
  // "warn" reports without stopping
  const warn = consentScan({ check: "warn" });
  warn.hooks["astro:config:setup"]!({ config: { root: pathToFileURL(d + "/") }, command: "build", injectScript() {}, addMiddleware() {}, updateConfig() {}, logger });
  await warn.hooks["astro:build:done"]!({ dir: pathToFileURL(join(d, "dist") + "/"), logger });
});

test("consent log on PHP hosting: a site in a folder sends the choices to that folder", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-php-folder-"));
  mkdirSync(join(d, "dist", "assets"), { recursive: true });
  writeFileSync(join(d, "dist", "assets", "app.js"), "");
  writeFileSync(join(d, "dist", "index.html"), '<script src="/shop/assets/app.js"></script>');
  const check = async (siteUrl: string) => {
    writeFileSync(join(d, "consent.config.json"), JSON.stringify({ siteUrl, consentLog: { php: true } }));
    await main(["generate"], d, quiet);
    const lines: string[] = [];
    const code = await main(["check", "--no-browser"], d, { log: (l) => lines.push(l), error: (l) => lines.push(l) });
    return { code, text: lines.join("\n") };
  };
  const wrong = await check("https://mysite.test");
  assert.equal(wrong.code, 1);
  assert.match(wrong.text, /built for the folder \/shop, but the banner sends the choices to \/consent-log\.php/);
  assert.equal((await check("https://mysite.test/shop/")).code, 0);
  assert.match(readFileSync(join(d, "consent", "init.js"), "utf8"), /LOG_ENDPOINT = "\/shop\/consent-log\.php"/);
  rmSync(d, { recursive: true, force: true });
});
