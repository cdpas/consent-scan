/** `check` and `runtime` in a real browser: which pages they open, and what a broken or missing page means. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { add, app, BODY, checkPage, frame, hidden, PIECES, root, server, site, skip, wait } from "./browser-site.js";

test("browser: no banner on any page fails, and one good page does not clear the others", { skip }, async () => {
  const index = join(site, "index.html"), config = join(root, "consent.config.json");
  const [page, before] = [readFileSync(index, "utf8"), readFileSync(config, "utf8")];
  const cfg = JSON.parse(before);
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
  try {
    writeFileSync(index, page.replace('<script type="module" src="/consent/init.js"></script>', ""));
    assert.equal(await main(["check", "--browser"], root, out), 1);
    assert.match(lines.join("\n"), /no page shows the banner/);
    app(`if(location.pathname==="/other"){${frame}}`);
    writeFileSync(index, page.replace("</body>", '<script type="module" src="/app.js"></script><iframe data-src="https://www.youtube.com/embed/y"></iframe></body>'));
    writeFileSync(join(site, "other.html"), page);
    writeFileSync(config, JSON.stringify({ ...cfg, runtime: { maxPages: 1, wait: 800 }, services: { ...cfg.services, youtube: {} } }));
    lines.length = 0;
    assert.equal(await main(["check", "--browser"], root, out), 1);
    assert.match(lines.join("\n"), /did not open every page/);
  } finally { writeFileSync(index, page); writeFileSync(config, before); rmSync(join(site, "other.html"), { force: true }); }
});

test("browser: what loads after consent must be in the banner and the policy", { skip }, async () => {
  const known = await checkPage(wait("analytics", hidden));
  assert.equal(known.code, 1, known.text);
  assert.match(known.text, /hotjar loads after "accept all", but the banner and the policy do not list it/);
  const unknown = await checkPage(wait("analytics", PIECES));
  assert.equal(unknown.code, 1, unknown.text);
  assert.match(unknown.text, /unknown host px\.quietmetrics\.example is contacted after "accept all"/);
  const typo = await checkPage(wait("analitycs", PIECES));
  assert.equal(typo.code, 1, typo.text);
  assert.match(typo.text, /waits for "analitycs" consent, but the banner has no "analitycs" category/);
});

test("browser: a page without the banner fails when something waits there; unused code and broken links do not", { skip }, async () => {
  const index = join(site, "index.html"), config = join(root, "consent.config.json"), other = join(site, "other.html");
  const [page, before] = [readFileSync(index, "utf8"), readFileSync(config, "utf8")];
  const cfg = JSON.parse(before);
  const run = async () => {
    const lines: string[] = [];
    const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
    return { code: await main(["check", "--browser"], root, out), text: lines.join("\n") };
  };
  writeFileSync(config, JSON.stringify({ ...cfg, runtime: { wait: 800 }, services: { ...cfg.services, youtube: { category: "embedded-media" } } }));
  try {
    writeFileSync(other, `<h1>Other</h1><iframe data-src="https://www.youtube.com/embed/y"></iframe>`);
    const stuck = await run();
    assert.equal(stuck.code, 1, stuck.text);
    assert.match(stuck.text, /\/other\.html: something waits for consent, but this page has no banner/);
    rmSync(other);
    writeFileSync(join(site, "404.html"), "<h1>Not found</h1>");
    app(`window.embed=()=>{${frame}}`);
    writeFileSync(index, page.replace("</body>", '<a href="/gone">gone</a><a href="/gone.html">gone</a><script type="module" src="/app.js"></script></body>'));
    const unused = await run();
    assert.equal(unused.code, 0, unused.text);
    assert.match(unused.text, /youtube is in your JavaScript, but no page loaded it/);
    assert.match(unused.text, /2 page\(s\)/); // the index and the video page, not /gone
  } finally { writeFileSync(index, page); writeFileSync(config, before); rmSync(other, { force: true }); rmSync(join(site, "404.html"), { force: true }); }
});

test("browser: runtime --strict on a deployed site finds what the banner does not list", { skip }, async () => {
  const index = join(site, "index.html"), page = readFileSync(index, "utf8");
  const run = async (...args: string[]) => {
    const lines: string[] = [];
    const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
    return { code: await main(["runtime", "--url", server.url, "--pages", "/", ...args], root, out), text: lines.join("\n") };
  };
  const clean = await run("--strict");
  assert.equal(clean.code, 0, clean.text);
  try {
    writeFileSync(index, page.replace(BODY, wait("analytics", hidden)));
    const found = await run("--strict");
    assert.equal(found.code, 1, found.text);
    assert.match(found.text, /hotjar loads after "accept all", but the banner and the policy do not list it/);
  } finally { writeFileSync(index, page); }
});

test("browser: a tracker for phones, storage that stays, and a page behind #/", { skip }, async () => {
  const phone = await checkPage('<meta name="viewport" content="width=device-width">' + app(`if(matchMedia("(max-width:767px)").matches){${add}}`));
  assert.match(phone.text, /px\.quietmetrics\.example contacted BEFORE consent/);
  const touch = await checkPage(app(`addEventListener("touchstart",()=>{${add}})`));
  assert.match(touch.text, /px\.quietmetrics\.example contacted BEFORE consent/);
  const leaving = await checkPage(app(`addEventListener("visibilitychange",()=>navigator.sendBeacon(${PIECES},"x"))`));
  assert.match(leaving.text, /px\.quietmetrics\.example contacted BEFORE consent/);
  const early = await checkPage(app('const l=document.createElement("link");l.rel="preconnect";l.href=["https:/","px.quiet"+"metrics.example"].join("/");document.head.append(l)'));
  assert.match(early.text, /px\.quietmetrics\.example contacted BEFORE consent/);
  const kept = await checkPage(app('window.consentScan.whenAllowed("analytics",()=>localStorage.setItem("visitor_no","7"))'));
  assert.equal(kept.code, 0, kept.text);
  assert.match(kept.text, /storage local:visitor_no came with the consent and stays after withdrawing/);
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), runtime: { wait: 800 } }));
  try {
    const route = await checkPage('<a href="#/offer">Offer</a>' + app(`if(location.hash==="#/offer"){${add}}`));
    assert.match(route.text, /\/#\/offer: unknown host px\.quietmetrics\.example contacted BEFORE consent/);
  } finally { writeFileSync(config, before); }
});

test("browser: a site that is down is not ok", { skip }, async () => {
  const quiet = { log() {}, error() {} };
  await assert.rejects(main(["runtime", "--url", "http://127.0.0.1:9/"], root, quiet), /did not open/);
  await assert.rejects(main(["runtime", "--url", server.url, "--pages", "/nothing.html"], root, quiet), /answered 404/);
});

test("browser: the scan does not write to the consent log, and a closing page sends nothing out", { skip }, async () => {
  const got: string[] = [];
  const log = createServer((req, res) => { got.push(`${req.method} ${req.url}`); res.writeHead(204).end(); });
  await new Promise<void>((r) => log.listen(0, "127.0.0.1", r));
  const address = `http://localhost:${(log.address() as { port: number }).port}`; // another host than the page
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), consentLog: { endpoint: `${address}/log` } }));
  try {
    const own = await checkPage(app(`fetch("${address}/log",{method:"POST",mode:"no-cors",body:"x"})`));
    assert.doesNotMatch(own.text, /localhost/);
    await checkPage(app(`addEventListener("pagehide",()=>{navigator.sendBeacon("${address}/bye","x");fetch("${address}/bye2",{method:"POST",mode:"no-cors",keepalive:true})})`));
    assert.deepEqual(got, []);
  } finally { writeFileSync(config, before); log.close(); }
});

test("browser: a page that did not run clears nothing, a subfolder and an ignored script run, buttons and forms are tried", { skip }, async () => {
  const config = join(root, "consent.config.json"), index = join(site, "index.html");
  const [before, page] = [readFileSync(config, "utf8"), readFileSync(index, "utf8")];
  const cfg = JSON.parse(before);
  const pixel = 'const s=document.createElement("script");s.src="https://connect.facebook.net/en_US/fbevents.js";document.head.append(s)';
  const lib = createServer((_, res) => { res.writeHead(200, { "content-type": "text/javascript" }).end("window.lib=(f)=>f()"); });
  await new Promise<void>((r) => lib.listen(0, "127.0.0.1", r));
  const cdn = `http://localhost:${(lib.address() as { port: number }).port}`;
  const set = (more: object) => writeFileSync(config, JSON.stringify({ ...cfg, runtime: { wait: 800, pages: [], maxPages: 6 }, services: { ...cfg.services, "meta-pixel": {} }, ...more }));
  try {
    set({});
    const stops = await checkPage(app(`missing();function later(){${pixel}}`));
    assert.equal(stops.code, 1, stops.text);
    assert.match(stops.text, /did not run as they do online \(a script stopped on \/: missing is not defined/);
    set({ ignore: ["localhost"] });
    const ignored = await checkPage(`<script src="${cdn}/lib.js"></script>` + app(`lib(()=>{${pixel}})`));
    assert.match(ignored.text, /meta-pixel contacted BEFORE consent/);
    set({});
    const form = await checkPage("<form><button>Send</button></form>" + app(`document.querySelector("form").onsubmit=()=>{${pixel}}`));
    assert.match(form.text, /meta-pixel contacted BEFORE consent, when the visitor presses a button or sends a form/);
    const play = await checkPage("<button>Play</button>" + app(`document.querySelector("button").onclick=()=>{${frame}}`));
    assert.doesNotMatch(play.text, /youtube contacted/);
    set({ services: { ...cfg.services, youtube: { category: "embedded-media" } } });
    const facade = await checkPage("<button>Play</button>" + app(`document.querySelector("button").onclick=()=>{${frame}}`));
    assert.equal(facade.code, 0, facade.text);
    assert.match(facade.text, /youtube starts only when the visitor presses a button/);
    set({});
    const folder = await checkPage(app(pixel).replace("/app.js", "/repo/app.js"));
    assert.match(folder.text, /meta-pixel contacted BEFORE consent/);
  } finally { writeFileSync(config, before); writeFileSync(index, page); lib.close(); }
});

test("browser: pages behind a button, .php links and ?p= on a deployed site", { skip }, async () => {
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
  const web = createServer((req, res) => {
    const url = req.url ?? "/";
    res.writeHead(200, { "content-type": "text/html" });
    res.end(url === "/" ? '<a href="/about.php">About</a><a href="/?p=2">Two</a><a href="/?add-to-cart=3">Buy</a>' : `<p>${url}</p><script>${url.includes("about") || url.includes("p=2") ? add : ""}</script>`);
  });
  await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), runtime: { wait: 300 } }));
  try {
    assert.equal(await main(["runtime", "--url", `http://127.0.0.1:${(web.address() as { port: number }).port}/`], root, out), 1);
    assert.match(lines.join("\n"), /\/about\.php: unknown host px\.quietmetrics\.example contacted BEFORE consent/);
    assert.match(lines.join("\n"), /\/\?p=2: unknown host/);
    assert.doesNotMatch(lines.join("\n"), /add-to-cart/);
    const route = await checkPage("<button>Contact</button>" + app(`const draw=()=>{if(location.pathname==="/contact"){${add}}};draw();document.querySelector("button")?.addEventListener("click",()=>{history.pushState({},"","/contact")})`));
    assert.match(route.text, /\/contact: unknown host px\.quietmetrics\.example contacted BEFORE consent/);
  } finally { writeFileSync(config, before); web.close(); }
});
