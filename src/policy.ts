/** The cookie policy (Markdown and HTML), and the service rows it shares with the banner. */
import { CATEGORIES } from "./classify.js";
import type { Category, Config, Result, Strings } from "./types.js";

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fill = (s: string, v: Record<string, string>) => s.replace(/\{(\w+)\}/g, (_, k: string) => v[k] ?? "");

/** "2 years" -> "2 anni" when the language file has units; anything else stays as it is. */
export function duration(d: string, t: Strings): string {
  const u = t.units;
  const v = d.trim();
  if (/^session$/i.test(v)) return u?.session ?? "session";
  // Database values vary: "2 year", "90 Days", "10 years from set/ update". Keep the number and unit, in the right form.
  const m = /^(\d+)\s*(second|minute|hour|day|week|month|year)s?\b/i.exec(v);
  if (!m) return d;
  const unit = m[2]!.toLowerCase() as "year";
  const forms = u?.[unit] ?? [unit, unit + "s"];
  return `${m[1]} ${m[1] === "1" ? forms[0] : forms[1]}`;
}

/** One service as visitors read it, in the policy and in the preferences window. */
export interface ServiceRow { name: string; provider: string; purpose: string; cookies: string; url: string }

/** The services of one category. The banner's own cookie comes first under "necessary": it is always there. */
export function serviceRows(cat: Category, result: Result, t: Strings, cfg: Partial<Pick<Config, "maxCookiesPerService" | "controller">> = {}): ServiceRow[] {
  const p = t.policy;
  const max = cfg.maxCookiesPerService || 15;
  const rows = result.services.filter((s) => s.category === cat).map(({ service, purpose }) => {
    const list = service.cookies.slice(0, max).map((c) => `${c.name} (${duration(c.duration, t)})`);
    if (service.cookies.length > max) list.push(fill(p.more, { n: String(service.cookies.length - max) }));
    return {
      name: service.name, provider: service.provider, cookies: list.join(", ") || p.none, url: service.policyUrl,
      // The owner's own text wins, then the translation, then English.
      purpose: purpose && purpose !== service.purpose ? purpose : t.services?.[service.id] || purpose || service.purpose,
    };
  });
  // Name and duration follow vanilla-cookieconsent's defaults.
  if (cat === "necessary") rows.unshift({ name: p.consentName, provider: cfg.controller?.name || "", purpose: p.consentPurpose, cookies: `cc_cookie (${duration("6 months", t)})`, url: "" });
  return rows;
}

export function policy(result: Result, t: Strings, cfg: Config, today = new Date().toISOString().slice(0, 10)) {
  const p = t.policy;
  const rows = CATEGORIES.flatMap((c) => serviceRows(c, result, t, cfg).map((r) => ({ cat: t.categories[c].title, ...r })));
  const ctl = fill(p.controller, cfg.controller || {}).replace(/,\s*([.,])/g, "$1").replace(/\s+\./g, ".");
  const note = fill(p.generated, { date: today });
  const md = [`## ${p.heading}`, "", p.intro, "", ctl, ""];
  if (!result.services.length) md.push(p.noServices, "");
  md.push(`| ${p.category} | ${p.service} | ${p.provider} | ${p.purpose} | ${p.cookies} |`, "|---|---|---|---|---|");
  const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");
  for (const r of rows) md.push(`| ${cell(r.cat)} | ${r.url ? `[${cell(r.name)}](${r.url})` : cell(r.name)} | ${cell(r.provider)} | ${cell(r.purpose)} | ${cell(r.cookies)} |`);
  md.push("");
  md.push(`_${note}_`, "");
  const html = [`<section class="consent-policy">`, `<h2>${esc(p.heading)}</h2>`, `<p>${esc(p.intro)}</p>`, `<p>${esc(ctl)}</p>`];
  if (!result.services.length) html.push(`<p>${esc(p.noServices)}</p>`);
  html.push("<table>", `<thead><tr><th>${esc(p.category)}</th><th>${esc(p.service)}</th><th>${esc(p.provider)}</th><th>${esc(p.purpose)}</th><th>${esc(p.cookies)}</th></tr></thead>`, "<tbody>");
  for (const r of rows) html.push(`<tr><td>${esc(r.cat)}</td><td>${r.url ? `<a href="${esc(r.url)}" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}</td><td>${esc(r.provider)}</td><td>${esc(r.purpose)}</td><td>${esc(r.cookies)}</td></tr>`);
  html.push("</tbody>", "</table>");
  html.push(`<p><small>${esc(note)}</small></p>`, "</section>", "");
  return { md: md.join("\n"), html: html.join("\n") };
}
