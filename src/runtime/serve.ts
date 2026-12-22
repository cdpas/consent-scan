import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };

/** Tiny static server for the build folder, so no deployed site is needed. */
export function serve(dir: string): Promise<{ url: string; close: () => void }> {
  const text = (name: string) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8") : undefined);
  const hasErrorPage = text("404.html") !== undefined && text("404.html") !== text("index.html"); // then it is not a single-page app (some have a copy of the shell as 404.html)
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      let p: string;
      try { p = normalize(decodeURIComponent((req.url || "/").split("?")[0]!)).replace(/^(\.\.[/\\])+/, ""); }
      catch { res.writeHead(400); res.end("bad address"); return; } // a stray "%" in a link
      let f = join(dir, p);
      if (existsSync(f) && statSync(f).isDirectory()) f = join(f, "index.html");
      if (!existsSync(f)) { const h = f + ".html"; if (existsSync(h)) f = h; }
      if (!existsSync(f) && !extname(p)) {
        // Single-page apps: unknown routes get the app shell, like a static host with a fallback.
        for (const shell of hasErrorPage ? ["200.html"] : ["200.html", "index.html"]) if (existsSync(join(dir, shell))) { f = join(dir, shell); break; }
      }
      if (!existsSync(f)) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, { "content-type": MIME[extname(f).toLowerCase()] || "application/octet-stream" });
      res.end(readFileSync(f));
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
    });
  });
}
