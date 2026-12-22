import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SERVICES } from "./classify.js";
import type { Config, CookieDb, DbCookie, Result } from "./types.js";

/** Open Cookie Database (Apache-2.0): https://github.com/jkwakman/Open-Cookie-Database */
export const DB_FILE = "open-cookie-database.json";
const LICENSE = "Apache-2.0, https://github.com/jkwakman/Open-Cookie-Database";

/** Minimal RFC 4180 CSV parser (quotes, doubled quotes, newlines inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((c) => c !== "")) rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); if (row.some((c) => c !== "")) rows.push(row); }
  return rows;
}

/** Keep only the platforms our service list refers to (keeps the committed file small). */
export function buildDb(csv: string, source: string, fetched = new Date().toISOString().slice(0, 10)): CookieDb {
  const [head, ...rows] = parseCsv(csv.replace(/^﻿/, ""));
  if (!head) throw new Error("empty database file");
  const col = (n: string) => head.findIndex((h) => h.trim().toLowerCase() === n.toLowerCase());
  const [iP, iC, iN, iD, iDe, iR, iCo, iW] = ["Platform", "Category", "Cookie / Data Key name", "Domain", "Description", "Retention period", "Data Controller", "Wildcard match"].map(col);
  if ([iP, iN, iR].some((i) => i === undefined || i < 0)) throw new Error("unexpected database format: columns Platform, Cookie / Data Key name and Retention period are required");
  const wanted = new Map<string, string>();
  for (const s of SERVICES) for (const p of s.ocdb ?? []) wanted.set(p.toLowerCase(), p);
  const platforms: Record<string, DbCookie[]> = {};
  for (const r of rows) {
    const plat = wanted.get((r[iP!] ?? "").trim().toLowerCase());
    if (!plat) continue;
    const get = (i: number | undefined) => (i !== undefined && i >= 0 ? (r[i] ?? "").trim() : "");
    (platforms[plat] ||= []).push({ name: get(iN), wildcard: get(iW) === "1", domain: get(iD), description: get(iDe), retention: get(iR), category: get(iC), controller: get(iCo) });
  }
  return { source, license: LICENSE, fetched, platforms };
}

export function dbPath(cfg: Config, cwd: string): string {
  return join(cwd, cfg.outDir, DB_FILE);
}

export function loadDb(cfg: Config, cwd: string): CookieDb | null {
  const p = dbPath(cfg, cwd);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as CookieDb) : null;
}

export async function updateDb(cfg: Config, cwd: string, file?: string): Promise<{ platforms: number; cookies: number; path: string }> {
  let csv: string;
  if (file) csv = readFileSync(file, "utf8");
  else {
    const res = await fetch(cfg.cookieDatabaseUrl);
    if (!res.ok) throw new Error(`download failed: HTTP ${res.status} from ${cfg.cookieDatabaseUrl}`);
    csv = await res.text();
  }
  const db = buildDb(csv, file ? file : cfg.cookieDatabaseUrl);
  mkdirSync(join(cwd, cfg.outDir), { recursive: true });
  const path = dbPath(cfg, cwd);
  writeFileSync(path, JSON.stringify(db, null, 1) + "\n");
  return { platforms: Object.keys(db.platforms).length, cookies: Object.values(db.platforms).reduce((n, l) => n + l.length, 0), path };
}

/**
 * Add the database entries to the built-in cookie list of each detected service. The built-in cookies come first:
 * they are the service's own, while the database groups by company (the "Facebook" platform also holds facebook.com
 * login cookies), so `ocdbCookies` says which of them the service sets on other people's sites. The full list is
 * kept: autoClear needs every name.
 */
export function enrich(result: Result, db: CookieDb | null): Result {
  if (!db) return result;
  for (const d of result.services) {
    const names = d.service.ocdb ?? [];
    const own = d.service.cookies;
    const key = (n: string) => n.replace(/\.?\*$/, ""); // "_pk_id.*" and "_pk_id" (wildcard) are the same cookie
    const seen = new Set(own.map((c) => key(c.name)));
    const pick = d.service.ocdbCookies;
    const extra = names.flatMap((n) => db.platforms[n] ?? [])
      .map((c) => ({ name: c.wildcard && !c.name.includes("*") ? c.name + "*" : c.name, duration: c.retention }))
      .filter((c) => (seen.has(key(c.name)) || (pick && !pick.includes(c.name)) ? false : (seen.add(key(c.name)), true)));
    if (extra.length) d.service = { ...d.service, cookies: [...own, ...extra] };
  }
  return result;
}
