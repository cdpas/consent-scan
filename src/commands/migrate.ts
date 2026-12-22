/** consent-scan migrate: prints what src/migrate.ts finds. */
import { CONFIG_FILE, findBuildDir, loadConfig } from "../config.js";
import { migrate } from "../migrate.js";
import { groupBy } from "../text.js";
import type { Note } from "../migrate.js";
import type { Out } from "../types.js";
import { listOption } from "./args.js";

const where = (l: Note[]) => `${l[0]!.file}:${l[0]!.line}${l.length > 1 ? ` and ${l.length - 1} more place(s)` : ""}`;

/** What the owner has to check: nothing here is a place to change by itself. */
function printNotes(notes: Note[], out: Out): void {
  const byName = (kind: Note["kind"]) => [...groupBy(notes.filter((n) => n.kind === kind), (n) => n.name)];
  const forms = byName("form"), containers = byName("tag-manager"), storage = byName("storage");
  if (forms.length) {
    out.log("\nForms: these services receive what visitors type. Name them in your privacy policy (who they are, what for, how long); the cookie policy does not list them:");
    for (const [name, l] of forms) out.log(`  ${name}  ${where(l)}`);
  }
  if (containers.length) {
    out.log(`\nGoogle Tag Manager: what is inside a container is not in your code, so nothing here can see it. Open it at tagmanager.google.com, look at Tags, add each service under "services" in ${CONFIG_FILE} with "include": true, and give "gtm" the category of its strictest tag:`);
    for (const [name, l] of containers) out.log(`  ${name}  ${where(l)}`);
  }
  if (storage.length) {
    out.log("\nBrowser storage: this code saves or reads data on the visitor's device without waiting for consent. Fine for what the visitor asked for (cart, language, theme). For statistics or marketing, put it inside consentScan.whenAllowed(\"...\", () => { ... }):");
    for (const [name, l] of storage) out.log(`  ${name || "(name set in code)"}  ${where(l)}`);
  }
}

export function migrateCommand(args: string[], cwd: string, out: Out): number {
  const cfg = loadConfig(cwd);
  const paths = listOption(args, "--src");
  const fix = args.includes("--fix");
  const { findings, notes, fixedFiles, skipped } = migrate(cwd, cfg, { paths, buildDir: findBuildDir(cfg, cwd) || undefined, fix });
  if (args.includes("--json")) {
    out.log(JSON.stringify({ fixedFiles, skipped, findings: findings.map(({ start, end, starts, package: _, defines, ...f }) => f), notes }, null, 2));
    return 0;
  }
  if (fixedFiles.length) out.log(`Changed ${fixedFiles.length} file(s): ${fixedFiles.join(", ")}\n`);
  let file = "";
  const unknown = findings.filter((f) => f.kind === "unknown-host");
  for (const f of findings.filter((x) => x.kind !== "unknown-host")) {
    if (f.file !== file) { file = f.file; out.log(file); }
    out.log(`  ${f.line}:${f.col}  ${f.message}${f.fixable ? "  [--fix]" : ""}`);
    if (f.after) out.log(`      now:    ${f.before!.replace(/\s+/g, " ")}\n      change: ${f.after.replace(/\s+/g, " ")}`);
  }
  if (unknown.length) {
    out.log(`\nHosts consent-scan does not know (CDNs and your own services are usually fine: add them to "ignore" in ${CONFIG_FILE}; anything that tracks or sets cookies goes under "hosts" with a category, then block it like the others):`);
    for (const [h, l] of groupBy(unknown, (f) => f.service)) out.log(`  ${h}  ${l.length} place(s), e.g. ${l[0]!.file}:${l[0]!.line}`);
  }
  if (skipped.length) out.log(`\nNot checked or not changed:\n${skipped.map((x) => `  ${x.file}: ${x.reason}`).join("\n")}`);
  const auto = findings.filter((f) => f.fixable).length;
  if (!findings.length) out.log(fixedFiles.length ? "Nothing left to change by hand in the tracker code. If the banner is not on the pages yet, add it (docs/frameworks.md)." : "Nothing found: no script, embed or tracker code in the source files loads a service before consent.");
  else out.log(`\n${findings.length} place(s) to change${auto ? `, ${auto} of them with "npx consent-scan migrate --fix"` : ""}${fixedFiles.length && !auto ? " (by hand)" : ""}.`);
  printNotes(notes, out);
  if (findings.length || fixedFiles.length) out.log(`${notes.length ? "\n" : ""}Then build, run "npm run consent:build" and "consent-scan check". Guide: https://github.com/cdpas/consent-scan/blob/main/docs/migration.md`);
  return 0;
}
