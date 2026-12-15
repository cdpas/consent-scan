import { readFileSync } from "node:fs";
import { hostOf } from "./scan.js";

export const SERVICES = JSON.parse(readFileSync(new URL("./data/services.json", import.meta.url), "utf8"));
export const CATEGORIES = ["necessary", "preferences", "analytics", "marketing", "embedded-media"];

function fingerprint(f) {
  return new RegExp(f.replace(/\($/, "\\("));
}

function matchService(res, services) {
  const url = res.url.replace(/^https?:\/\//i, "").replace(/^\/\//, "");
  for (const s of services) {
    if (s.domains.some((d) => url.includes(d) || (res.inline && res.inline.includes(d)))) return s;
  }
  if (res.inline) {
    for (const s of services) if (s.fingerprints.some((f) => fingerprint(f).test(res.inline))) return s;
  }
  return null;
}

/**
 * Returns { services: [{service, category, items[]}], unclassified: [{host, items[]}], unblocked: [...] }
 * config: { siteUrl, ignore: [], hosts: {host: {name, category}}, services: {id: {category, enabled, purpose}} }
 */
export function classify(resources, config = {}) {
  const siteHost = hostOf(config.siteUrl || "");
  const ignore = config.ignore || [];
  const byService = new Map();
  const unknown = new Map();
  for (const r of resources) {
    const host = hostOf(r.url);
    const external = !!host && host !== siteHost && !host.endsWith("." + siteHost);
    const svc = matchService(r, SERVICES);
    if (!svc && !external) continue;
    if (ignore.some((i) => r.url.includes(i) || host === i)) continue;
    if (svc) {
      const o = (config.services || {})[svc.id] || {};
      if (o.enabled === false) continue;
      const e = byService.get(svc.id) || { service: svc, category: o.category || svc.category, purpose: o.purpose || svc.purpose, items: [] };
      e.items.push(r);
      byService.set(svc.id, e);
    } else {
      const known = (config.hosts || {})[host];
      if (known) {
        const key = "host:" + host;
        const e = byService.get(key) || {
          service: { id: key, name: known.name || host, provider: known.provider || host, cookies: known.cookies || [], purpose: known.purpose || "", policyUrl: known.policyUrl || "" },
          category: known.category, purpose: known.purpose || "", items: [] };
        e.items.push(r);
        byService.set(key, e);
      } else {
        const e = unknown.get(host) || { host, items: [] };
        e.items.push(r);
        unknown.set(host, e);
      }
    }
  }
  const services = [...byService.values()];
  const unblocked = services.filter((s) => s.category !== "necessary").flatMap((s) => s.items.filter((i) => !i.blocked).map((i) => ({ service: s.service, item: i })));
  return { services, unclassified: [...unknown.values()], unblocked };
}
