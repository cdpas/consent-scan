import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";
import { slashes } from "../text.js";

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };

/**
 * The folder the site is built for ("/repo" on GitHub Pages), or "" for the root of a domain: the page asks for
 * /repo/assets/app.js, and the build has assets/app.js.
 */
export function basePathOf(dir: string): string {
  const page = join(dir, "index.html");
  const html = existsSync(page) ? readFileSync(page, "utf8") : "";
  for (const m of html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']?(\/[^/"'\s>][^"'\s>?#]*)/gi)) {
    const parts = m[1]!.split("/").slice(1);
    if (!extname(m[1]!) || existsSync(join(dir, m[1]!))) continue;
    for (let n = 1; n < parts.length; n++) if (existsSync(join(dir, ...parts.slice(n)))) return "/" + parts.slice(0, n).join("/");
  }
  return "";
}

export interface Answer { status: number; type: string; body: Buffer | string }

/** What a static host answers for an address of the build. */
export function staticHost(dir: string, basePath = ""): (address: string) => Answer {
  const text = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : undefined);
  const hasErrorPage = text("404.html") !== undefined && text("404.html") !== text("index.html"); // then it is not a single-page app (some have a copy of the shell as 404.html)
  return (address) => {
    let p: string;
    try { p = normalize(decodeURIComponent(address.split(/[?#]/)[0]!)).replace(/^(\.\.[/\\])+/, ""); }
    catch { return { status: 400, type: "text/plain", body: "bad address" }; } // a stray "%" in a link
    const inside = basePath && slashes(p).startsWith(`${basePath}/`) ? p.slice(basePath.length) : p;
    let f = join(dir, inside);
    if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
    if (!existsSync(f)) { const h = f + ".html"; if (existsSync(h)) f = h; }
    if (!existsSync(f) && !extname(p)) {
      // Single-page apps: unknown routes get the app shell, like a static host with a fallback.
      for (const shell of hasErrorPage ? ["200.html"] : ["200.html", "index.html"]) if (existsSync(join(dir, shell))) { f = join(dir, shell); break; }
    }
    if (!existsSync(f)) return { status: 404, type: "text/plain", body: "not found" };
    return { status: 200, type: MIME[extname(f).toLowerCase()] || "application/octet-stream", body: readFileSync(f) };
  };
}

/** Tiny static server for the build folder, so no deployed site is needed. */
export function serve(dir: string, basePath = ""): Promise<{ url: string; close: () => void }> {
  const answer = staticHost(dir, basePath);
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const { status, type, body } = answer(req.url || "/");
      res.writeHead(status, { "content-type": type });
      res.end(body);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}
