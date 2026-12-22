/** The generated banner in a real browser: choices, tags, embeds, other tabs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BODY, NOTHING, server, site, skip, state, visit } from "./browser-site.js";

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

test("browser: tags that expect a page that is still loading work after a click on accept", { skip }, async () => {
  const index = join(site, "index.html"), page = readFileSync(index, "utf8");
  const tag = (js: string) => `<script type="text/plain" data-category="analytics">${js}</script>`;
  writeFileSync(join(site, "slow.js"), 'window.lib = 1; document.write("<i id=external></i>");');
  writeFileSync(index, page.replace(BODY, `<h1 id="title">Shop</h1><script>window.seen=[]; window.consentScan.whenAllowed("analytics", () => seen.push("code " + window.lib));</script>`
    + tag('addEventListener("load", () => seen.push("load")); document.addEventListener("DOMContentLoaded", { handleEvent() { seen.push("ready"); } });')
    + tag('window.onload = () => seen.push("onload");')
    + tag(`document.write("<b id=wri"); document.write("tten></b><scr"+"ipt>seen.push('nested')</scr"+"ipt>");`)
    + '<script type="text/plain" data-category="analytics" src="/slow.js"></script>'));
  try {
    const { page: p, errors } = await visit();
    await p.click('.cm__btn[data-role="all"]');
    await p.waitForFunction(() => (window as any).seen.length >= 5 && document.querySelector("#external"));
    assert.deepEqual(await p.evaluate(() => (window as any).seen.sort()), ["code 1", "load", "nested", "onload", "ready"]);
    assert.equal(await p.locator("#title").count(), 1, "the page is still there");
    assert.equal(await p.locator("#written").count(), 1);
    await p.reload(); // the choice is known: each runs once
    await p.waitForTimeout(500);
    assert.deepEqual(await p.evaluate(() => (window as any).seen.sort()), ["code 1", "load", "nested", "onload", "ready"]);
    assert.deepEqual(errors, []);
  } finally { writeFileSync(index, page); }
});
