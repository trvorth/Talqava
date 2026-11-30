#!/usr/bin/env node
// talqava-app: check, pack and sign Talqava apps, and sign the catalog that lists them.
//
//   talqava-app check [folder]                       Is talqava-app.json right?
//   talqava-app keygen <name> <key.json>             A new signing key (make the real one offline)
//   talqava-app pack <folder> --key <key.json> [--out <folder>]
//                                                     <id>-<version>.tqapp, signed
//   talqava-app catalog <folder> --key <key.json> [--out catalog.json]
//                                                     Signs a catalog of every .tqapp in the folder
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkManifest, manifestProblems } from "./manifest.ts";
import { catalogEntry, newSigningKey, packApp, sign, type SigningKey, type TrustedKeys } from "./signing.ts";

const CLIENT = path.join(import.meta.dirname, "..", "client", "talqava-app.js");
const SKIP = new Set(["talqava-app.json", "node_modules", "README.md", "package.json", "package-lock.json"]);

/** Every file of an app's folder, by its name inside the package. */
function filesOf(dir: string, under = ""): Record<string, Buffer> {
  const out: Record<string, Buffer> = {};
  for (const e of fs.readdirSync(path.join(dir, under), { withFileTypes: true })) {
    if (e.name.startsWith(".") || (!under && SKIP.has(e.name))) continue;
    const name = under ? `${under}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, filesOf(dir, name));
    else if (e.isFile()) out[name] = fs.readFileSync(path.join(dir, name));
  }
  return out;
}

export function readKey(file: string): SigningKey {
  const k = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!k.keyId || !k.privateKey || !k.publicKey) throw new Error(`${file} is not a Talqava signing key.`);
  return k;
}

/** Packs and signs the app in a folder; gives back the signed bytes and the file name. */
export function packFolder(dir: string, key: SigningKey): { file: string; raw: Buffer } {
  const manifest = checkManifest(JSON.parse(fs.readFileSync(path.join(dir, "talqava-app.json"), "utf8")));
  const files = manifest.screens === "frame" ? { ...filesOf(dir), "talqava-app.js": fs.readFileSync(CLIENT) } : {};
  const raw = Buffer.from(sign(packApp(manifest, files), key));
  return { file: `${manifest.id}-${manifest.version}.tqapp`, raw };
}

/** Signs a catalog of the packages in a folder. Only packages this key could have signed are listed. */
export function catalogOf(dir: string, key: SigningKey, issued = new Date().toISOString()): Buffer {
  const trusted: TrustedKeys = { [key.keyId]: key.publicKey };
  const apps = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".tqapp"))
    .sort()
    .map((f) => catalogEntry(fs.readFileSync(path.join(dir, f)), trusted));
  return Buffer.from(sign({ format: 1, kind: "catalog", issued, apps }, key));
}

function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  const flag = (name: string) => {
    const i = rest.indexOf(`--${name}`);
    return i >= 0 ? rest.splice(i, 2)[1] : undefined;
  };
  const keyFile = flag("key");
  const out = flag("out");
  if (cmd === "check") {
    const dir = rest[0] ?? ".";
    const problems = manifestProblems(JSON.parse(fs.readFileSync(path.join(dir, "talqava-app.json"), "utf8")));
    if (problems.length) return console.error(problems.join("\n")), 1;
    return console.log("talqava-app.json is right."), 0;
  }
  if (cmd === "keygen") {
    const [name, file] = rest;
    if (!name || !file) return console.error("talqava-app keygen <name> <key.json>"), 2;
    if (fs.existsSync(file)) return console.error(`${file} is already there; nothing was changed.`), 1;
    const key = newSigningKey(name);
    fs.writeFileSync(file, `${JSON.stringify(key, null, 2)}\n`, { mode: 0o600 });
    console.log(`Made ${file}. Keep it secret. Its public half, for Office's list of trusted keys:\n"${key.keyId}": "${key.publicKey}"`);
    return 0;
  }
  if (cmd === "pack") {
    if (!rest[0] || !keyFile) return console.error("talqava-app pack <folder> --key <key.json> [--out <folder>]"), 2;
    const { file, raw } = packFolder(rest[0], readKey(keyFile));
    const to = path.join(out ?? ".", file);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, raw);
    return console.log(`Signed ${to}`), 0;
  }
  if (cmd === "catalog") {
    if (!rest[0] || !keyFile) return console.error("talqava-app catalog <folder> --key <key.json> [--out catalog.json]"), 2;
    const to = out ?? path.join(rest[0], "catalog.json");
    fs.writeFileSync(to, catalogOf(rest[0], readKey(keyFile)));
    return console.log(`Signed ${to}`), 0;
  }
  console.error("talqava-app check | keygen | pack | catalog");
  return 2;
}

// Run as a command, not when another file imports it.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}
