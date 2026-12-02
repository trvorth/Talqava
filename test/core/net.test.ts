// Agents reach the public web and nothing else: not this computer (where Talqava's own server answers), not the local
// network, not a cloud's credential service, whatever spelling or DNS trick the address comes in.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { httpTool } from "../../src/core/tools/http.ts";
import { pageTool } from "../../src/core/tools/page.ts";
import { isPrivateAddress, publicLookup, refusedName } from "../../src/core/tools/net.ts";

let server: http.Server;
let port = 0;
let hits = 0;
before(async () => {
  server = http.createServer((_req, res) => (hits++, res.end("the owner's private data")));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
});
after(() => server.close());
const context = { conversation: { id: "t" }, signal: new AbortController().signal } as never;

test("addresses are judged by what they are, in every spelling an IPv4 address can hide in", () => {
  const refused = [
    "127.0.0.1", "10.1.2.3", "192.168.1.1", "172.20.0.1", "169.254.169.254", "100.100.100.200", "168.63.129.16", "192.0.0.192", "0.0.0.0", "224.0.0.1",
    "::1", "::", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "::7f00:1", "::ffff:0:7f00:1", "0:0:0:0:0:ffff:7f00:0001",
    "64:ff9b::7f00:1", "2002:7f00:1::", "fd00:ec2::254", "fe80::1", "fc00::1", "ff02::1", "[::1]", "not-an-address",
  ];
  for (const address of refused) assert.equal(isPrivateAddress(address), true, address);
  for (const address of ["8.8.8.8", "1.1.1.1", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808", "2002:808:808::"]) assert.equal(isPrivateAddress(address), false, address);
});

test("names that mean this computer are refused before anything is looked up", () => {
  for (const name of ["localhost", "app.localhost", "printer.local", "metadata.google.internal", "127.0.0.1", "[::ffff:7f00:1]"]) assert.ok(refusedName(name), name);
  assert.equal(refusedName("example.com"), null);
});

test("the lookup used for every connection refuses a name that points at this computer", async () => {
  const error = await new Promise<Error | null>((resolve) => publicLookup("localhost", {}, (err) => resolve(err)));
  assert.match(String(error?.message), /this computer or a private network/);
});

test("http_request cannot reach Talqava's own server or the local network, in any spelling (F1, F26)", async () => {
  const tool = httpTool(() => ({}));
  for (const url of [`http://127.0.0.1:${port}/api/library`, `http://localhost:${port}/api/library`, `http://[::ffff:7f00:1]:${port}/`, `http://[::1]:${port}/`, "http://169.254.169.254/latest/meta-data", `http://0.0.0.0:${port}/`]) {
    await assert.rejects(Promise.resolve(tool.run({ method: "GET", url }, context)), /this computer|private network/, url);
  }
  assert.equal(hits, 0, "nothing reached the server");
});

test("the page reader refuses the same addresses", async () => {
  await assert.rejects(Promise.resolve(pageTool().run({ url: `http://[::ffff:7f00:1]:${port}/` }, context)), /private network/);
  assert.equal(hits, 0);
});

test("with private addresses allowed (tests only), the request goes through", async () => {
  const out = String(await httpTool(() => ({}), { allowPrivate: true }).run({ method: "GET", url: `http://127.0.0.1:${port}/` }, context));
  assert.match(out, /HTTP 200[\s\S]*the owner's private data/);
});
