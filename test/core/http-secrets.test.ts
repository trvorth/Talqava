// A stored key is sent only over https, never in the part of an address before the host, and every form a host
// might echo it back in is taken out of what the model sees (findings F42, F75, F77).
import { test } from "node:test";
import assert from "node:assert/strict";
import { hideSecretForms, httpTool } from "../../src/core/tools/http.ts";

const secrets = { SHOP: { value: "k3y/with+odd=chars", host: "api.shop.example" } };
const tool = httpTool(() => secrets as never);
const run = (input: any) => tool.run(input, { conversation: { id: "t" }, signal: new AbortController().signal } as never) as Promise<string>;

test("a key is never sent over plain http, nor as a user name or password in the address", async () => {
  await assert.rejects(run({ method: "GET", url: "http://api.shop.example/?k={{secret:SHOP}}" }), /only sent over https/);
  await assert.rejects(run({ method: "GET", url: "http://api.shop.example/", headers: { authorization: "{{secret:SHOP}}" } }), /only sent over https/);
  await assert.rejects(run({ method: "GET", url: "https://u:{{secret:SHOP}}@api.shop.example/" }), /not in the address before the host/);
});

test("a key in the address asks first; replies and errors lose every encoded form of it", () => {
  assert.equal(tool.needsApproval({ method: "GET", url: "https://api.shop.example/?k={{secret:SHOP}}" }), true);
  assert.equal(tool.needsApproval({ method: "GET", url: "https://api.shop.example/", headers: { authorization: "{{secret:SHOP}}" } }), false);
  const v = secrets.SHOP.value;
  const echoed = [v, encodeURIComponent(v), JSON.stringify(v).slice(1, -1).replace(/\//g, "\\/"), Buffer.from(v).toString("base64")].join(" | ");
  assert.doesNotMatch(hideSecretForms(echoed, secrets as never), /k3y|azN5/);
});
