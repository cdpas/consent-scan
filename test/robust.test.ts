import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { option } from "../src/commands/args.js";
import { buildFolder } from "../src/commands/folder.js";
import { serviceForUrl } from "../src/classify.js";
import { CONFIG_FILE, DEFAULT_CONFIG, loadConfig } from "../src/config.js";
import { findInFile } from "../src/migrate.js";
import { analyze } from "../src/runtime/analyze.js";
import { serve } from "../src/runtime/serve.js";
import { scanHtml } from "../src/scan.js";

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
  assert.deepEqual(scanHtml("<script>" + code).map((r) => r.tag), ["script", "iframe"]);
  assert.deepEqual(scanHtml('<script type="text/plain" data-category="marketing">' + code).map((r) => r.tag), ["script"]);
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
  assert.equal(analyze(fonts, nothing, fonts, [], { ignore: ["fonts.googleapis.com"] }).beforeConsent.length, 0);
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
  assert.equal(await main(["check"], d, out), 0);
  writeFileSync(join(d, CONFIG_FILE), "{ oops");
  assert.throws(() => loadConfig(d), /consent\.config\.json is not valid JSON/);
});
