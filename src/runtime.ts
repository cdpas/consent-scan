import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize, relative } from "node:path";
import { SERVICES } from "./classify.js";
import { hostOf, walk } from "./scan.js";
import type { Category, Config } from "./types.js";

/** What the browser did in one scenario (nothing chosen, accepted all, rejected all). */
export interface Observation { requests: string[]; cookies: string[]; links?: string[]; bannerMissing?: boolean; images?: string[]; storage?: string[]; waitingCategories?: string[] }

export interface HostInfoRt { host: string; service?: string; category?: Category; url?: string }
export interface RuntimeFindings {
  /** Non-necessary third parties contacted before the visitor chose anything. */
  beforeConsent: HostInfoRt[];
  /** Non-necessary third parties still contacted after "reject all". */
  afterReject: HostInfoRt[];
  /** Hosts nobody classified yet, contacted before a choice or after reject: warnings, not proof of tracking. */
  unknownBeforeConsent: string[];
  unknownAfterReject: string[];
  /** Hosts seen after "accept all" that the service list does not know. */
  unknownAfterAccept: string[];
  /** Cookies seen after accept that no known service explains. */
  unknownCookies: string[];
  /** Cookies present before a choice that are not strictly necessary. */
  cookiesBeforeConsent: string[];
  /** Cookies that remain after reject. */
  cookiesAfterReject: string[];
  servicesAfterAccept: string[];
  /** localStorage/sessionStorage keys of known non-necessary services before consent or after reject (violation, like cookies). */
  trackerStorage: string[];
  /** Other storage keys present before consent: fine only if strictly necessary (ePrivacy covers storage, not only cookies). */
  storageToReview: string[];
}

const OWN_COOKIES = [/^cc_cookie$/];

function matchHost(url: string): { id: string; category: Category } | null {
  const u = url.replace(/^https?:\/\//i, "").replace(/^\/\//, "").split(/[?#]/)[0]!;
  for (const s of SERVICES) if (s.domains.some((d) => u.includes(d))) return { id: s.id, category: s.category };
  return null;
}

function cookieKnown(name: string): boolean {
  if (OWN_COOKIES.some((r) => r.test(name))) return true;
  for (const s of SERVICES) for (const c of s.cookies) {
    const re = new RegExp("^" + c.name.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
    if (re.test(name)) return true;
  }
  return false;
}

function cookieNecessary(name: string): boolean {
  if (OWN_COOKIES.some((r) => r.test(name))) return true;
  for (const s of SERVICES) if (s.category === "necessary") for (const c of s.cookies)
    if (new RegExp("^" + c.name.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$").test(name)) return true;
  return false;
}

/** Third-party hosts in a request list. `firstParty` are the site's own hosts (subdomains count); `known` are hosts the owner classified in the config. */
export function thirdParties(requests: string[], firstParty: string[], known: Config["hosts"] = {}): HostInfoRt[] {
  const seen = new Map<string, HostInfoRt>();
  for (const r of requests) {
    const host = hostOf(r);
    if (!host || host === "127.0.0.1" || host === "localhost") continue;
    if (firstParty.some((f) => f && (host === f || host.endsWith("." + f)))) continue;
    const m = matchHost(r);
    const k = known[host];
    const key = host + "|" + (m?.id ?? "");
    if (seen.has(key)) continue; // one host can serve several services (googletagmanager.com: gtag and gtm)
    seen.set(key, { host, url: r.slice(0, 120), ...(m ? { service: m.id, category: m.category } : k ? { service: "host:" + host, category: k.category } : {}) });
  }
  return [...seen.values()];
}

/** Pure analysis of the three scenarios; unit-testable without a browser. */
/** A storage key that matches a cookie name of a known non-necessary service (Hotjar, Clarity, GA ... also use storage). */
function trackerKey(name: string): boolean {
  for (const s of SERVICES) if (s.category !== "necessary") for (const c of s.cookies) {
    const re = new RegExp("^" + c.name.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
    if (re.test(name)) return true;
  }
  return /^(_hj|_cl[ks]|_ga|_fb|_tt|_pin|_uet|amplitude|mp_|ajs_)/i.test(name);
}

export function analyze(before: Observation, accepted: Observation, rejected: Observation, firstParty: string[], known: Config["hosts"] = {}, necessaryStorageKeys: string[] = []): RuntimeFindings {
  const necessaryStorage = [...necessaryStorageKeys, "vue-router:*", "nuxt*", "__nuxt*", "astro:*", "cc_cookie"].map((k) => new RegExp("^" + k.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$"));
  const nonNecessary = (h: HostInfoRt) => h.category !== undefined && h.category !== "necessary";
  const unknown = (h: HostInfoRt) => h.category === undefined;
  const b = thirdParties(before.requests, firstParty, known);
  const rj = thirdParties(rejected.requests, firstParty, known);
  const afterAccept = thirdParties(accepted.requests, firstParty, known);
  return {
    beforeConsent: b.filter(nonNecessary),
    afterReject: rj.filter(nonNecessary),
    unknownBeforeConsent: [...new Set(b.filter(unknown).map((h) => h.host))],
    unknownAfterReject: [...new Set(rj.filter(unknown).map((h) => h.host))],
    unknownAfterAccept: [...new Set(afterAccept.filter(unknown).map((h) => h.host))],
    unknownCookies: [...new Set(accepted.cookies.filter((c) => !cookieKnown(c)))],
    cookiesBeforeConsent: [...new Set(before.cookies.filter((c) => !cookieNecessary(c)))],
    cookiesAfterReject: [...new Set(rejected.cookies.filter((c) => !cookieNecessary(c)))],
    servicesAfterAccept: [...new Set(afterAccept.flatMap((h) => (h.service ? [h.service] : [])))],
    trackerStorage: [...new Set([...(before.storage ?? []), ...(rejected.storage ?? [])].filter((k) => trackerKey(k.replace(/^(local|session):/, ""))))],
    storageToReview: [...new Set((before.storage ?? []).filter((k) => !trackerKey(k.replace(/^(local|session):/, "")) && !necessaryStorage.some((re) => re.test(k.replace(/^(local|session):/, "")))))]
  };
}

export function hasViolations(f: RuntimeFindings): boolean {
  return f.beforeConsent.length > 0 || f.afterReject.length > 0 || f.cookiesBeforeConsent.length > 0 || f.cookiesAfterReject.length > 0 || f.trackerStorage.length > 0;
}

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };

/** Tiny static server for the build folder, so no deployed site is needed. */
export function serve(dir: string): Promise<{ url: string; close: () => void }> {
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let p = normalize(decodeURIComponent((req.url || "/").split("?")[0]!)).replace(/^(\.\.[/\\])+/, "");
      let f = join(dir, p);
      if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
      if (!existsSync(f)) { const h = f + ".html"; if (existsSync(h)) f = h; }
      if (!existsSync(f) && !extname(p)) {
        // Single-page apps: unknown routes get the app shell, like a static host with a fallback.
        for (const shell of ["200.html", "index.html"]) if (existsSync(join(dir, shell))) { f = join(dir, shell); break; }
      }
      if (!existsSync(f)) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" });
      res.end(readFileSync(f));
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}

export function pagePaths(dir: string, max: number): string[] {
  const paths = walk(dir)
    .map((f) => relative(dir, f).replace(/\\/g, "/"))
    .filter((f) => !/^(200|404|500)(\.html?|\/index\.html?)$/i.test(f)) // app shells and error pages
    .map((f) => "/" + f.replace(/index\.html?$/, ""))
    .sort((a, b) => a.length - b.length);
  return [...new Set(paths)].slice(0, max);
}

export interface RuntimeOptions { allowNetwork?: boolean; pages?: string[]; maxPages?: number; wait?: number; log?: (s: string) => void }

async function loadPlaywright(): Promise<any> {
  for (const name of ["playwright-core", "playwright"]) {
    try { return await import(name); } catch { /* try next */ }
  }
  throw new Error('The runtime scan needs a browser driver. Install it once with: npm i -D playwright-core (and have Chrome/Chromium installed, or set CHROME_PATH).');
}

async function launch(pw: any): Promise<any> {
  const candidates = [process.env["CHROME_PATH"], undefined, "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].filter((x, i) => i === 1 || (x && existsSync(x)));
  let last: unknown;
  for (const exe of candidates) {
    try { return await pw.chromium.launch(exe ? { executablePath: exe } : {}); } catch (e) { last = e; }
  }
  throw new Error("No browser found: " + (last instanceof Error ? last.message.split("\n")[0] : String(last)));
}

/** Runs one page through the three scenarios. External requests are recorded and blocked unless allowNetwork. */
async function observe(browser: any, base: string, path: string, action: "none" | "accept" | "reject", cfg: Config, opt: RuntimeOptions, firstParty: string[] = []): Promise<Observation> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  // Banner libraries hide the banner from automated browsers by default; present as a normal one.
  await ctx.addInitScript(() => Object.defineProperty(navigator, "webdriver", { get: () => false }));
  const page = await ctx.newPage();
  const requests: string[] = [];
  const images: string[] = [];
  const siteHost = hostOf(base);
  const own = (h: string) => h === siteHost || firstParty.some((f) => f && (h === f || h.endsWith("." + f)));
  await page.route("**/*", (route: any) => {
    const url: string = route.request().url();
    if (/^https?:/i.test(url)) {
      const h = hostOf(url);
      if (!own(h)) {
        // Plain images (no tracker domain) only reveal the IP address: listed apart, like the static scan does.
        if (route.request().resourceType() === "image" && !matchHost(url)) images.push(h);
        else requests.push(url);
        // Necessary services (consent managers, captchas, payments) must run, or the page cannot ask for consent at all.
        return opt.allowNetwork || matchHost(url)?.category === "necessary" ? route.continue() : route.abort();
      }
    }
    return route.continue();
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
  // Delayed tags usually wait for the first user action: give them one.
  await page.mouse.move(120, 120);
  await page.mouse.wheel(0, 500);
  await page.keyboard.press("Tab");
  await page.waitForTimeout(opt.wait ?? cfg.runtime.wait);
  const cookies = (await ctx.cookies()).map((c: any) => c.name as string);
  const storage: string[] = await page.evaluate(() => {
    const keys = (s: Storage, p: string) => { const o: string[] = []; for (let i = 0; i < s.length; i++) o.push(p + s.key(i)); return o; };
    try { return [...keys(localStorage, "local:"), ...keys(sessionStorage, "session:")]; } catch { return []; }
  }).catch(() => []);
  // Categories that tags and embeds on the page wait for (they must exist in the banner, or nobody can allow them).
  const waitingCategories: string[] = await page.$$eval('iframe[data-src]:not([src]), script[type="text/plain"][data-category]',
    (els: any[]) => els.map((e) => e.getAttribute("data-category") || "embedded-media")).catch(() => []);
  // Same-site links, to find more pages (single-page apps have only one HTML file).
  const links: string[] = await page.$$eval("a[href]", (as: any[]) => as.map((a) => a.href)).catch(() => []);
  await ctx.close();
  const ownLinks = links.filter((l) => hostOf(l) === siteHost).map((l) => l.replace(/^https?:\/\/[^/]+/, "").split(/[?#]/)[0] || "/");
  return { requests, cookies, storage, links: [...new Set(ownLinks)], images: [...new Set(images)], waitingCategories: [...new Set(waitingCategories)] };
}

export interface PageResult { path: string; banner: boolean; findings: RuntimeFindings; imageHosts: string[]; waitingCategories: string[] }

/** Scan the build folder (served locally) or, with `url`, a deployed site. */
export async function runtimeScan(buildDir: string, cfg: Config, opt: RuntimeOptions & { url?: string } = {}): Promise<PageResult[]> {
  const pw = await loadPlaywright();
  const browser = await launch(pw);
  const srv = opt.url ? { url: new URL(opt.url).origin, close: () => undefined } : await serve(buildDir);
  const firstParty = [hostOf(cfg.siteUrl), opt.url ? hostOf(opt.url) : ""].filter(Boolean);
  try {
    const fixed = opt.pages?.length ? opt.pages : cfg.runtime.pages;
    const max = opt.maxPages ?? cfg.runtime.maxPages;
    const queue = fixed.length ? [...fixed] : opt.url ? [new URL(opt.url).pathname || "/"] : pagePaths(buildDir, max);
    const done = new Set<string>();
    const out: PageResult[] = [];
    while (queue.length && out.length < (fixed.length || max)) {
      const p = queue.shift()!;
      if (done.has(p)) continue;
      done.add(p);
      opt.log?.(`  ${p}`);
      const before = await observe(browser, srv.url, p, "none", cfg, opt, firstParty);
      const accepted = await observe(browser, srv.url, p, "accept", cfg, opt, firstParty);
      const banner = !accepted.bannerMissing;
      // No banner: what loads without any choice is all there is.
      const rejected = banner ? await observe(browser, srv.url, p, "reject", cfg, opt, firstParty) : before;
      out.push({ path: p, banner, waitingCategories: before.waitingCategories ?? [], imageHosts: [...new Set([...(before.images ?? []), ...(accepted.images ?? [])])].filter((h) => !firstParty.some((f) => h === f || h.endsWith("." + f))), findings: analyze(before, banner ? accepted : before, rejected, firstParty, cfg.hosts, cfg.runtime.necessaryStorage) });
      if (!fixed.length) for (const l of before.links ?? []) if (!done.has(l) && !/\.(?!html?$)[a-z0-9]{1,5}$/i.test(l)) queue.push(l);
    }
    return out;
  } finally {
    await browser.close();
    srv.close();
  }
}
