/** `consent-scan stats`: how many visitors accept or reject, from the files of the consent log. */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Out } from "../types.js";

/** The fields of a record that count here (docs/consent-log.md). */
export interface LogRecord { consentId: string; action: string; acceptType: string; accepted: string[]; rejected: string[]; receivedAt: string }

/** The records in a log file: one JSON object per line (PHP, Node), or a JSON list with the columns of the Worker's database. */
export function readLog(text: string): { records: LogRecord[]; skipped: number } {
  const records: LogRecord[] = [];
  let skipped = 0;
  const rows: unknown[] = [];
  const whole = text.trim().startsWith("[") ? parse(text) : undefined;
  if (Array.isArray(whole)) rows.push(...whole.flatMap((r) => (Array.isArray(r?.results) ? r.results : [r])));
  else for (const line of text.split("\n")) if (line.trim() && !line.startsWith("<?php")) rows.push(parse(line));
  for (const row of rows) { const r = toRecord(row); if (r) records.push(r); else skipped++; }
  return { records, skipped };
}

function parse(text: string): any { try { return JSON.parse(text); } catch { return undefined; } }

function toRecord(row: any): LogRecord | undefined {
  const field = (name: string) => row?.[name] ?? row?.[name.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())];
  const list = (v: unknown) => (Array.isArray(v) ? v : typeof v === "string" ? v.split(",") : []).map((n) => String(n).trim()).filter((n) => /^[a-z][\w-]{0,39}$/i.test(n)); // anyone can send a record
  const consentId = field("consentId"), acceptType = field("acceptType"), receivedAt = field("receivedAt");
  if (typeof consentId !== "string" || !/^(all|necessary|custom)$/.test(acceptType) || typeof receivedAt !== "string") return undefined;
  return { consentId, acceptType, receivedAt, action: String(field("action") ?? ""), accepted: list(field("accepted")), rejected: list(field("rejected")) };
}

const NAMES: Record<string, string> = { all: "accepted all", necessary: "rejected all", custom: "chose some" };
const share = (n: number, of: number) => `${n} (${Math.round((n / of) * 100)}%)`;

/** The first choice and the latest one of each visitor, counted. */
export function countChoices(records: LogRecord[]) {
  const visitors = new Map<string, LogRecord[]>();
  for (const r of [...records].sort((a, b) => (a.receivedAt < b.receivedAt ? -1 : a.receivedAt > b.receivedAt ? 1 : 0))) visitors.set(r.consentId, [...(visitors.get(r.consentId) ?? []), r]);
  const first = { all: 0, necessary: 0, custom: 0 } as Record<string, number>;
  const months = new Map<string, { visitors: number; all: number; necessary: number; custom: number }>();
  const categories = new Map<string, { asked: number; allowed: number }>();
  let changed = 0;
  for (const list of visitors.values()) {
    const start = list[0]!, now = list[list.length - 1]!;
    first[start.acceptType]!++;
    const month = months.get(start.receivedAt.slice(0, 7)) ?? { visitors: 0, all: 0, necessary: 0, custom: 0 };
    month.visitors++;
    month[start.acceptType as "all"]++;
    months.set(start.receivedAt.slice(0, 7), month);
    if (list.some((r) => r.action === "change")) changed++;
    for (const [names, yes] of [[now.accepted, 1], [now.rejected, 0]] as const) for (const c of names) {
      if (c === "necessary") continue;
      const e = categories.get(c) ?? { asked: 0, allowed: 0 };
      e.asked++;
      e.allowed += yes;
      categories.set(c, e);
    }
  }
  return { visitors: visitors.size, first, changed, months: [...months].sort(([a], [b]) => (a < b ? -1 : 1)), categories: [...categories].sort(([a], [b]) => (a < b ? -1 : 1)) };
}

export function stats(args: string[], out: Out): number {
  const paths = args.slice(1).filter((a) => !a.startsWith("--"));
  if (!paths.length) throw new Error('stats needs the files of the consent log or their folder: consent-scan stats consent-log/ (see docs/consent-log.md).');
  const files = paths.flatMap((p) => {
    if (!existsSync(p)) throw new Error(`No such file or folder: ${p}`);
    return statSync(p).isDirectory() ? readdirSync(p).filter((f) => /^consent-.*\.(?:php|jsonl)$/.test(f)).sort().map((f) => join(p, f)) : [p];
  });
  const logs = files.map((f) => readLog(readFileSync(f, "utf8")));
  const records = logs.flatMap((l) => l.records), skipped = logs.reduce((n, l) => n + l.skipped, 0);
  const s = countChoices(records);
  if (args.includes("--json")) { out.log(JSON.stringify({ ...s, months: Object.fromEntries(s.months), categories: Object.fromEntries(s.categories), skipped }, null, 2)); return 0; }
  if (skipped) out.log(`${skipped} line(s) are not records of the consent log and were left out.`);
  if (!s.visitors) { out.error(`No records in ${files.length} file(s).`); return 1; }
  out.log(`${s.visitors} visitor(s) chose something. First choice: ${Object.entries(s.first).map(([k, n]) => `${NAMES[k]} ${share(n, s.visitors)}`).join(", ")}.`);
  if (s.changed) out.log(`Changed it later: ${share(s.changed, s.visitors)}.`);
  if (s.categories.length) out.log(`Allowed now: ${s.categories.map(([c, e]) => `${c} ${share(e.allowed, e.asked)}`).join(", ")}.`);
  if (s.months.length > 1) for (const [m, e] of s.months) out.log(`  ${m}: ${e.visitors} visitor(s), accepted all ${share(e.all, e.visitors)}, rejected all ${share(e.necessary, e.visitors)}, chose some ${share(e.custom, e.visitors)}`);
  out.log("Visitors who ignore the banner send no record, so they are not counted.");
  return 0;
}
