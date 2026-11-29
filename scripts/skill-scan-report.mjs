// Says a skill scan's result in a few plain lines: how many shipped files were scanned, the worst score, and any
// file that scored above "safe", with what was found in it.
//
//   node scripts/skill-scan-report.mjs <report.json>
//
// The scanner's report is read as it is. Where its shape is not the one expected, this says so rather than guess.
import fs from "node:fs";

const report = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
/** Every single-skill result in the report, wherever the scanner put them. */
const results = [];
const walk = (node) => {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) return node.forEach(walk);
  if (node.risk_assessment && typeof node.risk_assessment === "object" && !Array.isArray(node.skills) && !Array.isArray(node.results)) results.push(node);
  for (const value of Object.values(node)) walk(value);
};
walk(report);

const nameOf = (r) => r.skill?.name ?? r.skill_name ?? r.name ?? r.source ?? r.input_path ?? "a shipped file";
const scoreOf = (r) => Number(r.risk_assessment?.score ?? 0);
const top = report.risk_assessment;
console.log("## Skill scan");
console.log("");
if (!results.length) {
  console.log(top ? `Overall: score ${top.score}, ${top.recommendation}.` : "The report holds no result this script recognises. The full report is attached to this run.");
  process.exit(0);
}
const worst = Math.max(...results.map(scoreOf));
const flagged = results.filter((r) => r.risk_assessment?.recommendation && r.risk_assessment.recommendation !== "SAFE").sort((a, b) => scoreOf(b) - scoreOf(a));
console.log(`${results.length} shipped files scanned. The highest risk score is ${worst} out of 100 (above 50 fails this check).`);
console.log("");
if (!flagged.length) console.log("Every file is rated safe.");
for (const r of flagged.slice(0, 25)) {
  console.log(`- **${nameOf(r)}**: score ${scoreOf(r)}, ${String(r.risk_assessment.recommendation).replace(/_/g, " ").toLowerCase()}`);
  for (const issue of (r.issues ?? r.findings ?? []).slice(0, 5)) console.log(`  - ${issue.severity ?? ""} ${issue.id ?? issue.rule_id ?? ""}${issue.category ? ` (${issue.category})` : ""}${issue.location?.start_line ? `, line ${issue.location.start_line}` : ""}${issue.explanation ?? issue.message ? `: ${String(issue.explanation ?? issue.message).replace(/\s+/g, " ").slice(0, 200)}` : ""}`);
}
if (flagged.length > 25) console.log(`- and ${flagged.length - 25} more, in the full report attached to this run.`);
