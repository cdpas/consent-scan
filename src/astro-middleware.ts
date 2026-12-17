/**
 * Astro middleware added by consent-scan/astro: puts the Consent Mode defaults and the consentScan
 * queue (consent/head.html) right after <head>, before any other script of the page. Runs for
 * prerendered pages at build time, in dev and for server-rendered pages.
 */
// @ts-ignore: provided by the Vite plugin in consent-scan/astro
import head from "virtual:consent-scan/head";

export async function onRequest(_context: unknown, next: () => Promise<Response>): Promise<Response> {
  const res = await next();
  if (!head || !(res.headers.get("content-type") || "").includes("text/html")) return res;
  const html = await res.text();
  const out = html.replace(/<head(\s[^>]*)?>/i, (m) => m + head);
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(out, { status: res.status, statusText: res.statusText, headers });
}
