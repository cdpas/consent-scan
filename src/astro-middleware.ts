/**
 * Astro middleware added by consent-scan/astro: puts the Consent Mode defaults and the consentScan
 * queue (consent/head.html) right after <head>, before any other script of the page. Runs for
 * prerendered pages at build time, in dev and for server-rendered pages.
 */
// @ts-ignore: provided by the Vite plugin in consent-scan/astro
import head from "virtual:consent-scan/head";

export async function onRequest(_context: unknown, next: () => Promise<Response>): Promise<Response> {
  const res = await next();
  if (!head || !res.body || !(res.headers.get("content-type") || "").includes("text/html")) return res;
  const html = await res.text();
  // Pages may leave out <head> (and <html>): the snippet still has to come first.
  const at = [/<head(\s[^>]*)?>/i, /<html(\s[^>]*)?>/i, /<!doctype[^>]*>/i].map((re) => re.exec(html)).find(Boolean);
  const i = at ? at.index + at[0].length : 0;
  const out = html.slice(0, i) + head + html.slice(i);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(out, { status: res.status, statusText: res.statusText, headers });
}
