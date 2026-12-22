/** The generated banner in a real browser, on a plain HTML site without a bundler (the recipe of the README). Skipped where no browser is installed. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { PKG_ROOT } from "../src/paths.js";
import { launch, loadPlaywright } from "../src/runtime.js";
import { serve } from "../src/runtime/serve.js";

const root = mkdtempSync(join(tmpdir(), "cs-browser-"));
const site = join(root, "site");
const browser = await loadPlaywright().then(launch).catch(() => undefined);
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
  const services = Object.fromEntries(["ga4", "mixpanel", "meta-pixel", "youtube"].map((id) => [id, { include: true }]));
  writeFileSync(join(root, "consent.config.json"), JSON.stringify({ siteUrl: "https://shop.test", buildDir: "site", outDir: "site/consent", controller: { name: "Shop", address: "Street 1", email: "me@shop.test" }, services }));
  const quiet = { log() {}, error() {} };
  writeFileSync(join(site, "video.html"), "<p>video</p>");
  await main(["generate"], root, quiet);
  const page = (head: string) => `<!doctype html><html lang="en"><head>${head}<title>Shop</title>
<link rel="stylesheet" href="/vendor/cookieconsent.css"><link rel="stylesheet" href="/consent/theme.css">
<script type="importmap">{ "imports": { "vanilla-cookieconsent": "/vendor/cookieconsent.esm.js" } }</script>
<script type="module" src="/consent/init.js"></script></head><body>${BODY}</body></html>`;
  writeFileSync(join(site, "index.html"), page(readFileSync(join(site, "consent/head.html"), "utf8")));
  await main(["generate"], root, quiet);
  assert.equal(await main(["check"], root, quiet), 0);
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

async function visit(): Promise<{ page: any; errors: string[] }> {
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false })); // the banner hides from robots
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e: Error) => errors.push(e.message));
  await page.goto(server.url);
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
