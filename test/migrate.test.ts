import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, mkdirSync, copyFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PKG_ROOT } from "../src/paths.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { blockIframe, blockScript, findInFile, migrate } from "../src/migrate.js";
import { scanDir } from "../src/scan.js";
import { classify } from "../src/classify.js";
import { main } from "../src/cli.js";

const fixture = join(PKG_ROOT, "test", "fixtures", "migrate");
const cfg = { ...DEFAULT_CONFIG, siteUrl: "https://mysite.test", buildDir: "dist" };
const copy = () => { const d = mkdtempSync(join(tmpdir(), "cs-mig-")); cpSync(fixture, d, { recursive: true }); return d; };
const key = (f: { file: string; line: number; kind: string }) => `${f.file}:${f.line} ${f.kind}`;

test("migrate: finds every place in the source, skips build output, node_modules, comments, code samples and handled code", () => {
  const d = copy();
  const tag = '<script src="https://www.googletagmanager.com/gtag/js?id=G-X"></script>';
  for (const sub of ["dist", "node_modules/x", ".astro"]) { mkdirSync(join(d, sub), { recursive: true }); writeFileSync(join(d, sub, "index.html"), tag); }
  const { findings } = migrate(d, cfg, { buildDir: join(d, "dist") });
  const k = findings.map(key);
  for (const e of [
    "index.html:3 script", "index.html:9 script", "index.html:10 pixel", "index.html:11 font", "index.html:12 unknown-host",
    "index.html:13 script", "index.html:14 script", "index.html:16 category", "index.html:20 iframe",
    "cookiebot.html:1 old-manager", "cookiebot.html:2 script", "cookiebot.html:3 iframe",
    "src/layouts/Base.astro:7 old-manager", "src/layouts/Base.astro:8 script", "src/layouts/Base.astro:9 script",
    "src/layouts/Base.astro:12 code", "src/layouts/Base.astro:17 iframe",
    "src/components/Video.vue:2 package", "src/components/Video.vue:5 iframe",
    "src/components/Page.tsx:2 package", "src/components/Page.tsx:7 script", "src/components/Page.tsx:8 iframe",
    "src/tracking.js:4 code", "content/post.md:6 shortcode", "content/post.md:8 iframe",
    "nuxt.config.ts:4 font", "nuxt.config.ts:7 head-config",
  ]) assert.ok(k.includes(e), `missing ${e}`);
  const files = new Set(findings.map((f) => f.file));
  for (const f of ["dist/index.html", "node_modules/x/index.html", ".astro/index.html", "src/consented.js", "README.md", "src/components/Footer.astro"]) assert.ok(!files.has(f), `should skip ${f}`);
  assert.ok(!k.some((x) => x.startsWith("index.html:15") || x.startsWith("index.html:17") || x.startsWith("index.html:18") || x.startsWith("index.html:21")), "blocked, necessary and commented-out tags are fine");
  assert.ok(!k.some((x) => x.startsWith("content/post.md:1")), "fenced and inline code in Markdown is ignored");
  assert.ok(!k.includes("nuxt.config.ts:6 head-config"), "a head-config script that already waits is fine");
  assert.ok(!k.some((x) => x.startsWith("src/tracking.js:1")), "JS comments are ignored");
  // react-ga4 is imported in two files: one finding, in the file that starts it
  assert.equal(findings.filter((f) => f.kind === "package" && f.message.startsWith("react-ga4")).length, 1);
  assert.match(findings.find((f) => f.file === "src/components/Page.tsx" && f.kind === "package")!.message, /Also imported in 1 other file/);
  // the Next.js <Script> component is reported, never changed
  assert.equal(findings.find((f) => key(f) === "src/components/Page.tsx:7 script")!.fixable, false);
});

test("migrate --fix: changes scripts and iframes, leaves the rest, and the fixed pages pass the build check", () => {
  const d = copy();
  const r = migrate(d, cfg, { buildDir: join(d, "dist"), fix: true });
  assert.deepEqual(r.fixedFiles.sort(), ["content/post.md", "cookiebot.html", "index.html", "src/components/Page.tsx", "src/components/Video.vue", "src/layouts/Base.astro"]);
  assert.ok(r.findings.every((f) => !f.fixable), "nothing fixable is left");
  const html = readFileSync(join(d, "index.html"), "utf8");
  assert.match(html, /<script type="text\/plain" data-category="analytics" async src="https:\/\/www\.googletagmanager\.com\/gtag\/js/);
  assert.match(html, /<script type="text\/plain" data-category="marketing">!function/);
  assert.match(html, /<script type="text\/plain" data-category="analytics" data-type="module" src="https:\/\/us\.i\.posthog\.com/);
  assert.match(html, /<script type="text\/plain" data-category="analytics" src="https:\/\/static\.hotjar\.com/);
  assert.match(html, /<script type="text\/plain" data-category="marketing" src="https:\/\/connect\.facebook\.net/);
  assert.match(html, /<iframe width="560" height="315" data-src="https:\/\/www\.youtube\.com\/embed\/abc"/);
  assert.match(html, /<!-- <script src="https:\/\/www\.googletagmanager\.com\/gtm\.js/, "comments untouched");
  assert.match(html, /<noscript><img [^>]*facebook\.com\/tr/, "the pixel is reported, not deleted");
  const astro = readFileSync(join(d, "src/layouts/Base.astro"), "utf8");
  assert.match(astro, /<script data-category="analytics" type="text\/plain" class="_iub_cs_activate" data-iub-purposes="4" data-src="https:\/\/www\.googletagmanager\.com/);
  assert.match(astro, /<script type="text\/plain" data-category="analytics" is:inline src="https:\/\/www\.clarity\.ms/);
  assert.match(astro, /<iframe class="_iub_cs_activate" data-src="https:\/\/www\.youtube\.com\/embed\/xyz" width="560">/);
  assert.match(readFileSync(join(d, "cookiebot.html"), "utf8"), /<iframe data-src="https:\/\/www\.youtube\.com\/embed\/abc" data-cookieconsent="marketing">/);
  assert.match(readFileSync(join(d, "src/components/Page.tsx"), "utf8"), /<iframe data-src="https:\/\/www\.google\.com\/maps\/embed\?pb=1" width=\{600\}/);
  assert.match(readFileSync(join(d, "content/post.md"), "utf8"), /```html\n<iframe src="https:\/\/www\.youtube\.com\/embed\/sample">/, "code samples untouched");
  // running it again changes nothing
  const again = migrate(d, cfg, { buildDir: join(d, "dist"), fix: true });
  assert.deepEqual(again.fixedFiles, []);
  // the fixed HTML, as a build: only the no-JS pixel and the font are left (both need a decision by hand)
  const b = join(d, "build-test");
  mkdirSync(b);
  copyFileSync(join(d, "index.html"), join(b, "index.html"));
  copyFileSync(join(d, "cookiebot.html"), join(b, "cookiebot.html"));
  const c = classify(scanDir(b), { ...cfg, blocking: "manual" });
  assert.deepEqual(c.unblocked.map((u) => `${u.service.id}:${u.item.tag}`).sort(), ["google-fonts:link", "meta-pixel:img"]);
  assert.deepEqual(c.mismatched, []);
});

test("blockScript and blockIframe", () => {
  assert.equal(blockScript('<script async src="x">', "analytics", false), '<script type="text/plain" data-category="analytics" async src="x">');
  assert.equal(blockScript('<script type="text/javascript" src="x">', "analytics", false), '<script type="text/plain" data-category="analytics" src="x">');
  assert.equal(blockScript("<script type='module' src=x>", "marketing", false), '<script type="text/plain" data-category="marketing" data-type="module" src=x>');
  assert.equal(blockScript('<script src="x">', "analytics", true), '<script is:inline type="text/plain" data-category="analytics" src="x">');
  assert.equal(blockScript('<script is:inline src="x">', "analytics", true), '<script type="text/plain" data-category="analytics" is:inline src="x">');
  assert.equal(blockScript('<script type="text/plain" data-category="analytics" src="x">', "marketing", false), '<script type="text/plain" data-category="marketing" src="x">');
  assert.equal(blockScript('<script type="text/plain" data-cookieconsent="statistics" src="x">', "analytics", false), '<script data-category="analytics" type="text/plain" data-cookieconsent="statistics" src="x">');
  assert.equal(blockIframe('<iframe src="https://www.youtube.com/embed/a">'), '<iframe data-src="https://www.youtube.com/embed/a">');
  assert.equal(blockIframe('<iframe src="data:x" suppressedsrc="https://y">'), '<iframe data-src="https://y">');
});

test("findInFile: Vue/Svelte/Astro component code is code, not markup", () => {
  const vue = findInFile("A.vue", `<script setup>\nconst u = "https://www.youtube.com/embed/x";\n</script>\n<template><iframe :src="u"></iframe></template>`, cfg);
  assert.deepEqual(vue.map((f) => f.kind), ["code"]);
  const astro = findInFile("A.astro", `---\nconst x = 1;\n---\n<script>\nconsole.log("no tracker");\n</script>`, cfg);
  assert.deepEqual(astro, []);
  const wrapped = findInFile("a.js", `consentScan.whenAllowed("analytics", () => load("https://static.hotjar.com/c/hotjar-1.js"));`, cfg);
  assert.deepEqual(wrapped, []);
  const disabled = findInFile("a.html", `<script src="https://static.hotjar.com/c/hotjar-1.js"></script>`, { ...cfg, services: { hotjar: { enabled: false } } });
  assert.deepEqual(disabled, []);
});

test("cli: migrate prints the places and the summary; --json lists them", async () => {
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
  assert.equal(await main(["migrate"], fixture, out), 0);
  const text = lines.join("\n");
  assert.match(text, /index\.html\n {2}3:1 {2}Google Analytics 4 script runs before consent/);
  assert.match(text, /change: <script type="text\/plain" data-category="analytics" async/);
  assert.match(text, /Hosts consent-scan does not know[^\n]*\n {2}cdn\.unknown-tracker\.io {2}1 place/);
  assert.match(text, /place\(s\) to change, \d+ of them with "npx consent-scan migrate --fix"/);
  lines.length = 0;
  assert.equal(await main(["migrate", "--json"], fixture, out), 0);
  const j = JSON.parse(lines.join("\n"));
  assert.ok(j.findings.length > 20);
  assert.ok(!("start" in j.findings[0]));
  lines.length = 0;
  await main(["migrate", "--src", "src/components"], fixture, out);
  assert.ok(lines.join("\n").includes("Page.tsx") && !lines.join("\n").includes("index.html"));
});
