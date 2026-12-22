/** consent-scan migrate: prints what src/migrate.ts finds. */
import { CONFIG_FILE, findBuildDir, loadConfig } from "../config.js";
import { migrate } from "../migrate.js";
import { groupBy } from "../text.js";
import type { Out } from "../types.js";
import { listOption } from "./args.js";

export function migrateCommand(args: string[], cwd: string, out: Out): number {
  const cfg = loadConfig(cwd);
  const paths = listOption(args, "--src");
  const fix = args.includes("--fix");
  const { findings, fixedFiles, skipped } = migrate(cwd, cfg, { paths, buildDir: findBuildDir(cfg, cwd) || undefined, fix });
  if (args.includes("--json")) {
    out.log(JSON.stringify({ fixedFiles, skipped, findings: findings.map(({ start, end, starts, package: _, defines, ...f }) => f) }, null, 2));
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
  if (!findings.length) out.log(fixedFiles.length ? "Nothing left to change by hand." : "Nothing found: no script, embed or tracker code in the source files loads a service before consent.");
  else out.log(`\n${findings.length} place(s) to change${auto ? `, ${auto} of them with "npx consent-scan migrate --fix"` : ""}${fixedFiles.length && !auto ? " (by hand)" : ""}.`);
  if (findings.length || fixedFiles.length) out.log(`Then build, run "npm run consent:build" and "consent-scan check". Guide: https://github.com/cdpas/consent-scan/blob/main/docs/migration.md`);
  return 0;
}
