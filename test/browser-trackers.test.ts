/** `check` in a real browser: trackers that hide, start late or only sometimes. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { add, app, BODY, checkPage, frame, root, skip } from "./browser-site.js";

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

test("browser: pictures only the browser sees are named, repeating timers run early", { skip }, async () => {
  const picture = await checkPage(app(`new Image().src=["https:/","sync.quiet"+"metrics.example","match"].join("/")+"?uid=8437"`));
  assert.match(picture.text, /also loaded images from sync\.quietmetrics\.example/);
  const timer = await checkPage(app(`const t=setInterval(()=>{clearInterval(t);${add}},8000)`));
  assert.match(timer.text, /px\.quietmetrics\.example contacted BEFORE consent/);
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

for (const [name, js] of [
  ["a tracker that avoids test browsers", `if(!/bot|headless/i.test(navigator.userAgent)){${add}}`],
  ["a tracker that starts late", `setTimeout(()=>{${add}},8000)`],
  ["a picture that reports the visit", `new Image().src=["https:/","px.quiet"+"metrics.example","b"].join("/")+"?u="+encodeURIComponent(location.href)`],
] as const) test(`browser: ${name} fails`, { skip }, async () => {
  const r = await checkPage(app(js));
  assert.equal(r.code, 1, r.text);
  assert.match(r.text, /unknown host px\.quietmetrics\.example contacted BEFORE consent/);
});

const HOTJAR = 'const s=document.createElement("script");s.src="https://static.hotjar.com/c/hotjar-1.js";document.head.append(s)';

/** `check` with these services in the banner, and every page opened. */
async function checkWith(services: Record<string, object>, body: string): Promise<{ code: number; text: string }> {
  const config = join(root, "consent.config.json"), before = readFileSync(config, "utf8");
  const cfg = JSON.parse(before);
  writeFileSync(config, JSON.stringify({ ...cfg, services: { ...cfg.services, ...services }, runtime: { wait: 800, pages: [], maxPages: 6 } }));
  try {
    await main(["generate"], root, { log() {}, error() {} });
    return await checkPage(body);
  } finally { writeFileSync(config, before); await main(["generate"], root, { log() {}, error() {} }); }
}

test("browser: a tracker for some visitors fails", { skip }, async () => {
  const ad = await checkWith({ hotjar: { include: true } }, `<script>if(location.search.includes("gclid")){${HOTJAR}}</script>`);
  assert.match(ad.text, /hotjar contacted BEFORE consent, on a phone or for a visitor from an ad/);
  const language = await checkWith({ hotjar: { include: true } }, `<script>if(navigator.language==="xx"){${HOTJAR}}</script>`);
  assert.equal(language.code, 1, language.text);
  assert.match(language.text, /No page loaded it in the test, so it starts only for some visitors/);
});

test("browser: what waits but cannot start is reported", { skip }, async () => {
  const maps = await checkWith({ "google-maps": { include: true } }, '<script type="text/plain" data-category="embedded-media" src="https://maps.googleapis.com/maps/api/js?key=K"></script><div id="map"></div><script>new google.maps.Map(document.getElementById("map"), {})</script>');
  assert.equal(maps.code, 1, maps.text);
  assert.match(maps.text, /uses "google" before the visitor allows Google Maps/);
  const never = await checkWith({ hotjar: { include: true } }, `<script type="text/plain" data-category="analytics">addEventListener("my-own-event",()=>{${HOTJAR}})</script>`);
  assert.equal(never.code, 0, never.text);
  assert.match(never.text, /warning: hotjar waits for consent in index\.html, but did not start/);
  const starts = await checkWith({ hotjar: { include: true } }, `<script type="text/plain" data-category="analytics">addEventListener("load",()=>{${HOTJAR}})</script>`);
  assert.equal(starts.code, 0, starts.text);
  assert.doesNotMatch(starts.text, /did not start/);
  const event = await checkWith({ hotjar: { include: true } }, `<script type="text/plain" data-category="analytics">addEventListener("CookiebotOnAccept",()=>{${HOTJAR}})</script>`);
  const early = await checkPage("<script>delete window.consentScan;window.consentScan.whenAllowed('analytics',()=>{})</script>");
  assert.equal(early.code, 1, early.text);
  assert.match(early.text, /uses window\.consentScan before it exists/);
  assert.match(event.text, /waits for another consent manager/);
});

test("browser: a video that opens by a click on a picture passes", { skip }, async () => {
  const r = await checkWith({ youtube: { category: "embedded-media" } }, `<div id="v" style="cursor:pointer">▶</div><script>document.querySelector("#v").onclick=()=>{${frame}}</script>` + app(`window.also=()=>{${frame}}`));
  assert.equal(r.code, 0, r.text);
  assert.equal(r.text.match(/youtube starts only when the visitor presses/g)?.length, 1, r.text);
});

test("browser: early connections after consent, visitor numbers in several forms, usual cookies", { skip }, async () => {
  const connect = 'const l=document.createElement("link");l.rel="preconnect";l.href="https://www.googletagmanager.com";document.head.append(l)';
  const after = await checkPage(app(`window.consentScan.whenAllowed("analytics",()=>{${connect}})`));
  assert.equal(after.code, 0, after.text);
  const before = await checkPage(app(`setTimeout(()=>{${connect}})`));
  assert.match(before.text, /contacted BEFORE consent[^\n]*googletagmanager/);
  const fine = await checkPage(app('document.cookie="PHPSESSID=abc123def456;path=/";document.cookie="lang=en;path=/";localStorage.setItem("seen",new Date().toISOString());localStorage.setItem("cfg",JSON.stringify({at:Date.now(),width:innerWidth,theme:"dark"}))'));
  assert.equal(fine.code, 0, fine.text);
  const ids = await checkPage(app('const r=()=>Math.random().toString(36).slice(2);localStorage.setItem("a1",r()+"0a");localStorage.setItem("b1",JSON.stringify({v:1,user:{id:"x1"+r()}}));localStorage.setItem("c1",Date.now()+"."+Math.floor(1e9+Math.random()*1e9))'));
  assert.equal(ids.code, 1, ids.text);
  for (const key of ["a1", "b1", "c1"]) assert.match(ids.text, new RegExp(`local:${key} holds a number of its own`));
});
