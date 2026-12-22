/** The counts of `consent-scan stats`, and what init.js tells Microsoft's tags. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli.js";
import { countChoices, readLog } from "../src/commands/stats.js";

const record = (consentId: string, receivedAt: string, acceptType: string, accepted: string[], rejected: string[], action = "first") => ({ consentId, action, acceptType, accepted, rejected, receivedAt });
const A = record("a", "2026-11-30T10:00:00Z", "all", ["necessary", "analytics", "marketing"], []);
const A2 = record("a", "2026-12-02T10:00:00Z", "custom", ["necessary", "analytics"], ["marketing"], "change");
const B = record("b", "2026-12-01T10:00:00Z", "necessary", ["necessary"], ["analytics", "marketing"]);

test("stats: first choice, latest choice and months, in any order of the records", () => {
  const s = countChoices([A2, B, A]);
  assert.equal(s.visitors, 2);
  assert.deepEqual(s.first, { all: 1, necessary: 1, custom: 0 });
  assert.equal(s.changed, 1);
  assert.deepEqual(s.categories, [["analytics", { asked: 2, allowed: 1 }], ["marketing", { asked: 2, allowed: 0 }]]);
  assert.deepEqual(s.months.map(([m, e]) => [m, e.visitors]), [["2026-11", 1], ["2026-12", 1]]);
});

test("stats: reads PHP and Node logs and the Worker's export, and leaves out what is no record", () => {
  const php = `<?php http_response_code(404); __halt_compiler();\n${JSON.stringify(A)}\n{"half": \n\u001b[31mx\n${JSON.stringify(B)}\n`;
  assert.deepEqual([readLog(php).records.length, readLog(php).skipped], [2, 2]);
  const row = { consent_id: "a", action: "first", accept_type: "all", accepted: "necessary,analytics", rejected: "", received_at: "2026-12-01T10:00:00Z" };
  assert.deepEqual(readLog(JSON.stringify([{ results: [row], success: true }])).records, [record("a", row.received_at, "all", ["necessary", "analytics"], [])]);
  assert.deepEqual(readLog(JSON.stringify(record("c", "2026", "all", ["ok", "\u001b[2J", "__proto__"], []))).records[0]!.accepted, ["ok"]);
});

test("stats: a folder, the printed text and an empty log", async () => {
  const dir = mkdtempSync(join(tmpdir(), "cs-stats-"));
  const lines: string[] = [];
  const out = { log: (s: string) => lines.push(s), error: (s: string) => lines.push(s) };
  try {
    writeFileSync(join(dir, "limits.php"), "<?php\n{}");
    assert.equal(await main(["stats", dir], dir, out), 1);
    writeFileSync(join(dir, "consent-2026-11.php"), `<?php\n${JSON.stringify(A)}\n`);
    writeFileSync(join(dir, "consent-2026-12.php"), `<?php\n${JSON.stringify(B)}\n${JSON.stringify(A2)}\n`);
    assert.equal(await main(["stats", dir], dir, out), 0);
    assert.match(lines.join("\n"), /2 visitor\(s\) chose something\. First choice: accepted all 1 \(50%\), rejected all 1 \(50%\), chose some 0 \(0%\)/);
    assert.match(lines.join("\n"), /2026-11: 1 visitor/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  await assert.rejects(main(["stats"], dir, out), /needs the files/);
});
