/** The generated banner in a real browser, on a plain HTML site without a bundler (the recipe of the README). Skipped where no browser is installed. */
import { after, before } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { PKG_ROOT } from "../src/paths.js";
import { launch, loadPlaywright } from "../src/runtime.js";
import { serve } from "../src/runtime/serve.js";

export const root = mkdtempSync(join(tmpdir(), "cs-browser-"));
export const site = join(root, "site");
export const browser = await loadPlaywright().then((pw) => launch(pw, ["--host-resolver-rules=MAP *.acme.test 127.0.0.1"])).catch(() => undefined);
export const skip = !browser && !process.env["CI"] ? "no browser" : false; // on CI a missing browser is an error
export let server: Awaited<ReturnType<typeof serve>>;

export const BODY = `<h1>Shop</h1>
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

export const state = (page: any) => page.evaluate(() => ({
  asks: document.documentElement.classList.contains("show--consent"),
  ran: (window as any).ran ?? [],
  video: document.querySelector("iframe")!.hasAttribute("src"),
  ga: document.cookie.includes("_ga="),
  stored: Object.keys(localStorage).sort(),
}));

export async function visit(url = server.url): Promise<{ page: any; errors: string[] }> {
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

export const NOTHING = { asks: false, ran: [], video: false, ga: false, stored: [] as string[] };

/** `check` on a page with this body, on the same site. */
export async function checkPage(body: string): Promise<{ code: number; text: string }> {
  const index = join(site, "index.html");
  const page = readFileSync(index, "utf8");
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
  writeFileSync(index, page.replace(BODY, body));
  try { return { code: await main(["check", "--browser"], root, out), text: lines.join("\n") }; } finally { writeFileSync(index, page); }
}
export const app = (js: string) => { writeFileSync(join(site, "app.js"), js); return '<h1>App</h1><script type="module" src="/app.js"></script>'; };
export const frame = 'const f=document.createElement("iframe");f.src="https://www.youtube.com/embed/x";document.body.append(f)';

export const PIECES = '["https:/","px.quiet"+"metrics.example","t.js"].join("/")';
export const add = `const s=document.createElement("script");s.src=${PIECES};document.head.append(s)`;

export const HIDDEN = "https://static.hotjar.com/c/hotjar-1.js"; // written in pieces, so that the files do not show it
export const hidden = `[${HIDDEN.split("hotjar").map((s) => JSON.stringify(s)).join(",")}].join("hot"+"jar")`;
export const wait = (category: string, src: string) => app(`window.consentScan.whenAllowed("${category}",()=>{const s=document.createElement("script");s.src=${src};document.head.append(s)})`);
