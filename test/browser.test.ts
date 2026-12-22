/** The generated banner in a real browser, on a plain HTML site without a bundler (the recipe of the README). Skipped where no browser is installed. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { PKG_ROOT } from "../src/paths.js";
import { launch, loadPlaywright } from "../src/runtime.js";
import { serve } from "../src/runtime/serve.js";

const root = mkdtempSync(join(tmpdir(), "cs-browser-"));
const site = join(root, "site");
const browser = await loadPlaywright().then((pw) => launch(pw, ["--host-resolver-rules=MAP *.acme.test 127.0.0.1"])).catch(() => undefined);
const skip = !browser && !process.env["CI"] ? "no browser" : false; // on CI a missing browser is an error
let server: Awaited<ReturnType<typeof serve>>;

const BODY = `<h1>Shop</h1>
<script type="text/plain" data-category="analytics">
  document.cookie = "_ga=1;path=/"; localStorage.setItem("mp_123_mixpanel", "id"); localStorage.setItem("cart", "2");
  window.ran = ["analytics"];
</script>
<script>window.consentScan.whenAllowed("marketing", function () { (window.ran = window.ran || []).push("marketing"); });</script>
<iframe data-src="/video.html" title="video"></iframe>`;

before(async () => {
  if (skip) return;
  mkdirSync(join(site, "vendor"), { recursive: true });
  for (const f of ["cookieconsent.css", "cookieconsent.esm.js"]) cpSync(join(PKG_ROOT, "node_modules/vanilla-cookieconsent/dist", f), join(site, "vendor", f));
  const services = Object.fromEntries(["ga4", "mixpanel", "meta-pixel", "youtube", "clarity", "bing-uet"].map((id) => [id, { include: true }]));
  writeFileSync(join(root, "consent.config.json"), JSON.stringify({ siteUrl: "https://shop.test", buildDir: "site", outDir: "site/consent", controller: { name: "Shop", address: "Street 1", email: "me@shop.test" }, runtime: { pages: ["/"], wait: 800 }, services }));
  const quiet = { log() {}, error() {} };
  writeFileSync(join(site, "video.html"), "<p>video</p>");
  await main(["generate"], root, quiet);
  const page = (head: string) => `<!doctype html><html lang="en"><head>${head}<title>Shop</title>
<link rel="stylesheet" href="/vendor/cookieconsent.css"><link rel="stylesheet" href="/consent/theme.css">
<script type="importmap">{ "imports": { "vanilla-cookieconsent": "/vendor/cookieconsent.esm.js" } }</script>
<script type="module" src="/consent/init.js"></script></head><body>${BODY}</body></html>`;
  writeFileSync(join(site, "index.html"), page(readFileSync(join(site, "consent/head.html"), "utf8")));
  await main(["generate"], root, quiet);
  assert.equal(await main(["check", "--no-browser"], root, quiet), 0);
  server = await serve(site);
});

after(async () => {
  await browser?.close();
  server?.close();
  rmSync(root, { recursive: true, force: true });
});

const state = (page: any) => page.evaluate(() => ({
  asks: document.documentElement.classList.contains("show--consent"),
  ran: (window as any).ran ?? [],
  video: document.querySelector("iframe")!.hasAttribute("src"),
  ga: document.cookie.includes("_ga="),
  stored: Object.keys(localStorage).sort(),
}));

async function visit(url = server.url): Promise<{ page: any; errors: string[] }> {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false })); // the banner hides from robots
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  await page.goto(url);
  await page.waitForSelector(".cm__btn");
  await page.waitForFunction(() => document.documentElement.classList.contains("show--consent"));
  return { page, errors };
}

const NOTHING = { asks: false, ran: [], video: false, ga: false, stored: [] as string[] };

test("browser: nothing before a choice, nothing after reject, also on the next page", { skip }, async () => {
  const { page, errors } = await visit();
  assert.deepEqual(await state(page), { ...NOTHING, asks: true });
  await page.click('.cm__btn[data-role="necessary"]');
  assert.deepEqual(await state(page), NOTHING);
  await page.reload();
  await page.waitForTimeout(300);
  assert.deepEqual(await state(page), NOTHING);
  assert.deepEqual(errors, []);
});

test("browser: accept starts everything, withdrawing clears cookies and browser storage", { skip }, async () => {
  const { page, errors } = await visit();
  await page.click('.cm__btn[data-role="all"]');
  await page.waitForFunction(() => (window as any).ran?.length === 2);
  const all = await state(page);
  assert.deepEqual({ ...all, ran: all.ran.sort() }, { asks: false, ran: ["analytics", "marketing"], video: true, ga: true, stored: ["cart", "mp_123_mixpanel"] });
  await page.click(".consent-scan-fab");
  await Promise.all([page.waitForEvent("load"), page.click('.pm__btn[data-role="necessary"]')]);
  await page.waitForTimeout(300);
  assert.deepEqual(await state(page), { ...NOTHING, stored: ["cart"] });
  assert.deepEqual(errors, []);
});

/** `check` on a page with this body, on the same site. */
async function checkPage(body: string): Promise<{ code: number; text: string }> {
  const index = join(site, "index.html");
  const page = readFileSync(index, "utf8");
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
  writeFileSync(index, page.replace(BODY, body));
  try { return { code: await main(["check", "--browser"], root, out), text: lines.join("\n") }; } finally { writeFileSync(index, page); }
}
const app = (js: string) => { writeFileSync(join(site, "app.js"), js); return '<h1>App</h1><script type="module" src="/app.js"></script>'; };
const frame = 'const f=document.createElement("iframe");f.src="https://www.youtube.com/embed/x";document.body.append(f)';

test("browser: check opens the pages and says so", { skip }, async () => {
  const r = await checkPage(BODY);
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /Tested in a browser: 1 of 2 page\(s\): nothing before consent, after reject or after withdrawing/);
});

test("browser: code that waits in a way the files do not show passes, code that does not wait fails", { skip }, async () => {
  const config = join(root, "consent.config.json");
  const before = readFileSync(config, "utf8");
  const cfg = JSON.parse(before);
  writeFileSync(config, JSON.stringify({ ...cfg, runtime: { wait: 800 }, services: { ...cfg.services, youtube: { category: "embedded-media" } } })); // not the owner's word: the browser has to show it
  try {
    const waits = await checkPage(app(`let ok=false;function draw(){if(ok){${frame}}}window.consentScan.whenAllowed("embedded-media",()=>{ok=true});setInterval(()=>{draw();ok=false},300)`));
    assert.equal(waits.code, 0, waits.text);
    const early = await checkPage(app(frame));
    assert.equal(early.code, 1);
    assert.match(early.text, /youtube contacted BEFORE consent/);
  } finally { writeFileSync(config, before); }
});

test("browser: a lazy loader that ignores consent, and data that stays after withdrawing", { skip }, async () => {
  const lazy = await checkPage('<div style="height:3000px"></div><iframe data-src="https://www.youtube.com/embed/x"></iframe>' + app(`addEventListener("scroll",()=>{const f=document.querySelector("iframe");f.src=f.dataset.src},{once:true})`));
  assert.equal(lazy.code, 1);
  assert.match(lazy.text, /youtube contacted BEFORE consent/);
  const left = await checkPage(app(`window.consentScan.whenAllowed("analytics",()=>{document.cookie="visitor=1;path=/"})`));
  assert.equal(left.code, 1);
  assert.match(left.text, /visitor is still in the browser after the visitor WITHDREW consent/);
});

test("browser: on a subdomain, withdrawing also clears the cookies of the main domain, and one that is written while the page closes", { skip }, async () => {
  const { page } = await visit(server.url.replace("127.0.0.1", "shop.acme.test"));
  await page.click('.cm__btn[data-role="all"]');
  await page.evaluate(() => {
    document.cookie = "_ga=1;path=/;domain=.acme.test";
    document.cookie = "_ga_AB12=1;path=/;domain=.acme.test";
    document.cookie = "basket=1;path=/;domain=.acme.test";
    addEventListener("pagehide", () => { document.cookie = "_ga=2;path=/;domain=.acme.test"; });
  });
  await page.click(".consent-scan-fab");
  await Promise.all([page.waitForEvent("load"), page.click('.pm__btn[data-role="necessary"]')]);
  await page.waitForTimeout(300);
  const names = await page.evaluate(() => document.cookie.split("; ").map((c) => c.split("=")[0]).sort());
  assert.deepEqual(names, ["basket", "cc_cookie"]);
});

const PIECES = '["https:/","px.quiet"+"metrics.example","t.js"].join("/")';
const add = `const s=document.createElement("script");s.src=${PIECES};document.head.append(s)`;
for (const [name, js] of [
  ["a tracker that avoids test browsers", `if(!/bot|headless/i.test(navigator.userAgent)){${add}}`],
  ["a tracker that starts late", `setTimeout(()=>{${add}},8000)`],
  ["a picture that reports the visit", `new Image().src=["https:/","px.quiet"+"metrics.example","b"].join("/")+"?u="+encodeURIComponent(location.href)`],
] as const) test(`browser: ${name} fails`, { skip }, async () => {
  const r = await checkPage(app(js));
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /unknown host px\.quietmetrics\.example contacted BEFORE consent/);
});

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

const HIDDEN = "https://static.hotjar.com/c/hotjar-1.js"; // written in pieces, so that the files do not show it
const hidden = `[${HIDDEN.split("hotjar").map((s) => JSON.stringify(s)).join(",")}].join("hot"+"jar")`;
const wait = (category: string, src: string) => app(`window.consentScan.whenAllowed("${category}",()=>{const s=document.createElement("script");s.src=${src};document.head.append(s)})`);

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

test("browser: pictures only the browser sees are named, repeating timers run early", { skip }, async () => {
  const picture = await checkPage(app(`new Image().src=["https:/","sync.quiet"+"metrics.example","match"].join("/")+"?uid=8437"`));
  assert.match(picture.text, /also loaded images from sync\.quietmetrics\.example/);
  const timer = await checkPage(app(`const t=setInterval(()=>{clearInterval(t);${add}},8000)`));
  assert.match(timer.text, /px\.quietmetrics\.example contacted BEFORE consent/);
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

test("browser: Microsoft's tags are told the choice before they start", { skip }, async () => {
  const { page } = await visit();
  const queues = () => page.evaluate(() => ({ uet: (window as any).uetq ?? [], clarity: ((window as any).clarity?.q ?? []).map((a: any) => [...a]) }));
  assert.deepEqual((await queues()).clarity, []);
  await page.click('.cm__btn[data-role="all"]');
  await page.waitForFunction(() => (window as any).clarity);
  const said = await queues();
  assert.deepEqual(said.uet.slice(0, 3), ["consent", "default", { ad_storage: "denied" }]);
  assert.deepEqual(said.uet.slice(-3), ["consent", "update", { ad_storage: "granted" }]);
  assert.deepEqual(said.clarity[0], ["consentv2", { ad_Storage: "granted", analytics_Storage: "granted" }]);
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

test("browser: a tracker behind the wrong category fails, one behind its own passes", { skip }, async () => {
  const pixel = '"https://connect.facebook.net/en_US/fbevents.js"';
  const code = (category: string) => app(`const c=${JSON.stringify(category)};window.consentScan.whenAllowed(c,()=>{const s=document.createElement("script");s.src=${pixel};document.head.append(s)})`);
  const wrong = await checkPage(code("analytics"));
  assert.equal(wrong.code, 1, wrong.text);
  assert.match(wrong.text, /meta-pixel starts although the visitor did not allow "marketing"/);
  const right = await checkPage(code("marketing"));
  assert.equal(right.code, 0, right.text);
  assert.match(right.text, /each category on its own/);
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

test("browser: embeds follow a changed address, and a notice goes with its embed", { skip }, async () => {
  const { page } = await visit();
  const src = () => page.evaluate(() => document.querySelector("iframe")!.getAttribute("src"));
  assert.equal(await page.locator(".consent-scan-embed").count(), 1);
  await page.evaluate(() => { const f = document.createElement("iframe"); f.id = "gone"; f.setAttribute("data-src", "/video.html?2"); document.body.append(f); });
  await page.waitForFunction(() => document.querySelectorAll(".consent-scan-embed").length === 2);
  await page.evaluate(() => document.querySelector("#gone")!.remove());
  await page.waitForFunction(() => document.querySelectorAll(".consent-scan-embed").length === 1);
  await page.click('.cm__btn[data-role="all"]');
  await page.waitForFunction(() => document.querySelector("iframe")!.hasAttribute("src"));
  await page.evaluate(() => document.querySelector("iframe")!.setAttribute("data-src", "/video.html?other"));
  await page.waitForFunction(() => document.querySelector("iframe")!.getAttribute("src") === "/video.html?other");
  assert.equal(await src(), "/video.html?other");
  assert.equal(await page.evaluate(() => document.querySelector<HTMLElement>("#cc-main")!.lang), "en");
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

test("browser: an inline script that waits for a click passes, one that does not fails; a visitor number in storage fails", { skip }, async () => {
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  const cfg = JSON.parse(before);
  writeFileSync(config, JSON.stringify({ ...cfg, services: { ...cfg.services, youtube: { category: "embedded-media" } } }));
  try {
    const play = await checkPage(`<button>Play</button><script>document.querySelector("button").onclick=()=>{${frame}}</script>`);
    assert.equal(play.code, 0, play.text);
    assert.match(play.text, /youtube starts only when the visitor presses a button/);
    assert.equal((await checkPage(`<script>${frame}</script>`)).code, 1);
  } finally { writeFileSync(config, before); }
  const id = await checkPage(app('localStorage.setItem("who",crypto.randomUUID());localStorage.setItem("opened",String(Date.now()));localStorage.setItem("theme","dark")'));
  assert.equal(id.code, 1, id.text);
  assert.match(id.text, /storage local:who holds a number of its own for each visitor/);
  assert.doesNotMatch(id.text, /local:opened holds/);
});

test("browser: tags start once, in order, also when the page changed without a reload before the choice", { skip }, async () => {
  const { page } = await visit();
  const tags = '<script type="text/plain" data-category="analytics">(window.order=window.order||[]).push("a")</script><script type="text/plain" data-category="analytics" src="/one.js"></script><script type="text/plain" data-category="analytics" data-type="module">window.order.push(import.meta.url?"module":"")</script><script type="text/plain" data-category="marketing">window.order.push("never")</script>';
  writeFileSync(join(site, "one.js"), 'window.order.push("one")');
  // What Astro's ClientRouter does: the new page takes the place of the old one, with the same tags.
  const swap = () => page.evaluate((html: string) => { let box = document.querySelector("#tags"); if (!box) { box = document.createElement("div"); box.id = "tags"; document.body.append(box); } box.innerHTML = html; document.dispatchEvent(new Event("astro:after-swap")); }, tags);
  await swap(); await swap();
  await page.evaluate(() => (window as any).consentScan.showPreferences());
  await page.evaluate(() => document.querySelector<HTMLInputElement>('.section__toggle[value="analytics"]')!.click());
  await page.click('.pm__btn[data-role="save"]');
  await page.waitForFunction(() => (window as any).order?.length === 3);
  await swap();
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(() => (window as any).order), ["a", "one", "module"]);
  rmSync(join(site, "one.js"));
});

test("browser: trackers that start only at the real address, or when the mouse leaves", { skip }, async () => {
  const pixel = 'const s=document.createElement("script");s.src="https://connect.facebook.net/en_US/fbevents.js";document.head.append(s)';
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  const cfg = JSON.parse(before);
  writeFileSync(config, JSON.stringify({ ...cfg, services: { ...cfg.services, "meta-pixel": {} } }));
  try {
    for (const when of ['location.hostname==="shop.test"', 'location.protocol==="https:"', '!["localhost","127.0.0.1"].includes(location.hostname)']) {
      const live = await checkPage(app(`if(${when}){${pixel}}`));
      assert.equal(live.code, 1, when);
      assert.match(live.text, /meta-pixel contacted BEFORE consent/, when);
    }
    const leaves = await checkPage(app(`document.addEventListener("mouseout",(e)=>{if(!e.relatedTarget&&e.clientY<=0){${pixel}}})`));
    assert.match(leaves.text, /meta-pixel contacted BEFORE consent/);
    // Its own files are the ones of the build, also with a full address.
    const own = await checkPage(app(pixel).replace("/app.js", "https://www.shop.test/app.js"));
    assert.match(own.text, /meta-pixel contacted BEFORE consent/);
  } finally { writeFileSync(config, before); }
});

test("browser: the notice of an embed names the provider and allows one category", { skip }, async () => {
  const { page, errors } = await visit();
  const other = await page.context().newPage();
  await other.goto(server.url);
  await page.evaluate(() => { const f = document.createElement("iframe"); f.id = "yt"; f.setAttribute("data-src", "https://www.youtube.com/embed/abc"); document.body.append(f); });
  const notice = page.locator(".consent-scan-embed:has(+ #yt)");
  await notice.waitFor();
  assert.match(await notice.innerText(), /comes from Google LLC, which can set cookies/);
  await notice.getByRole("button", { name: 'Allow "Embedded media" and show' }).click();
  await page.waitForFunction(() => document.querySelector("#yt")!.hasAttribute("src"));
  assert.deepEqual(await page.evaluate(() => JSON.parse(decodeURIComponent(/cc_cookie=([^;]+)/.exec(document.cookie)![1]!)).categories.sort()), ["embedded-media", "necessary"]);
  assert.deepEqual(await state(page), { ...NOTHING, video: true }, "nothing else is allowed, and the banner is gone");
  assert.equal(await page.locator(".consent-scan-embed").count(), 0);
  assert.deepEqual(errors, []);
  await other.close();
});

test("browser: consent withdrawn in one tab also stops what runs in another", { skip }, async () => {
  const { page } = await visit();
  await page.click('.cm__btn[data-role="all"]');
  await page.waitForFunction(() => (window as any).ran?.length === 2);
  const other = await page.context().newPage();
  await other.goto(server.url);
  await other.click(".consent-scan-fab");
  await Promise.all([other.waitForEvent("load"), other.click('.pm__btn[data-role="necessary"]')]);
  assert.equal((await state(page)).ran.length, 2);
  await Promise.all([page.waitForEvent("load"), page.evaluate(() => { document.dispatchEvent(new Event("visibilitychange")); })]);
  await page.waitForTimeout(300);
  assert.deepEqual((await state(page)).ran, []);
});

test("browser: hosts that a library only names pass, those that it contacts do not", { skip }, async () => {
  const load = 'const s=document.createElement("script");s.src="https://cdn.unknown-lib.test/x.js";document.head.append(s)';
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(before), runtime: { wait: 800, pages: [], maxPages: 6 } })); // every page
  try {
    const named = await checkPage(app(`window.later=()=>{${load}}`));
    assert.equal(named.code, 0, named.text);
    assert.match(named.text, /cdn\.unknown-lib\.test is in your JavaScript, but no page loaded it/);
    for (const code of [load, `window.consentScan.whenAllowed("analytics",()=>{${load}})`]) {
      const used = await checkPage(app(code));
      assert.equal(used.code, 1, used.text);
      assert.match(used.text, /unknown host cdn\.unknown-lib\.test/);
    }
    const click = await checkPage("<button>Go</button>" + app(`document.querySelector("button").onclick=()=>{${load}}`));
    assert.match(click.text, /unclassified third-party host cdn\.unknown-lib\.test/);
    const template = await checkPage('<template><script src="https://cdn.unknown-lib.test/x.js"></script></template>' + app(""));
    assert.equal(template.code, 0, template.text);
  } finally { writeFileSync(config, before); }
});
