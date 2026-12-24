import test from "node:test";
import assert from "node:assert/strict";
import { serialize } from "../src/banner.js";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { option } from "../src/commands/args.js";
import { buildFolder } from "../src/commands/folder.js";
import { SERVICES, classify, serviceForUrl } from "../src/classify.js";
import { CONFIG_FILE, DEFAULT_CONFIG, loadConfig } from "../src/config.js";
import { outputs } from "../src/generate.js";
import { findInFile } from "../src/migrate.js";
import { PKG_ROOT } from "../src/paths.js";
import { analyze } from "../src/runtime/analyze.js";
import { serve } from "../src/runtime/serve.js";
import { scanDir, scanHtml } from "../src/scan.js";

const temp = () => mkdtempSync(join(tmpdir(), "cs-rob-"));
const nothing = { requests: [], cookies: [] };

test("scan reads tags like a browser: '>' in a value, repeated attributes", () => {
  const [a] = scanHtml('<script data-x="a > b" src="https://static.hotjar.com/x.js"></script>');
  assert.equal(a?.url, "https://static.hotjar.com/x.js");
  const [b] = scanHtml('<iframe src="https://player.vimeo.com/video/1" src="/local.html"></iframe>');
  assert.equal(b?.url, "https://player.vimeo.com/video/1");
});

test("a tag written by a script is found, unless that script waits for consent", () => {
  const code = `document.write('<iframe src="https://widget.unknown.test/x"></iframe>');</script>`;
  assert.ok(scanHtml("<script>" + code).some((r) => r.tag === "iframe" && !r.blocked && r.inFile));
  assert.ok(scanHtml('<script type="text/plain" data-category="marketing">' + code).every((r) => r.blocked));
});

test("a service address in a query string is not that service", () => {
  assert.equal(serviceForUrl("https://example.com/out?to=https://static.hotjar.com/x.js"), undefined);
  assert.deepEqual(findInFile("a.js", 'open("https://example.com/out?to=static.hotjar.com");', DEFAULT_CONFIG), []);
});

test("runtime follows the config: changed, disabled and ignored services, cookies of own hosts", () => {
  const fonts = { requests: ["https://fonts.googleapis.com/css?family=X"], cookies: [] };
  assert.equal(analyze(fonts, nothing, fonts, []).beforeConsent.length, 1);
  assert.equal(analyze(fonts, nothing, fonts, [], { services: { "google-fonts": { category: "necessary" } } }).beforeConsent.length, 0);
  assert.equal(analyze(fonts, nothing, fonts, [], { services: { "google-fonts": { enabled: false } } }).afterReject.length, 0);
  assert.equal(analyze(fonts, nothing, fonts, [], { ignore: ["fonts.googleapis.com"] }).beforeConsent.length, 1, "a known service has its own settings");
  const cdn = { requests: ["https://cdn.lib.example/a.js"], cookies: [] };
  assert.deepEqual(analyze(cdn, nothing, cdn, [], { ignore: ["cdn.lib.example"] }).unknownBeforeConsent, []);
  const own = { hosts: { "api.shop.test": { category: "necessary" as const, cookies: [{ name: "shop_*", duration: "session" }] } } };
  const f = analyze({ requests: [], cookies: ["shop_cart"] }, { requests: [], cookies: ["shop_cart"] }, nothing, [], own);
  assert.deepEqual([f.cookiesBeforeConsent, f.unknownCookies], [[], []]);
});

test("runtime test server: a broken address gets an error page, the server keeps running", async () => {
  const d = temp();
  writeFileSync(join(d, "index.html"), "home");
  const s = await serve(d);
  try {
    assert.equal((await fetch(s.url + "/%E0%A4%A")).status, 400);
    assert.equal(await (await fetch(s.url + "/")).text(), "home");
  } finally { s.close(); }
});

test("options: --dir can be absolute, a missing value is an error", () => {
  const d = temp();
  mkdirSync(join(d, "site"));
  for (const dir of ["site", join(d, "site")]) assert.equal(buildFolder(["runtime", "--dir", dir], DEFAULT_CONFIG, d), join(d, "site"));
  assert.throws(() => option(["scan", "--dir", "--json"], "--dir"), /--dir needs a value/);
});

test("check accepts generated files with Windows line endings; a broken config names the file", async () => {
  const d = temp();
  const out = { log() {}, error() {} };
  mkdirSync(join(d, "dist", "blog"), { recursive: true });
  writeFileSync(join(d, "dist", "blog", "index.html"), '<script type="text/plain" data-category="analytics" src="https://static.hotjar.com/x.js"></script>');
  await main(["init"], d, out);
  await main(["generate"], d, out);
  const file = join(d, "consent", "cookies.json");
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes('"blog/index.html"'));
  writeFileSync(file, text.replace(/\n/g, "\r\n"));
  assert.equal(await main(["check", "--no-browser"], d, out), 0);
  writeFileSync(join(d, CONFIG_FILE), "{ oops");
  assert.throws(() => loadConfig(d), /consent\.config\.json is not valid JSON/);
});

const cfg = { ...DEFAULT_CONFIG, siteUrl: "https://www.mysite.test" };
const scan = (html: string, c = cfg) => classify(scanHtml(html, "x.html"), c);
const services = (html: string) => scan(html).services.map((s) => s.service.id).sort();
const unblocked = (html: string) => scan(html).unblocked.map((u) => u.service.id);

test("scan finds what loads without a script or iframe address: styles, object, srcset, srcdoc, lazy-loading libraries", () => {
  assert.deepEqual(unblocked('<style>/* @import url(https://static.hotjar.com/a) */ @import url("https://fonts.googleapis.com/css2?family=X");</style>'), ["google-fonts"]);
  assert.deepEqual(unblocked('<object data="https://www.youtube.com/embed/x"></object>'), ["youtube"]);
  assert.deepEqual(scan('<img srcset="https://a.pics.test/1.jpg 1x, https://b.pics.test/2.jpg 2x">').images.map((i) => i.host), ["a.pics.test", "b.pics.test"]);
  assert.deepEqual(unblocked('<iframe srcdoc="&lt;script src=&quot;https://static.hotjar.com/a.js&quot;&gt;&lt;/script&gt;"></iframe>'), ["hotjar"]);
  assert.deepEqual(unblocked('<img class="lazyload" data-src="https://www.facebook.com/tr?id=1">'), ["meta-pixel"]);
  assert.deepEqual(unblocked('<iframe class="x lazyload" data-src="https://www.youtube.com/embed/x"></iframe>'), ["youtube"]);
  assert.deepEqual(unblocked('<iframe class="video" data-src="https://www.youtube.com/embed/x"></iframe>'), []);
});

test("stylesheets of the build: fonts need a decision, pictures are only a note", () => {
  const d = temp();
  writeFileSync(join(d, "index.html"), '<link rel="stylesheet" href="/a.css">');
  writeFileSync(join(d, "a.css"), '@font-face { src: url(https://fonts.gstatic.com/s/x) } .a { background: url("https://pics.test/a.png") }');
  const r = classify(scanDir(d), cfg);
  assert.deepEqual([r.unblocked.map((u) => u.service.id), r.images.map((i) => i.host), r.unclassified], [["google-fonts"], ["pics.test"], []]);
  const [f] = findInFile("src/app.scss", '// @import "https://static.hotjar.com/a";\n@import "https://fonts.googleapis.com/css?family=X";\n@import "https://fonts.googleapis.com/css?family=Y";', cfg);
  assert.deepEqual([f?.line, f?.kind, f?.service], [2, "font", "Google Fonts"]);
});

test("services are told apart: Google Ads from Analytics, Facebook's SDK from the pixel, words from ids", () => {
  const ads = '<script async src="https://www.googletagmanager.com/gtag/js?id=AW-123456789"></script><script>function gtag(){dataLayer.push(arguments)}gtag("config","AW-123456789")</script>';
  assert.deepEqual(services(ads), ["google-ads"]);
  assert.equal(serviceForUrl("https://www.googletagmanager.com/gtag/js?l=dl&id=G-ABC123")?.id, "ga4");
  for (const sdk of ["https://connect.facebook.net/en_US/sdk.js", "//connect.facebook.net/it_IT/sdk.js#xfbml=1", "//connect.facebook.net/el_GR/all.js"]) {
    assert.deepEqual(services(`<script src="${sdk}"></script>`), ["facebook-embed"]);
    assert.deepEqual(services(`<script>s.src="${sdk}"</script>`), ["facebook-embed"]);
  }
  assert.deepEqual(services('<script>s.src="https://connect.facebook.net/en_US/fbevents.js"</script>'), ["meta-pixel"]);
  assert.deepEqual(services('<script>const photo = "IMG-1234567.jpg"; xhj(1)</script>'), []);
});

test("the generated head snippet is not a Google service, so removing Google Analytics removes it from the policy", () => {
  const ga = scan('<script src="https://www.googletagmanager.com/gtag/js?id=G-ABC1234"></script>');
  assert.deepEqual(services(outputs(ga, cfg, ".")["head.html"]!), []);
});

test("the site's own domain counts with and without www, and with subdomains", () => {
  assert.deepEqual(scan('<script src="https://mysite.test/a.js"></script><script src="https://static.mysite.test/b.js"></script>').unclassified, []);
  assert.equal(scan('<script src="https://notmysite.test/a.js"></script>').unclassified.length, 1);
});

test("hosts can be included although the static scan cannot see them", () => {
  const r = classify([], { ...cfg, hosts: { "chat.acme.test": { name: "Acme chat", category: "preferences", include: true }, "x.test": { category: "marketing" } } });
  assert.deepEqual(r.services.map((s) => s.service.name), ["Acme chat"]);
});

test("check: fails without pages or without a policy per language, does not fail for a new page, notes other settings", async () => {
  const d = temp();
  const log: string[] = [];
  const out = { log: (s: string) => { log.push(s); }, error: (s: string) => { log.push(s); } };
  mkdirSync(join(d, "dist"));
  await main(["init"], d, out);
  assert.equal(await main(["check", "--no-browser"], d, out), 1);
  assert.match(log.at(-1)!, /no HTML pages/);
  const page = '<script type="text/plain" data-category="analytics" src="https://static.hotjar.com/x.js"></script>';
  writeFileSync(join(d, "dist", "index.html"), page);
  await main(["generate"], d, out);
  writeFileSync(join(d, "dist", "new.html"), page);
  log.length = 0;
  assert.equal(await main(["check", "--no-browser"], d, out), 0);
  assert.match(log[0]!, /"controller".*example name/);
  assert.equal(log.length, 2);
  const config = JSON.parse(readFileSync(join(d, CONFIG_FILE), "utf8"));
  writeFileSync(join(d, CONFIG_FILE), JSON.stringify({ ...config, floatingButton: false }));
  assert.equal(await main(["check", "--no-browser"], d, out), 0);
  assert.ok(log.some((l) => /other settings/.test(l)));
  writeFileSync(join(d, CONFIG_FILE), JSON.stringify({ ...config, languages: ["en", "it"] }));
  assert.equal(await main(["check", "--no-browser"], d, out), 1);
});

test("--help after a command shows the help and changes nothing", async () => {
  const d = temp();
  for (const flag of ["--help", "-h"]) {
    let text = "";
    assert.equal(await main(["init", flag], d, { log: (m) => { text += m; }, error() {} }), 0);
    assert.match(text, /consent-scan init/);
  }
  assert.deepEqual(readdirSync(d), []);
});

test("init adds the check after an existing postbuild", async () => {
  const d = temp();
  writeFileSync(join(d, "package.json"), JSON.stringify({ scripts: { postbuild: "cp a b" } }));
  for (let i = 0; i < 2; i++) await main(["init"], d, { log() {}, error() {} });
  assert.equal(JSON.parse(readFileSync(join(d, "package.json"), "utf8")).scripts.postbuild, "cp a b && consent-scan check");
});

test("astro add: the package itself exports the integration, and init does not ask for it again", async () => {
  // "npx astro add consent-scan" writes: import consentScan from 'consent-scan'
  const name = "consent-scan";
  const integration = (await import(name)).default;
  assert.equal(integration().name, "consent-scan");
  assert.equal(integration, (await import(`${name}/astro`)).default);

  const d = temp();
  const hint = async () => {
    const lines: string[] = [];
    await main(["init"], d, { log: (m) => { lines.push(m); }, error() {} });
    return lines.some((l) => l.includes("add the integration"));
  };
  writeFileSync(join(d, "package.json"), JSON.stringify({ dependencies: { astro: "^7.0.0" } }));
  writeFileSync(join(d, "astro.config.mjs"), "export default {};");
  assert.equal(await hint(), true);
  writeFileSync(join(d, "astro.config.mjs"), "import consentScan from 'consent-scan';\nexport default { integrations: [consentScan()] };");
  assert.equal(await hint(), false);
});

test("init adds files that are missing and keeps the others", async () => {
  const d = temp();
  mkdirSync(join(d, "consent"));
  writeFileSync(join(d, "consent", "banner.config.js"), "mine");
  await main(["init"], d, { log() {}, error() {} });
  assert.equal(readFileSync(join(d, "consent", "banner.config.js"), "utf8"), "mine");
  assert.match(readFileSync(join(d, "consent", "init.js"), "utf8"), /CookieConsent\.run/);
});

test("the docs give the real number of services", () => {
  for (const f of ["README.md", "demo/index.html"])
    for (const [, n] of readFileSync(join(PKG_ROOT, f), "utf8").matchAll(/(\d+) (?:known )?services\b/g)) assert.equal(Number(n), SERVICES.length, f);
});

test("cookie names with quotes, slashes and backslashes stay valid code", () => {
  const names = [/^a"b.*$/, /^a\/b$/, /^a\\b\.c$/];
  const code = serialize({ names: names.map((name) => ({ name })) }).replace("export default", "return");
  assert.deepEqual((new Function(code)() as { names: { name: RegExp }[] }).names.map((n) => String(n.name)), names.map(String));
});
