/** The changes `migrate --fix` makes to opening tags. */
import { LAZY_LIBRARY } from "../scan.js";
import { TagEdit } from "../tags.js";
import type { Finding } from "./types.js";

/** Attributes other consent managers use to hold a URL back. */
export const HELD = ["suppressedsrc", "data-suppressedsrc", "data-cookieblock-src", "data-iub-src"];

/** An address that a Vue template fills in. */
export const BOUND_SRC = [":src", "v-bind:src"];

/** iubenda/Cookiebot keep the real URL in their own attribute (and a placeholder in src): move it to data-src. */
function moveHeldUrl(t: TagEdit): boolean {
  const held = HELD.find((k) => t.get(k)?.value);
  if (!held) return false;
  t.remove("src");
  t.rename(held, "data-src");
  return true;
}

/** Change the opening tag of a script so it waits for `cat`. */
export function blockScript(open: string, cat: string, astro: boolean): string {
  const t = new TagEdit(open);
  moveHeldUrl(t);
  const marked = t.has("data-category");
  if (marked) t.set("data-category", cat);
  const type = (t.get("type")?.value ?? "").trim();
  if (type.toLowerCase() === "text/plain") {
    if (!marked) t.add(`data-category="${cat}"`);
    return t.text;
  }
  // The original type moves to data-type (vanilla-cookieconsent restores it), "text/javascript" is the default.
  const keep = type.toLowerCase() === "module" || /[{<]/.test(type);
  if (keep) t.rename("type", "data-type"); else t.remove("type");
  t.add(`${astro && !t.has("is:inline") ? "is:inline " : ""}type="text/plain"${marked ? "" : ` data-category="${cat}"`}`);
  return t.text;
}

/** Change the opening tag of an iframe so it loads only after consent (src, or another manager's attribute, becomes data-src). */
export function blockIframe(open: string): string {
  const t = new TagEdit(open);
  if (!moveHeldUrl(t)) for (const src of ["src", ...BOUND_SRC]) t.rename(src, src.replace("src", "data-src"));
  // A lazy-loading library would load the data-src without asking.
  const names = (t.get("class")?.value ?? "").split(/\s+/).filter(Boolean);
  const kept = names.filter((n) => !LAZY_LIBRARY.test(n));
  if (kept.length < names.length && kept.length) t.set("class", kept.join(" ")); else if (kept.length < names.length) t.remove("class");
  return t.text;
}

/** The category an iframe waits for. "embedded-media" is what init.js assumes. */
export function withCategory(open: string, cat: string): string {
  const t = new TagEdit(open);
  if (t.has("data-category")) t.set("data-category", cat); else if (cat !== "embedded-media") t.add(`data-category="${cat}"`);
  return t.text;
}

/** Apply the fixable findings to the text (from the end, so earlier offsets stay valid). */
export function applyFixes(text: string, findings: Finding[]): string {
  const byStart = new Map<number, Finding>();
  for (const f of findings) if (f.fixable && f.after !== undefined && f.start !== undefined && !byStart.has(f.start)) byStart.set(f.start, f);
  for (const f of [...byStart.values()].sort((a, b) => b.start! - a.start!)) {
    if (text.slice(f.start!, f.end!) !== f.before) continue;
    text = text.slice(0, f.start!) + f.after + text.slice(f.end!);
  }
  return text;
}
