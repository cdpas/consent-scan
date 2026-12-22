/** `consent-scan runtime`: loads the pages in a browser and records what happens before, after accept and after reject. */
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { PIXEL_ADDRESS } from "./classify.js";
import { analyze, serviceOf, type Observation, type RuntimeFindings } from "./runtime/analyze.js";
import { serve } from "./runtime/serve.js";
import { hostOf, isOwnHost, walk } from "./scan.js";
import { slashes } from "./text.js";
import type { Config } from "./types.js";

export function pagePaths(dir: string, max: number): string[] {
  const paths = walk(dir)
    .map((f) => slashes(relative(dir, f)))
    .filter((f) => !/^(200|404|500)(\.html?|\/index\.html?)$/i.test(f)) // app shells and error pages
    .map((f) => "/" + f.replace(/index\.html?$/, ""))
    .sort((a, b) => a.length - b.length);
  return [...new Set(paths)].slice(0, max);
}

export interface RuntimeOptions { allowNetwork?: boolean; pages?: string[]; maxPages?: number; wait?: number; log?: (s: string) => void }

/** There is nothing to run the scan with. */
export class NoBrowser extends Error {}

export async function loadPlaywright(): Promise<any> {
  for (const name of ["playwright-core", "playwright"]) {
    try { return await import(name); } catch { /* try next */ }
  }
  throw new NoBrowser('The runtime scan needs a browser driver. Install it once with: npm i -D playwright-core (and have Chrome/Chromium installed, or set CHROME_PATH).');
}

export async function launch(pw: any): Promise<any> {
  const candidates = [process.env["CHROME_PATH"], undefined, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].filter((x, i) => i === 1 || (x && existsSync(x)));
  let last: unknown;
  for (const exe of candidates) {
    try { return await pw.chromium.launch(exe ? { executablePath: exe } : {}); } catch (e) { last = e; }
  }
  throw new NoBrowser("No browser found: " + (last instanceof Error ? last.message.split("\n")[0] : String(last)));
}

/** Runs one page through the three scenarios. External requests are recorded and blocked unless allowNetwork. */
async function observe(browser: any, base: string, path: string, action: "none" | "accept" | "reject", cfg: Config, opt: RuntimeOptions, firstParty: string[] = [], withdraw = false): Promise<Observation> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: "block" }); // a service worker would hide requests from us
  // Banner libraries hide the banner from automated browsers by default; present as a normal one.
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  const page = await ctx.newPage();
  const requests: string[] = [];
  const images: string[] = [];
  const siteHost = hostOf(base);
  const own = (h: string) => h === siteHost || firstParty.some((f) => isOwnHost(h, f));
  await page.route("**/*", (route: any) => {
    const url: string = route.request().url();
    if (/^https?:/i.test(url)) {
      const h = hostOf(url);
      if (!own(h)) {
        const service = serviceOf(url, cfg);
        // Plain images (no tracker domain, no address that counts visits) only reveal the IP address: listed apart, like the static scan does.
        if (route.request().resourceType() === "image" && !service && !PIXEL_ADDRESS.test(url.split(/[?#]/)[0]!)) images.push(h);
        else requests.push(url);
        // Necessary services (consent managers, captchas, payments) must run, or the page cannot ask for consent at all.
        return opt.allowNetwork || service?.category === "necessary" ? route.continue() : route.abort();
      }
    }
    return route.continue();
  });
  page.on("websocket", (ws: any) => { // chat widgets, live analytics
    const url = String(ws.url()).replace(/^ws/i, "http");
    if (!own(hostOf(url))) requests.push(url);
  });
  // The site's own scripts and styles that do not load: the page is not running as it does online.
  const missing: string[] = [];
  page.on("response", (r: any) => {
    if (r.status() >= 400 && hostOf(r.url()) === siteHost && ["script", "stylesheet"].includes(r.request().resourceType())) missing.push(new URL(r.url()).pathname);
  });
  await page.goto(base + path, { waitUntil: "load" }).catch(() => undefined);
  await page.waitForTimeout(1500);
  if (action !== "none") {
    const sel = action === "accept" ? cfg.runtime.acceptSelector : cfg.runtime.rejectSelector;
    try { await page.click(sel, { timeout: 5000 }); } catch {
      await ctx.close();
      return { requests, cookies: [], bannerMissing: true, images };
    }
  }
  // Delayed tags usually wait for the first user action, lazy embeds for the moment they come into view.
  const use = async () => {
    await page.mouse.move(120, 120);
    await page.keyboard.press("Tab");
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, 700);
      await page.waitForTimeout(60);
      if (await page.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 2).catch(() => true)) break;
    }
    await page.waitForTimeout(opt.wait ?? cfg.runtime.wait);
  };
  const cookieNames = async (): Promise<string[]> => (await ctx.cookies()).map((c: any) => c.name as string);
  const storageKeys = (): Promise<string[]> => page.evaluate(() => {
    const keys = (s: Storage, p: string) => { const o: string[] = []; for (let i = 0; i < s.length; i++) o.push(p + s.key(i)); return o; };
    try { return [...keys(localStorage, "local:"), ...keys(sessionStorage, "session:")]; } catch { return []; }
  }).catch(() => []);
  await use();
  const cookies = await cookieNames();
  const storage = await storageKeys();
  // Categories that tags and embeds on the page wait for (they must exist in the banner, or nobody can allow them).
  const waitingCategories: string[] = await page.$$eval('iframe[data-src]:not([src]), script[type="text/plain"][data-category]',
    (els: any[]) => els.map((e) => e.getAttribute("data-category") || "embedded-media")).catch(() => []);
  // Same-site links, to find more pages (single-page apps have only one HTML file).
  const links: string[] = await page.$$eval("a[href]", (as: any[]) => as.map((a) => a.href)).catch(() => []);
  const withdrawn = withdraw ? await takeBack(page, requests, use, async () => ({ cookies: await cookieNames(), storage: await storageKeys() })) : undefined;
  await ctx.close();
  const ownLinks = links.filter((l) => hostOf(l) === siteHost).map((l) => l.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0] || "/");
  return { requests, cookies, storage, links: [...new Set(ownLinks)], images: [...new Set(images)], waitingCategories: [...new Set(waitingCategories)], missing: [...new Set(missing)], ...(withdrawn ? { requests: withdrawn.before, withdrawn: withdrawn.after } : {}) };
}

/** Rejects everything in the settings of our own banner and looks again. Other banners: undefined. */
async function takeBack(page: any, requests: string[], use: () => Promise<void>, left: () => Promise<{ cookies: string[]; storage: string[] }>): Promise<{ before: string[]; after: Observation } | undefined> {
  let from = requests.length;
  try {
    if (!await page.evaluate(() => { const c = (globalThis as any).consentScan; c?.showPreferences?.(); return !!c?.showPreferences; })) return undefined;
    // Trackers that already run may still send something while the page closes. What counts is the page that opens then.
    const reload = page.waitForEvent("framenavigated", { predicate: (f: any) => f === page.mainFrame(), timeout: 4000 }).then(() => { from = requests.length; }, () => undefined);
    await page.click('.pm__btn[data-role="necessary"]', { timeout: 3000 });
    await reload;
    await use();
  } catch { return undefined; }
  return { before: requests.slice(0, from), after: { requests: requests.slice(from), ...await left() } };
}

export interface PageResult { path: string; banner: boolean; /** Withdrawing consent was tested here. */ withdrawn: boolean; findings: RuntimeFindings; imageHosts: string[]; waitingCategories: string[]; /** Own scripts and styles that did not load. */ missing: string[] }

/** Scan the build folder (served locally) or, with `url`, a deployed site. */
export async function runtimeScan(buildDir: string, cfg: Config, opt: RuntimeOptions & { url?: string } = {}): Promise<PageResult[]> {
  const browser = await launch(await loadPlaywright());
  const srv = opt.url ? { url: new URL(opt.url).origin, close: () => undefined } : await serve(buildDir);
  const firstParty = [hostOf(cfg.siteUrl), opt.url ? hostOf(opt.url) : ""].filter(Boolean);
  try {
    const fixed = opt.pages?.length ? opt.pages : cfg.runtime.pages;
    const max = opt.maxPages ?? cfg.runtime.maxPages;
    const queue = fixed.length ? [...fixed] : opt.url ? [new URL(opt.url).pathname || "/"] : pagePaths(buildDir, max);
    const done = new Set<string>();
    const out: PageResult[] = [];
    let withdrawalTested = false;
    /** The next address that was not seen yet. */
    const next = (): string | undefined => {
      while (queue.length && done.size < (fixed.length || max)) {
        const p = queue.shift()!;
        const page = p.replace(/(?<=.)\/$/, ""); // "/about" and "/about/" are one page
        if (!done.has(page)) { done.add(page); return p; }
      }
      return undefined;
    };
    const visit = async (p: string) => {
      opt.log?.(`  ${p}`);
      const look = (action: "none" | "accept" | "reject") => observe(browser, srv.url, p, action, cfg, opt, firstParty, action === "accept" && !withdrawalTested);
      const [before, accepted, afterReject] = await Promise.all([look("none"), look("accept"), look("reject")]);
      const banner = !accepted.bannerMissing;
      withdrawalTested ||= !!accepted.withdrawn; // it is the same banner on every page
      // No banner: what loads without any choice is all there is.
      const rejected = banner ? afterReject : before;
      out.push({ path: p, banner, withdrawn: !!accepted.withdrawn, waitingCategories: before.waitingCategories ?? [], missing: before.missing ?? [], imageHosts: [...new Set([...(before.images ?? []), ...(accepted.images ?? [])])], findings: analyze(before, banner ? accepted : before, rejected, firstParty, { ...cfg, necessaryStorage: cfg.runtime.necessaryStorage }) });
      if (!fixed.length) for (const l of before.links ?? []) if (!/\.(?!html?$)[a-z0-9]{1,5}$/i.test(l)) queue.push(l);
    };
    for (let p = next(); p !== undefined; p = next()) {
      const second = done.size > 1 ? next() : undefined; // two at a time, after the first page (it gives the links and tests withdrawing)
      await Promise.all([visit(p), ...(second === undefined ? [] : [visit(second)])]);
    }
    return out;
  } finally {
    await browser.close();
    srv.close();
  }
}
