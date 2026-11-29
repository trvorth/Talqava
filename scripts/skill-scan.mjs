// Lays out what Talqava ships for agents to follow (the standard agents, the ones offered under "Add someone",
// and the ready-made tasks) as a folder of skills, one folder each, so a skill scanner can read them.
//
// Each shipped file is YAML: instructions an agent follows, and what it may do. A scanner for agent skills expects
// a folder with a SKILL.md in it, so each file becomes one: its name and first line as the heading, then the file
// exactly as shipped. Nothing is changed or left out, so what is scanned is what users get.
//
//   node scripts/skill-scan.mjs <folder to write>
//
// It prints how many it wrote. It runs nothing and sends nothing anywhere.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.resolve(process.argv[2] ?? "skill-scan");
/** The folders whose files an agent follows as shipped. */
const SOURCES = ["crew", "marketplace", "quests"];

const oneLine = (text) => text.replace(/\s+/g, " ").trim();
let written = 0;
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const source of SOURCES) {
  const dir = path.join(root, source);
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    const name = `${source}-${file.replace(/\.ya?ml$/, "")}`;
    const title = oneLine(/^name:\s*(.+)$/m.exec(text)?.[1] ?? name).replace(/^["']|["']$/g, "");
    const folder = path.join(out, name);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "SKILL.md"), `---\nname: ${name}\ndescription: ${JSON.stringify(`${title}, as shipped in ${source}/${file}`)}\n---\n\n# ${title}\n\nShipped as \`${source}/${file}\`. The file follows exactly as it ships.\n\n${text}\n`);
    written++;
  }
}
console.log(`${written} shipped files laid out under ${path.relative(process.cwd(), out) || "."}`);
if (!written) process.exit(1);
