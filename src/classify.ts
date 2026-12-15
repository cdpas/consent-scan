import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PKG_ROOT } from "./paths.js";
import { hostOf } from "./scan.js";
import type { Category, Config, Detected, Resource, Result, Service } from "./types.js";

export const SERVICES: Service[] = JSON.parse(readFileSync(join(PKG_ROOT, "data", "services.json"), "utf8"));
export const CATEGORIES: Category[] = ["necessary", "preferences", "analytics", "marketing", "embedded-media"];

function fingerprint(f: string): RegExp {
  return new RegExp(f.replace(/\($/, "\\("));
}

function matchService(res: Resource): Service | null {
  const url = res.url.replace(/^https?:\/\//i, "").replace(/^\/\//, "");
  for (const s of SERVICES) {
    if (s.domains.some((d) => url.includes(d) || (res.inline && res.inline.includes(d)))) return s;
  }
  if (res.inline) {
    for (const s of SERVICES) if (s.fingerprints.some((f) => fingerprint(f).test(res.inline))) return s;
  }
  return null;
}

export function classify(resources: Resource[], config: Partial<Config> = {}): Result {
  const siteHost = hostOf(config.siteUrl || "");
  const ignore = config.ignore || [];
  const byService = new Map<string, Detected>();
  const unknown = new Map<string, { host: string; items: Resource[] }>();
  for (const r of resources) {
    const host = hostOf(r.url);
    const external = !!host && host !== siteHost && !host.endsWith("." + siteHost);
    const svc = matchService(r);
    if (!svc && !external) continue;
    if (ignore.some((i) => r.url.includes(i) || host === i)) continue;
    if (svc) {
      const o = config.services?.[svc.id] ?? {};
      if (o.enabled === false) continue;
      const e = byService.get(svc.id) ?? { service: svc, category: o.category || svc.category, purpose: o.purpose || svc.purpose, items: [] };
      e.items.push(r);
      byService.set(svc.id, e);
    } else {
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
  const services = [...byService.values()];
  const external = externalBlocker(resources, config.blocking ?? "detect");
  const unblocked = external ? [] : services.filter((s) => s.category !== "necessary").flatMap((s) => s.items.filter((i) => !i.blocked).map((i) => ({ service: s.service, item: i })));
  return { services, unclassified: [...unknown.values()], unblocked, ...(external ? { externalBlocking: external } : {}) };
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
