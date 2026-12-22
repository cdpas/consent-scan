/** Sites that load something without consent must not get "ok", and data or links must not fail. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classify } from "../src/classify.js";
import { main } from "../src/cli.js";
import { closingBracket, splitWaiting } from "../src/js.js";
import { scanHtml, scanJs } from "../src/scan.js";
import type { Config } from "../src/types.js";

const site: Partial<Config> = { siteUrl: "https://mysite.test" };
const page = (html: string, c: Partial<Config> = {}) => classify(scanHtml(html, "a.html"), { ...site, ...c });
const inline = (js: string, c: Partial<Config> = {}) => page(`<script>${js}</script>`, c);
const file = (js: string, c: Partial<Config> = {}) => classify(scanJs(js, "app.js"), { ...site, ...c });
const hosts = (r: ReturnType<typeof classify>) => r.unclassified.map((u) => u.host);
const open = (r: ReturnType<typeof classify>) => [...new Set(r.unblocked.map((u) => u.service.id))];
const load = (url: string) => `var s=document.createElement("script");s.src="${url}";document.head.append(s);`;
const GA = "https://www.googletagmanager.com/gtag/js?id=G-ABC1234567";
const UNKNOWN = "https://cdn.leadtracker.example/t.js";

test("unknown hosts in inline loaders need a decision", () => {
  for (const js of [
    load(UNKNOWN),
    `(function(w,d,t,u){var a=d.createElement(t);a.async=1;a.src=u;d.body.appendChild(a)})(window,document,"script","${UNKNOWN}");`,
    `(function(){var g=document.createElement('script');g.src=('https:'==location.protocol?'https://':'http://')+'cdn.leadtracker.example/t.js';})();`,
    `import("${UNKNOWN}")`, `new Image().src="https://cdn.leadtracker.example/hit?x=1"`, `navigator.sendBeacon("https://cdn.leadtracker.example/c", "x")`,
  ]) assert.deepEqual(hosts(inline(js)), ["cdn.leadtracker.example"], js);
  assert.deepEqual(open(inline(load(UNKNOWN), { hosts: { "cdn.leadtracker.example": { category: "marketing" } } })), ["host:cdn.leadtracker.example"]);
  assert.deepEqual(hosts(inline(load("https://cdn.mysite.test/t.js"))), []);
});

test("data and links in scripts load nothing", () => {
  for (const js of [
    `window.__NUXT__={video:"https://www.youtube.com/embed/abc",help:"https://calendly.com/acme"}`,
    `self.__next_f.push([1,"{\\"src\\":\\"https://www.youtube.com/embed/abc\\"}"])`, `(self.__next_f=self.__next_f||[]).push([1,"https://player.vimeo.com/video/1"])`,
    `var links=["https://other.example/a"];links.forEach(function(l){console.log(l)})`, `const a=document.createElement("a");a.href="https://other.example/x"`,
  ]) { const r = inline(js); assert.deepEqual([hosts(r), open(r)], [[], []], js); }
  const r = file(`var a={href:"https://www.google.com/maps/place/x"},b="https://calendly.com/me",c="https://other.example/page",d='<a href="https://www.clarity.ms/terms">x</a>',e="https://policies.google.com/privacy"`);
  assert.deepEqual([r.services.length, hosts(r)], [0, []]);
});

test("the site's own JavaScript files: trackers count, and only a visible whenAllowed or the owner's word lets them pass", () => {
  assert.deepEqual(open(file(load(GA))), ["ga4"]);
  assert.deepEqual(open(file(`const o={api_host:"https://us.i.posthog.com"}`)), ["posthog"]);
  assert.deepEqual(file(`init({dsn:"https://key@o1.ingest.sentry.io/1"})`).undecided.map((u) => u.id), ["sentry"]);
  assert.deepEqual(hosts(file(load(UNKNOWN))), ["cdn.leadtracker.example"]);
  assert.deepEqual(open(file(load(GA), { services: { ga4: { include: true } } })), []);
  const waits = file(`window.consentScan.whenAllowed("analytics",()=>{${load(GA)}});`);
  assert.deepEqual([waits.services.map((s) => s.service.id), open(waits)], [["ga4"], []]);
  assert.deepEqual(open(file(`const f=(e)=>jsx("iframe",{src:"https://www.google.com/maps/embed?pb=1"})`)), ["google-maps"]);
});

test("minified files: template strings, a protocol in them, everything on one line", () => {
  const min = "let q=`a[rel=\"x\"]`;var e=document.createElement(`script`);e.src=`https://www.googletagmanager.com/gtag/js?id=G-ABC1234567`,document.head.append(e)";
  assert.deepEqual(open(file(min)), ["ga4"]);
  const r = file(`let u=\`https://x.example/\${1}\`;window.consentScan.whenAllowed(\`analytics\`,()=>{${min}});`);
  assert.deepEqual([r.services.map((s) => s.service.id), open(r)], [["ga4"], []]);
  assert.deepEqual(open(file("var a=1/2,b=x.replace(/[\"'`]/g,``),c={api_host:`https://us.i.posthog.com`}")), ["posthog"]);
});

test("mentioning whenAllowed is not enough: each part of a script counts for itself", () => {
  const gate = (body: string, c = "analytics") => `consentScan.whenAllowed("${c}", ${body});`;
  for (const js of [`/* TODO: consentScan.whenAllowed("analytics") */${load(GA)}`, `// consentScan.whenAllowed("analytics", x)\n${load(GA)}`, `${gate("()=>{}")}${load(GA)}`,
    `function ga(){${load(GA)}} ga(); ${gate("ga")}`, `var t='consentScan.whenAllowed("analytics", f)';${load(GA)}`]) assert.deepEqual(open(inline(js)), ["ga4"], js);
  for (const js of [gate(`function(){${load(GA)}}`), `function ga(){${load(GA)}}\n${gate("ga")}`, `const ga = () => {${load(GA)}};${gate("() => ga()")}`,
    `function add(u){${load(GA)}} function ga(){add(1)} ${gate("ga")}`, gate(`()=>{var r=/[)"]/;var t=\`a\${")"}\`;/* ) */${load(GA)}}`)]) {
    const r = inline(js);
    assert.deepEqual([r.services.map((s) => s.service.id), open(r), r.mismatched.length], [["ga4"], [], 0], js);
  }
  assert.equal(inline(gate(`()=>{${load(GA)}}`, "marketing")).mismatched.length, 1);
  assert.equal(splitWaiting(`${gate("()=>{a()}")}b()`).waiting[0]!.category, "analytics");
  assert.equal(closingBracket('(")", /[)]/, `${")"}`) x', 0), 22);
});

test("tracking pictures need a decision, other pictures are a note", () => {
  for (const img of ['<img src="https://px.example/a.gif" width="1" height="1">', '<img src="https://px.example/collect?id=1">', '<img src="https://px.example/a.png" style="display:none">'])
    assert.deepEqual(hosts(page(img)), ["px.example"], img);
  const r = page('<img src="https://photos.example/tr/a.jpg?w=1" width="100" height="1">');
  assert.deepEqual([hosts(r), r.images.map((i) => i.host)], [[], ["photos.example"]]);
});

test("check: turned-off services are named, reCAPTCHA needs a decision, Partytown scripts run", async () => {
  const d = mkdtempSync(join(tmpdir(), "cs-ok-"));
  mkdirSync(join(d, "dist"));
  const run = async (html: string, services: Config["services"]) => {
    writeFileSync(join(d, "dist", "index.html"), html);
    writeFileSync(join(d, "consent.config.json"), JSON.stringify({ ...site, services }));
    const out: string[] = [];
    const say = { log: (s: string) => out.push(s), error: (s: string) => out.push(s) };
    await main(["generate"], d, { log() {}, error() {} });
    return { code: await main(["check", "--no-browser"], d, say), text: out.join("\n") };
  };
  const ga = `<script async src="${GA}"></script>`;
  const plain = await run(ga, {});
  assert.equal(plain.code, 1);
  assert.doesNotMatch(plain.text, /"enabled"/);
  assert.match((await run(ga, { ga4: { enabled: false } })).text, /the site loads Google Analytics 4 without consent[\s\S]*ok, apart from/);
  const captcha = '<script src="https://www.google.com/recaptcha/api.js"></script>';
  const undecided = await run(captcha, {});
  assert.equal(undecided.code, 1);
  assert.match(undecided.text, /Google reCAPTCHA needs your decision/);
  assert.equal((await run(captcha, { recaptcha: { category: "necessary" } })).code, 0);
  assert.equal((await run(ga.replace("async", 'type="text/partytown"'), {})).code, 1);
  rmSync(d, { recursive: true, force: true });
});

test("hosts and services that the check cannot judge are named, never hidden behind an ok", () => {
  assert.deepEqual(file(`const E="https://collect.acme.example.net/e";fetch(E,{method:"POST"});var d="https://react.dev/errors/1"`).mentioned, ["collect.acme.example.net"]);
  assert.deepEqual(inline(`fetch("https://collect.acme.example.net/e",{method:"POST"})`).mentioned, ["collect.acme.example.net"]);
  assert.deepEqual(file(`fetch("https://collect.acme.example.net/e")`, { ignore: ["collect.acme.example.net"] }).mentioned, []);
  const own = inline(`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("config","G-ABC1234567")`);
  assert.deepEqual([own.configured, open(own)], [["Google Analytics 4"], []]);
});

test("more ways to load: a stylesheet from code, Google's tag on another address, onload, lazy loaders, style attributes, import maps", () => {
  const fonts = `const l=document.createElement("link");l.rel="stylesheet";l.href="https://fonts.googleapis.com/css2?family=Inter";document.head.append(l)`;
  assert.deepEqual(open(file(fonts)), ["google-fonts"]);
  assert.deepEqual(open(page(`<script async src="/metrics/js?id=G-ABC1234567"></script>`)), ["ga4"]);
  assert.deepEqual(open(page(`<body onload="${load("https://static.hotjar.com/c/hotjar-1.js").replace(/"/g, "'")}">`)), ["hotjar"]);
  assert.deepEqual(open(page(`<iframe class="rocket-lazyload" data-lazy-src="https://www.youtube.com/embed/x" src="about:blank"></iframe>`)), ["youtube"]);
  assert.deepEqual(hosts(page(`<div style="background:url('https://px.acme.example.net/pixel?id=1')"></div>`)), ["px.acme.example.net"]);
  assert.deepEqual(page(`<script type="importmap">{"imports":{"t":"https://esm.example.net/t"}}</script>`).mentioned, ["esm.example.net"]);
  assert.deepEqual(file(`init({dsn:"https://key@o1.ingest.us.sentry.io/1"})`).undecided.map((u) => u.id), ["sentry"]);
});

test("going to a page and embeds with data-src load nothing, and whenAllowed works under another name", () => {
  for (const js of [`window.location="https://calendly.com/acme"`, `location.href='https://calendly.com/acme'`, `window.open("https://calendly.com/acme")`, `location.assign("https://calendly.com/acme")`])
    for (const r of [inline(js), file(js)]) assert.deepEqual([open(r), hosts(r), r.mentioned], [[], [], []], js);
  assert.deepEqual(open(file(`jsx("iframe",{"data-src":"https://www.youtube.com/embed/x",title:"v"})`)), []);
  assert.deepEqual(open(file(`const cs=window.consentScan;cs.whenAllowed("analytics",()=>{${load(GA)}})`)), []);
});

test("tags that are shown to the reader, or have a placeholder id, do not run", () => {
  assert.deepEqual(open(file(`export const post={body:'<pre>&lt;script src="https://www.googletagmanager.com/gtag/js?id=G-ABC1234567"&gt;</pre>'}`)), []);
  assert.deepEqual(open(file(`const s="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXX"`)), []);
});

test("an address in two texts, a namespace, and a tracker on the site's own subdomain", () => {
  assert.deepEqual(hosts(inline(`(function(){var s=document.createElement('script');s.src=('https:'==document.location.protocol?'https://pi':'http://cdn')+'.vendor.example/pd.js';document.body.append(s)})()`)), ["vendor.example"]);
  assert.deepEqual(hosts(inline(`${load("/own.js")}document.createElementNS("http://www.w3.org/2000/svg","svg")`)), []);
  const own = page('<script src="https://metrics.mysite.test/a.js"></script>', { hosts: { "metrics.mysite.test": { category: "analytics" } } });
  assert.deepEqual(open(own), ["host:metrics.mysite.test"]);
});

test("the usual pixel snippet waits when only its loader is inside whenAllowed", () => {
  const PIXEL = "https://connect.facebook.net/en_US/fbevents.js";
  const snippet = (load: string) => `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};n.queue=[];window.idle(function(){${load}})}(window,document,"script","${PIXEL}");`;
  const add = "t=b.createElement(e);t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)";
  assert.deepEqual(open(inline(snippet(`consentScan.whenAllowed("marketing",function(){${add}})`))), []);
  assert.deepEqual(open(inline(snippet(add))), ["meta-pixel"]);
  assert.deepEqual(open(inline(snippet(`consentScan.whenAllowed("marketing",function(){${add}});b.createElement(e).src=v`))), ["meta-pixel"]);
});

test("whenAllowed with a call instead of a function waits for nothing, allowed() in an if does", () => {
  const start = `function go(){${load(GA)}}`;
  assert.deepEqual(open(inline(`${start}consentScan.whenAllowed("analytics", go())`)), ["ga4"]);
  assert.deepEqual(open(inline(`${start}consentScan.whenAllowed("analytics", go)`)), []);
  assert.deepEqual(open(inline(`if(consentScan.allowed("analytics")){${load(GA)}}`)), []);
  assert.deepEqual(open(inline(`if(!consentScan.allowed("analytics")){${load(GA)}}`)), ["ga4"]);
  assert.deepEqual(open(inline(`if(consentScan.allowed("analytics")){}else{${load(GA)}}`)), ["ga4"]);
});

test("the Tag Manager snippet with an address on the own domain", () => {
  const gtm = `(function(w,d,s,l){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var j=d.createElement(s);j.src='https://metrics.mysite.test/kwz.js?st=1';d.head.append(j)})(window,document,'script','dataLayer')`;
  assert.deepEqual(open(inline(gtm)), ["gtm"]);
  assert.deepEqual(open(inline(`consentScan.whenAllowed("marketing",()=>{${gtm}})`)), []);
});

test("rare ways to load: onerror, <base>, <input type=image>, a picture in an SVG", () => {
  for (const html of [
    `<img src="/none.png" onerror='${load(UNKNOWN)}'>`, `<base href="https://cdn.leadtracker.example/"><script src="t.js"></script>`,
    `<input type="image" src="https://cdn.leadtracker.example/collect?u=1">`, `<svg><image href="https://cdn.leadtracker.example/collect?u=1"/></svg>`,
  ]) assert.deepEqual(hosts(page(html)), ["cdn.leadtracker.example"], html);
  assert.deepEqual(hosts(page(`<base href="/shop/"><script src="t.js"></script><input src="https://cdn.leadtracker.example/collect">`)), []);
});

test("ignore is a host or the start of an address, not any text in it", () => {
  const tag = (url: string, ...ignore: string[]) => hosts(page(`<script src="${url}"></script>`, { ignore }));
  assert.deepEqual(tag("https://cdn.leadtracker.example/t.js?site=api.partner.com", "api.partner.com"), ["cdn.leadtracker.example"]);
  assert.deepEqual(tag("https://notpartner.com/t.js", "partner.com"), ["notpartner.com"]);
  for (const i of ["cdn.leadtracker.example", "leadtracker.example", "https://cdn.leadtracker.example/", "cdn.leadtracker.example/t"]) assert.deepEqual(tag(UNKNOWN, i), [], i);
});

test("a mistake in the config stops the command and is named", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-config-"));
  mkdirSync(join(dir, "dist"));
  writeFileSync(join(dir, "dist/index.html"), "<h1>x</h1>");
  try {
    for (const [cfg, text] of [
      [{ servces: {} }, /"servces" is not a setting/], [{ runtime: { maxpages: 3 } }, /"maxpages" under "runtime" is not a setting/],
      [{ services: { "ga-4": {} } }, /"ga-4" under "services" is not a known service/], [{ services: { ga4: { category: "statistics" } } }, /category "statistics"\. Use one of: necessary/],
      [{ hosts: { "a.example": {} } }, /"a\.example" under "hosts" has no category/],
    ] as const) {
      writeFileSync(join(dir, "consent.config.json"), JSON.stringify(cfg));
      const lines: string[] = [];
      const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
      const code = await main(["check", "--no-browser"], dir, out).catch((e: Error) => { lines.push(e.message); return 1; });
      assert.equal(code, 1);
      assert.match(lines.join("\n"), text);
    }
    writeFileSync(join(dir, "consent.config.json"), JSON.stringify({ $schema: "x", _note: "mine", services: { ga4: {} }, policyUrl: "/cookies" }));
    const lines: string[] = [];
    await main(["check", "--no-browser"], dir, { log: (s) => lines.push(s), error: (s) => lines.push(s) });
    assert.match(lines.join("\n"), /"policyUrl".*no such page/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("addresses that code completes, styles in code and functions that run at once", () => {
  assert.deepEqual(open(file('L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png").addTo(m)')), ["openstreetmap"]);
  assert.deepEqual(open(file("fetch(`https://${region}.i.posthog.com/e`)")), ["posthog"]);
  assert.deepEqual(open(file("s.textContent=`@import url(https://fonts.googleapis.com/css2?family=Inter);`")), ["google-fonts"]);
  assert.deepEqual(open(file('init({beacon:"bam.eu01.nr-data.net"})')), ["new-relic"]);
  assert.deepEqual(open(inline(`consentScan.whenAllowed("analytics",(function(){${load(GA)}})())`)), ["ga4"]);
  assert.deepEqual(open(inline(`consentScan.whenAllowed("analytics",(function(){return function(){${load(GA)}}})())`)), []);
  assert.deepEqual(open(page('<textarea><iframe src="https://www.youtube.com/embed/x"></iframe></textarea>')), []);
});

test("map tiles in code that waits: the owner's word counts, and the message is about code", () => {
  const tiles = 'class M{show(){L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png")}}';
  assert.deepEqual(file(tiles).unblocked.map((u) => u.item.tag), ["js"]);
  assert.deepEqual(open(file(tiles, { services: { openstreetmap: { include: true } } })), []);
});

test("a call as the second argument runs at once, unless it gives back a function", () => {
  const load = 'function load(u){var s=document.createElement("script");s.src="https://www.googletagmanager.com/gtag/js?id="+u;document.head.append(s)}';
  const call = (second: string) => open(inline(`${load}consentScan.whenAllowed("analytics",${second})`));
  for (const now of ["load()", 'load(String("G-ABC1234567"))', "w.load(1)"]) assert.deepEqual(call(now), ["ga4"], now);
  for (const later of ["load", "() => load(1)", "debounce(() => load(1), 100)", "load.bind(null, 1)"]) assert.deepEqual(call(later), [], later);
});

test("rarer tags and attributes that load at once", () => {
  assert.deepEqual(open(page('<frameset><frame src="https://www.youtube.com/embed/x"></frameset>')), ["youtube"]);
  assert.deepEqual(hosts(page('<video src="/a.mp4"><track src="https://cdn.other.example/a.vtt"></video><link rel="alternate stylesheet" href="https://css.other.example/a.css"><link rel="alternate" href="https://feed.other.example/rss">')), ["cdn.other.example", "css.other.example"]);
  const pictures = page('<link rel="shortcut icon" href="https://i.other.example/x.ico"><table background="https://b.other.example/x.gif"></table><style>a{background:image-set("https://s.other.example/x.png" 1x)}</style>');
  assert.deepEqual([hosts(pictures), pictures.images.map((i) => i.host).sort()], [[], ["b.other.example", "i.other.example", "s.other.example"]]);
  assert.deepEqual(hosts(page(`<div x-init="var s=document.createElement('script');s.src='${UNKNOWN}';document.head.append(s)"></div>`)), ["cdn.leadtracker.example"]);
});

test("early returns and guards wait, module imports and sockets load, page data does not", () => {
  for (const js of [
    `if(window.consentScan&&consentScan.allowed("analytics")){${load(GA)}}`,
    `(function(){if(!consentScan.allowed("analytics"))return;${load(GA)}})()`,
    `(function(){if(!window.consentScan||!window.consentScan.allowed("analytics")){return;}${load(GA)}})()`,
  ]) assert.deepEqual(open(inline(js)), [], js);
  assert.deepEqual(open(inline(`(function(){if(!consentScan.allowed("analytics"))return;go()})();${load(GA)}`)), ["ga4"]);
  assert.deepEqual(open(inline(`(function(){if(consentScan.allowed("analytics"))return;${load(GA)}})()`)), ["ga4"]);
  assert.deepEqual(open(page('<script type="module">import "https://connect.facebook.net/en_US/fbevents.js";</script>')), ["meta-pixel"]);
  assert.deepEqual(hosts(inline('new WebSocket("wss://live.leadtracker.example/s")')), ["live.leadtracker.example"]);
  const data = inline(`window.__DATA__={html:"<iframe src='https://www.youtube.com/embed/x'></iframe>"}`);
  assert.deepEqual([open(data), hosts(data)], [[], []]);
});

test("markup in the text of a JavaScript file loads", () => {
  const map = "https://www.google.com/maps/embed?pb=1";
  for (const js of [`el.innerHTML='<iframe class="map" src="${map}"></iframe>'`, `el.innerHTML="<iframe src=\\"${map}\\"></iframe>"`, `var root=from_html(\`<div><iframe title="Map" loading="lazy" src="${map}"></iframe></div>\`)`])
    assert.deepEqual(open(file(js)), ["google-maps"], js);
});

test("what is inside <template> loads nothing by itself: only a browser can say when it does", () => {
  const embed = '<iframe src="https://www.youtube.com/embed/abc"></iframe>';
  const inFile = (html: string) => page(html).unblocked.map((u) => !!u.item.inFile);
  assert.deepEqual(inFile(`<template><div>${embed}</div></template>`), [true]);
  assert.deepEqual(inFile(`<template><template></template>${embed}</template>`), [true]);
  assert.deepEqual(inFile(`<template></template>${embed}`), [false]);
  assert.deepEqual(inFile(`<div><template shadowrootmode="open">${embed}</template></div>`), [false]);
});

test("a script that waits without a category never runs", () => {
  const config = "gtag('config','G-ABC1234567')";
  const never = (html: string, c = {}) => page(html, c).neverRuns.length;
  assert.equal(never(`<script type="text/plain">${config}</script>`), 1);
  assert.equal(never(`<script type="text/plain" data-cookieconsent="statistics">mine()</script>`), 1);
  assert.equal(never(`<script type="text/plain" data-category="analytics">${config}</script>`), 0);
  assert.equal(never(`<script type="text/plain">some text for a widget</script>`), 0);
  assert.equal(never(`<script src="https://consent.cookiebot.com/uc.js"></script><script type="text/plain" data-cookieconsent="statistics">${config}</script>`), 0, "Cookiebot is still there");
});

test("early connections: remove those to trackers, keep those to what may load", () => {
  const hint = (host: string, rel = "preconnect") => `<link rel="${rel}" href="https://${host}">`;
  const hints = (html: string, c: Partial<Config> = {}) => { const r = page(html, c); return [r.hints.map((h) => h.host), hosts(r), r.services.length]; };
  assert.deepEqual(hints(hint("www.googletagmanager.com")), [["www.googletagmanager.com"], [], 0]);
  assert.deepEqual(hints(hint("www.google-analytics.com", "dns-prefetch")), [["www.google-analytics.com"], [], 0]);
  assert.deepEqual(hints(hint("js.stripe.com")), [[], [], 0]);
  assert.deepEqual(hints(hint("fonts.gstatic.com"), { services: { "google-fonts": { category: "necessary" } } }), [[], [], 0]);
  assert.deepEqual(hints(hint("cdn.other.example")), [[], ["cdn.other.example"], 0]);
});

test("ignore is for unknown hosts: it does not hide a known tracker", () => {
  const ignore = ["www.googletagmanager.com", "cdn.leadtracker.example"];
  assert.deepEqual(open(page(`<script src="${GA}"></script>`, { ignore })), ["ga4"]);
  assert.deepEqual(hosts(page(`<script src="${UNKNOWN}"></script>`, { ignore })), []);
});

test("statistics without cookies need a decision", () => {
  const plausible = '<script defer data-domain="a" src="https://plausible.io/js/script.js"></script>';
  assert.deepEqual(page(plausible).undecided.map((u) => [u.id, u.otherwise]), [["plausible", "analytics"]]);
  assert.deepEqual(page(plausible, { services: { plausible: { category: "necessary" } } }).undecided, []);
});

test("code of another consent manager in a .js file", () => {
  assert.deepEqual(file("if (Cookiebot.consent.statistics) start()").oldEvents.map((r) => r.oldEvent), ["Cookiebot.consent"]);
  assert.deepEqual(file("// Cookiebot.consent.statistics\nstart()").oldEvents, []);
});
