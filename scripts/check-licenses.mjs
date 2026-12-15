// Fails when an installed package has a licence outside the allowlist.
// consent-scan has no runtime dependencies; this guards the dev tooling and keeps it that way.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = new Set(["MIT", "Apache-2.0", "ISC", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "BlueOak-1.0.0", "CC0-1.0"]);
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
if (Object.keys(pkg.dependencies ?? {}).length) {
  console.error("consent-scan must stay free of runtime dependencies:", Object.keys(pkg.dependencies));
  process.exit(1);
}

const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const bad = [];
for (const [path, info] of Object.entries(lock.packages ?? {})) {
  if (!path) continue;
  let license = info.license;
  if (!license && existsSync(join(path, "package.json"))) license = JSON.parse(readFileSync(join(path, "package.json"), "utf8")).license;
  const ids = String(license ?? "UNKNOWN").replace(/[()]/g, "").split(/\s+OR\s+/);
  if (!ids.some((id) => ALLOWED.has(id.trim()))) bad.push(`${path.replace(/^.*node_modules\//, "")}: ${license ?? "unknown"}`);
}
if (bad.length) {
  console.error("Licences outside the allowlist:\n  " + bad.join("\n  "));
  process.exit(1);
}
console.log(`licences ok (${Object.keys(lock.packages).length - 1} packages, no runtime dependencies)`);
