import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PKG_ROOT } from "./paths.js";
import { hostOf } from "./scan.js";
import type { Category, Config, Detected, Resource, Result, Service } from "./types.js";

export const SERVICES: Service[] = JSON.parse(readFileSync(join(PKG_ROOT, "data", "services.json"), "utf8"));
export const CATEGORIES: Category[] = ["necessary", "preferences", "analytics", "marketing", "embedded-media"];

/** The service a URL belongs to: the one with the most specific (longest) matching domain. */
export function serviceForUrl(url: string): Service | undefined {
  let best: { svc: Service; len: number } | undefined;
  for (const s of SERVICES) for (const d of s.domains) if (url.includes(d) && (!best || d.length > best.len)) best = { svc: s, len: d.length };
  return best?.svc;
}

function fingerprint(f: string): RegExp {
  return new RegExp(f.replace(/\($/, "\\("));
}

/**
 * All services a tag belongs to. `loads`: the tag mentions the provider's domain, so it can load something.
 * A fingerprint-only match (e.g. `gtag("config", ...)`) just configures a tag. One inline script can hold several providers.
 */
function matchServices(res: Resource): { svc: Service; loads: boolean }[] {
  const url = res.url.replace(/^https?:\/\//i, "").replace(/^\/\//, "").split(/[?#]/)[0]!;
  const found = new Map<string, { svc: Service; loads: boolean }>();
  if (res.inline) {
    for (const s of SERVICES) if (s.domains.some((d) => res.inline!.includes(d))) found.set(s.id, { svc: s, loads: true });
  } else {
    // a src URL belongs to one service: the one with the most specific (longest) matching domain
    const svc = serviceForUrl(url);
    if (svc) found.set(svc.id, { svc, loads: true });
  }
  if (res.inline) {
    for (const s of SERVICES) if (!found.has(s.id) && s.fingerprints.some((f) => fingerprint(f).test(res.inline))) found.set(s.id, { svc: s, loads: false });
  }
  return [...found.values()];
}

export function classify(resources: Resource[], config: Partial<Config> = {}): Result {
  const siteHost = hostOf(config.siteUrl || "");
  const ignore = config.ignore || [];
  const byService = new Map<string, Detected>();
  const unknown = new Map<string, { host: string; items: Resource[] }>();
  const configOnly = new Map<Resource, Set<string>>();
  for (const r of resources) {
    const host = hostOf(r.url);
    const external = !!host && host !== siteHost && !host.endsWith("." + siteHost);
    const matches = matchServices(r);
    if (!matches.length && !external) continue;
    if (ignore.some((i) => r.url.includes(i) || host === i)) continue;
    for (const { svc, loads } of matches) {
      const o = config.services?.[svc.id] ?? {};
      if (o.enabled === false) continue;
      if (!loads) configOnly.set(r, (configOnly.get(r) ?? new Set()).add(svc.id));
      const e = byService.get(svc.id) ?? { service: o.provider ? { ...svc, provider: o.provider } : svc, category: o.category || svc.category, purpose: o.purpose || svc.purpose, items: [] };
      e.items.push(r);
      byService.set(svc.id, e);
    }
    if (!matches.length) {
      const known = config.hosts?.[host];
      if (known) {
        const key = "host:" + host;
        const e = byService.get(key) ?? {
          service: { id: key, name: known.name || host, provider: known.provider || host, cookies: known.cookies || [], purpose: known.purpose || "", policyUrl: known.policyUrl || "" },
          category: known.category, purpose: known.purpose || "", items: [] };
        e.items.push(r);
        byService.set(key, e);
      } else {
        const e = unknown.get(host) ?? { host, items: [] };
        e.items.push(r);
        unknown.set(host, e);
      }
    }
  }
  // Services the owner declared (seen only at runtime, e.g. embeds rendered by Vue/React).
  for (const [id, o] of Object.entries(config.services ?? {})) {
    const svc = SERVICES.find((s) => s.id === id);
    if (o.include && o.enabled !== false && svc && !byService.has(id))
      byService.set(id, { service: o.provider ? { ...svc, provider: o.provider } : svc, category: o.category || svc.category, purpose: o.purpose || svc.purpose, items: [] });
  }
  const services = [...byService.values()];
  const all = [...unknown.values()];
  const images = config.imageHosts === "fail" ? [] : all.filter((u) => u.items.every((i) => i.tag === "img"));
  const unclassified = all.filter((u) => !images.includes(u));
  const external = externalBlocker(resources, config.blocking ?? "detect");
  const unblocked = external ? [] : services.filter((s) => s.category !== "necessary").flatMap((s) => s.items.filter((i) => !i.blocked && !configOnly.get(i)?.has(s.service.id)).map((i) => ({ service: s.service, item: i })));
  const mismatched = external ? [] : services.filter((s) => s.category !== "necessary").flatMap((s) =>
    s.items.filter((i) => i.blocked && i.categories.length && !i.categories.includes(s.category) && !configOnly.get(i)?.has(s.service.id)).map((i) => ({ service: s.service, category: s.category, item: i })));
  return { services, unclassified, images, unblocked, mismatched, ...(external ? { externalBlocking: external } : {}) };
}

/** A consent manager that blocks third-party scripts in the browser (so the static HTML shows them unblocked). */
function externalBlocker(resources: Resource[], mode: "detect" | "manual" | "external"): string {
  if (mode === "manual") return "";
  if (mode === "external") return "an external consent manager";
  for (const r of resources) {
    if (r.url.includes("iubenda.com/autoblocking")) return "iubenda auto-blocking";
    if (r.tag === "script" && r.url.includes("consent.cookiebot.com") && (r.attrs["data-blockingmode"] || "").toLowerCase() === "auto") return "Cookiebot automatic blocking";
  }
  return "";
}
