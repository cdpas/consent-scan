import test from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, mkdirSync, copyFileSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PKG_ROOT } from "../src/paths.js";
import { DEFAULT_CONFIG } from "../src/config.js";
import { findInFile, migrate } from "../src/migrate.js";
import { blockIframe, blockScript } from "../src/migrate/fix.js";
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
  assert.match(readFileSync(join(d, "content/post.md"), "utf8"), /```html\r?\n<iframe src="https:\/\/www\.youtube\.com\/embed\/sample">/, "code samples untouched");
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
  assert.equal(blockScript("<script type='module' src=x>", "marketing", false), `<script type="text/plain" data-category="marketing" data-type='module' src=x>`);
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

/** A one-page project: run --fix on it, return the page and the findings. */
function fixPage(html: string, extra: Record<string, string> = {}) {
  const d = mkdtempSync(join(tmpdir(), "cs-mig-"));
  writeFileSync(join(d, "index.html"), html);
  for (const [n, t] of Object.entries(extra)) writeFileSync(join(d, n), t);
  const r = migrate(d, cfg, { fix: true });
  return { d, ...r, html: readFileSync(join(d, "index.html"), "utf8") };
}
const load = (u: string) => `var e=document.createElement("script");e.src="${u}";document.head.appendChild(e);`;
const GA = load("https://www.googletagmanager.com/gtag/js?id=G-ABC123DEF4");
const GTM = load("https://www.googletagmanager.com/gtm.js?id=GTM-ABCD");
const CLARITY = load("https://www.clarity.ms/tag/abc");
const PIXEL = load("https://connect.facebook.net/en_US/fbevents.js");

test("--fix leaves a script alone when code outside its category uses its helpers", () => {
  const helper = `<script>window.__afterIdle = function (fn) { setTimeout(fn, 1); };\n${GA}${CLARITY}</script>`;
  const r = fixPage(`${helper}\n<script>window.__afterIdle(function () { ${GTM} });</script>`);
  assert.ok(r.html.startsWith(helper), "the shared script is unchanged");
  assert.match(r.html, /<script type="text\/plain" data-category="marketing">window\.__afterIdle/);
  const f = r.findings.find((x) => x.line === 1)!;
  assert.equal(f.service, "Google Analytics 4, Microsoft Clarity", "one finding per script");
  assert.match(f.message, /index\.html:3 uses "__afterIdle"/);
  // used by the same category only: safe
  assert.match(fixPage(`${helper}\n<script>window.__afterIdle(function () { ${CLARITY} });</script>`).html, /^<script type="text\/plain" data-category="analytics">window\.__afterIdle/);
  // every caller checks that it exists: safe
  for (const use of ["if (window.__afterIdle) window.__afterIdle(run);", "window.__afterIdle && window.__afterIdle(run);", "window.__afterIdle?.(run);", 'if (typeof window.__afterIdle === "function") { window.__afterIdle(run); }'])
    assert.match(fixPage(helper, { "app.js": use }).html, /^<script type="text\/plain"/, use);
  // used from a module or an event handler
  assert.equal(fixPage(helper, { "app.js": "window.__afterIdle(run);" }).html, helper);
  const top = `<script>function openMap(id) { return id; }\n${GA}</script>\n<button onclick="openMap(1)">Map</button>`;
  assert.equal(fixPage(top).html, top);
  // a local function with the same name is not the global
  assert.match(fixPage(`<script>function openMap(id) { return id; }\n${GA}</script>`, { "app.js": "function openMap() {}\nopenMap();" }).html, /^<script type="text\/plain"/);
});

test("--fix: a script left alone keeps the helpers it uses available", () => {
  // 3 stays (its own helper is used by app.js), so 1, which it depends on, must stay too
  const page = `<script>window.one = function () {};\n${GA}</script>\n<script>window.one(); window.two = function () {};\n${CLARITY}</script>`;
  assert.equal(fixPage(page, { "app.js": "window.two();" }).html, page);
});

test("--fix leaves scripts alone that mix categories or do other work on the page; tracker calls elsewhere count as use", () => {
  const mixed = `<script>${GA}${PIXEL}</script>`;
  const r = fixPage(mixed);
  assert.equal(r.html, mixed);
  assert.equal(r.findings.length, 1);
  assert.match(r.findings[0]!.message, /Google Analytics 4: analytics, Meta Pixel: marketing\)\. Split it/);
  // already marked with one of the two: --fix must not switch back and forth
  const marked = `<script type="text/plain" data-category="analytics">${GA}${PIXEL}</script>`;
  assert.equal(fixPage(marked).html, marked);
  const menu = `<script>${GA} document.querySelector(".menu").classList.add("ready");</script>`;
  assert.equal(fixPage(menu).html, menu);
  const pixel = `<script>!function(f,b,e,v,n){n=f.fbq=function(){}}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");fbq("init","1");</script>`;
  assert.match(fixPage(pixel).html, /^<script type="text\/plain" data-category="marketing">/);
  const lead = `${pixel}\n<a href="/x" onclick="fbq('track','Lead')">Buy</a>`;
  assert.equal(fixPage(lead).html, lead);
});

test("migrate: iubenda settings and policy links, and iframes in <noscript>", () => {
  const f = findInFile("a.html", `<script>var _iub = _iub || []; _iub.csConfiguration = {"siteId": 1};</script>
<a href="https://www.iubenda.com/privacy-policy/1/cookie-policy" class="iubenda-embed">Cookies</a>
<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABCD"></iframe></noscript>`, cfg);
  assert.deepEqual(f.map((x) => `${x.line} ${x.kind}`), ["1 old-manager", "2 old-manager", "3 pixel"]);
  assert.ok(f.every((x) => !x.fixable));
  assert.match(f[2]!.message, /Remove it/);
});

test("--fix leaves data blocks alone (JSON-LD, templates), and the build check counts only the import map", () => {
  const data = `<script type="application/ld+json">{"@type":"VideoObject","embedUrl":"https://www.youtube.com/embed/abc"}</script>
<script type="text/template"><iframe src="https://www.youtube.com/embed/abc"></iframe></script>
<script type="importmap">{"imports":{"x":"https://static.hotjar.com/x.js"}}</script>`;
  const r = fixPage(data);
  assert.equal(r.html, data);
  assert.deepEqual(r.findings, []);
  assert.deepEqual(classify(scanDir(r.d), cfg).services.map((s) => s.service.id), ["hotjar"]); // from the import map: scripts load it by name
});

test("--fix copes with badly written markup", () => {
  const H = "https://static.hotjar.com/c/hotjar-1.js";
  const cases: [string, string][] = [
    // old and odd HTML
    [`<SCRIPT LANGUAGE="JavaScript" TYPE="text/javascript" SRC = ${H}></SCRIPT>`, `<SCRIPT type="text/plain" data-category="analytics" LANGUAGE="JavaScript" SRC = ${H}></SCRIPT>`],
    [`<script\n  src='${H}'\n  async></script >`, `<script type="text/plain" data-category="analytics"\n  src='${H}'\n  async></script >`],
    [`<script data-note="use type='x' > 1" src="${H}"></script>`, `<script type="text/plain" data-category="analytics" data-note="use type='x' > 1" src="${H}"></script>`],
    [`<script type="text/javascript" type="module" src="${H}"></script>`, `<script type="text/plain" data-category="analytics" src="${H}"></script>`],
    [`<script src="${H}"async type=text/javascript></script>`, `<script type="text/plain" data-category="analytics" src="${H}"async></script>`],
    [`<iframe title="a src=b" src='https://www.youtube.com/embed/q'></iframe>`, `<iframe title="a src=b" data-src='https://www.youtube.com/embed/q'></iframe>`],
    [`<iframe/src="https://www.youtube.com/embed/q"></iframe>`, `<iframe/data-src="https://www.youtube.com/embed/q"></iframe>`],
    // "<!--" inside a script hides nothing: the code runs
    [`<script><!--\n${load(H)}\n//--></script>`, `<script type="text/plain" data-category="analytics"><!--\n${load(H)}\n//--></script>`],
    [`<!-- <script src="${H}"></script> -->`, `<!-- <script src="${H}"></script> -->`],
    // template code inside the tag
    [`<script <?php if ($a > 1) echo "async"; ?> src="${H}"></script>`, `<script type="text/plain" data-category="analytics" <?php if ($a > 1) echo "async"; ?> src="${H}"></script>`],
    [`<script <% if (a > 1) { %>async<% } %> src="${H}?id=<%= f("x") %>"></script>`, `<script type="text/plain" data-category="analytics" <% if (a > 1) { %>async<% } %> src="${H}?id=<%= f("x") %>"></script>`],
    [`<script {{ attrs }} {% if x > 1 %}defer{% endif %} src="${H}"></script>`, `<script type="text/plain" data-category="analytics" {{ attrs }} {% if x > 1 %}defer{% endif %} src="${H}"></script>`],
    // never closed: browsers drop the tag, so nothing to change
    [`<p>x</p><script src="${H}`, `<p>x</p><script src="${H}`],
    ["", ""],
  ];
  for (const [from, to] of cases) {
    const r = fixPage(from);
    assert.equal(r.html, to);
    assert.deepEqual(migrate(r.d, cfg, { fix: true }).fixedFiles, [], "the second run changes nothing: " + from);
  }
  const bytes = "\uFEFF<p>a</p>\r\n" + `<script src="${H}"></script>\r\n`;
  assert.equal(fixPage(bytes).html, bytes.replace("<script", '<script type="text/plain" data-category="analytics"'), "BOM and line endings stay");
});

test("--fix does not add quotes inside strings of program code; JSX attributes and components", () => {
  const H = "https://static.hotjar.com/c/hotjar-1.js";
  const php = `<?php if ($n > 1) { echo "<script src=\\"${H}\\"></script>"; echo "<script src='${H}'></script>"; } ?>`;
  const tsx = `const html = "<script src='${H}'></script>";`;
  for (const [n, t] of [["a.php", php], ["a.tsx", tsx]] as const) {
    const f = findInFile(n, t, cfg);
    assert.ok(f.length && f.every((x) => !x.fixable && /program code/.test(x.message)), n);
  }
  const jsx = `export const A = () => <script dangerouslySetInnerHTML={{ __html: \`${load(H)}\` }} />;`;
  assert.match(findInFile("a.tsx", jsx, cfg)[0]!.after!, /^<script type="text\/plain" data-category="analytics" dangerouslySetInnerHTML=\{\{.*\}\} \/>$/);
});

test("migrate: other encodings, links between folders, unreadable places and wrong --src", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-mig-"));
  const latin = Buffer.concat([Buffer.from("<p>caf"), Buffer.from([0xe9]), Buffer.from(`</p><iframe src="https://www.youtube.com/embed/a"></iframe>`)]);
  writeFileSync(join(d, "latin.html"), latin);
  writeFileSync(join(d, "a.html"), `<iframe src="https://www.youtube.com/embed/a"></iframe>`);
  const outside = mkdtempSync(join(tmpdir(), "cs-out-"));
  writeFileSync(join(outside, "b.html"), `<iframe src="https://www.youtube.com/embed/b"></iframe>`);
  symlinkSync(".", join(d, "loop"));
  symlinkSync(outside, join(d, "elsewhere"));
  symlinkSync("/nonexistent", join(d, "broken.html"));
  const r = migrate(d, cfg, { fix: true });
  assert.deepEqual(r.fixedFiles, ["a.html"], "each file once, nothing outside the project");
  assert.deepEqual(r.skipped.map((x) => x.file), ["latin.html"]);
  assert.ok(readFileSync(join(d, "latin.html")).equals(latin), "a file that is not UTF-8 is not rewritten");
  assert.throws(() => migrate(d, cfg, { paths: ["nope"] }), /"nope" does not exist/);
  await assert.rejects(main(["migrate", "--src", "--fix"], d, { log() {}, error() {} }), /--src needs/);
});

test("migrate: bound addresses in Vue, lazy-loading classes and indented Markdown samples", () => {
  const vue = findInFile("a.vue", '<template><iframe :src="`https://www.youtube.com/embed/${id}`" /></template>', cfg);
  assert.deepEqual(vue.map((f) => [f.kind, f.after]), [["iframe", '<iframe :data-src="`https://www.youtube.com/embed/${id}`" />']]);
  assert.equal(blockIframe('<iframe class="lazyload big" src="https://www.youtube.com/embed/x">'), '<iframe class="big" data-src="https://www.youtube.com/embed/x">');
  assert.doesNotMatch(blockIframe('<iframe class="lazyload" src="https://www.youtube.com/embed/x">'), /class|lazyload/);
  const frame = '<iframe src="https://www.youtube.com/embed/x"></iframe>';
  assert.deepEqual(findInFile("a.md", `Like this:\n\n    ${frame}\n\nEnd`, cfg), []);
  assert.equal(findInFile("a.md", `- item\n\n    ${frame}\n`, cfg).length, 1);
  assert.equal(findInFile("a.md", `<div>\n    ${frame}\n</div>\n`, cfg).length, 1);
});

test("migrate: scripts that only Cookiebot or iubenda starts get a category", () => {
  const d = mkdtempSync(join(tmpdir(), "cs-old-"));
  const config = "gtag('config','G-ABC123DEF4')";
  const cases: [string, string | undefined][] = [
    [`<script type="text/plain" data-cookieconsent="statistics">${config}</script>`, "analytics"],
    [`<script type="text/plain" data-cookieconsent="marketing">${config}</script>`, "analytics"], // the service says it better than the old tag
    [`<script type="text/plain" class="_iub_cs_activate-inline" data-iub-purposes="4">mine()</script>`, "analytics"],
    [`<script type="text/plain" data-cookieconsent="statistics, marketing" src="/js/own.js"></script>`, "marketing"],
    [`<script type="text/plain" data-cookieconsent="necessary">mine()</script>`, "necessary"],
    [`<iframe data-cookieblock-src="https://forms.unknown.test/x" data-cookieconsent="preferences"></iframe>`, "preferences"],
    [`<script type="text/plain" class="_iub_cs_activate-inline">mine()</script>`, undefined],
  ];
  writeFileSync(join(d, "index.html"), cases.map(([tag]) => tag).join("\n"));
  const first = migrate(d, cfg, { fix: true });
  const lines = readFileSync(join(d, "index.html"), "utf8").split("\n");
  cases.forEach(([tag, category], i) => assert.equal(/data-category="([^"]+)"/.exec(lines[i]!)?.[1], category, tag));
  assert.match(lines[5]!, /data-src="https:\/\/forms\.unknown\.test\/x"/);
  assert.match(first.findings.find((f) => f.line === 7)!.message, /never runs without it/);
  assert.deepEqual(migrate(d, cfg, { fix: true }).fixedFiles, [], "a second run changes nothing");
  rmSync(d, { recursive: true, force: true });
});

test("migrate: code that uses a library has to wait with it", () => {
  const d = mkdtempSync(join(tmpdir(), "cs-lib-"));
  const maps = '<script src="https://maps.googleapis.com/maps/api/js?key=K"></script>';
  const fixed = (html: string) => {
    writeFileSync(join(d, "index.html"), html);
    const r = migrate(d, cfg, { fix: true });
    return { waits: readFileSync(join(d, "index.html"), "utf8").includes('type="text/plain"'), text: r.findings.map((f) => f.message).join("\n") };
  };
  const inline = fixed(`${maps}\n<script>var m = new google.maps.Map(document.getElementById("map"), {});</script>`);
  assert.equal(inline.waits, false);
  assert.match(inline.text, /index\.html:2 uses "google\.maps" from it and has to wait too/);
  assert.equal(fixed(maps.replace("key=K", "key=K&callback=initMap") + "<script>function initMap() { new google.maps.Map(document.body, {}); }</script>").waits, true);
  assert.equal(fixed('<script src="https://assets.calendly.com/assets/external/widget.js"></script><a onclick="Calendly.initPopupWidget({})">Book</a>').waits, false);
  const event = fixed(`<script>addEventListener("CookiebotOnAccept", () => { const s = document.createElement("script"); s.src = "https://static.hotjar.com/c/hotjar-1.js"; document.head.append(s); });</script>`);
  assert.match(event.text, /starts on an event of the old consent manager/);
  assert.match(fixed('<link rel="preconnect" href="https://www.googletagmanager.com">').text, /Early connection to www\.googletagmanager\.com .* Remove this/);
  assert.match(fixed('<a href="javascript:Cookiebot.renew()">Cookies</a>').text, /data-cc="show-preferencesModal"/);
  rmSync(d, { recursive: true, force: true });
});
