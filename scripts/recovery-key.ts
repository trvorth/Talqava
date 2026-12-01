// Talqava's recovery key ceremony and releases. Run only on an offline computer.
//
//   node scripts/recovery-key.ts new
//       Makes a new recovery key. Prints the public half (to paste into src/local/cloud/recovery.ts) and three
//       shares, any two of which rebuild the private half. Give each share to a different keeper. Nothing is saved.
//
//   node scripts/recovery-key.ts release <request.json> <share> <share>
//       After the checks and the waiting period: opens an organization's escrowed envelopes with two shares and seals
//       them for the verified new owner. request.json holds { org, envelopes, newOwner: { userId, identity } } and
//       the result is written next to it as release.json, to upload. No record is ever decrypted.
import fs from "node:fs";
import path from "node:path";
import { identityFromShares, newIdentity, splitIdentity } from "../src/local/cloud/crypto.ts";
import { escrowRelease } from "../src/local/cloud/keys.ts";

const [what, ...rest] = process.argv.slice(2);
if (what === "new") {
  const id = newIdentity();
  const shares = splitIdentity(id, 3, 2);
  console.log("Public half, for src/local/cloud/recovery.ts:\n");
  console.log(JSON.stringify({ boxPub: id.boxPub, signPub: id.signPub }, null, 2));
  console.log("\nShares (any two rebuild the key). Write each down for a different keeper, then close this window:\n");
  shares.forEach((s, i) => console.log(`Keeper ${i + 1}: ${s}`));
} else if (what === "release" && rest.length >= 3) {
  const [file, ...shares] = rest;
  const request = JSON.parse(fs.readFileSync(file, "utf8"));
  const out = escrowRelease(identityFromShares(shares), request.org, request.envelopes, request.newOwner);
  const target = path.join(path.dirname(file), "release.json");
  fs.writeFileSync(target, JSON.stringify(out, null, 2));
  console.log(`${out.length} keys sealed for ${request.newOwner.userId}: ${target}`);
} else {
  console.log("Use: node scripts/recovery-key.ts new | release <request.json> <share> <share>");
  process.exit(1);
}
