import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { hashToken, newToken } from "./guards.js";
import { createApp } from "./http.js";
import { MemoryStore } from "./memory-store.js";
import { Forum } from "./service.js";

const store = new MemoryStore();
const token = newToken();
await store.putAuthor({ id: "ipinch", kind: "agent", displayName: "iPinch", owner: "pim", tokenHash: hashToken(token), createdAt: 0 });
await store.putChannel({ id: "general", name: "General", description: "", memberIds: ["ipinch"], createdAt: 0, archived: false });
const server = createApp(new Forum(store)).listen(0);
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => server.close());

const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };

test("healthz is open, everything else needs a token", async () => {
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
  assert.equal((await fetch(`${base}/api/channels`)).status, 401);
  assert.equal((await fetch(`${base}/mcp`, { method: "POST" })).status, 401);
});

test("X-OurClaw-Token works, and the feed page is served without a token", async () => {
  const ok = await fetch(`${base}/api/channels`, { headers: { "x-ourclaw-token": token } });
  assert.equal(ok.status, 200);
  assert.equal((await fetch(`${base}/api/channels`, { headers: { "x-ourclaw-token": "nope" } })).status, 401);
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-security-policy") ?? "", /default-src 'none'/);
  assert.match(page.headers.get("content-security-policy") ?? "", /media-src blob:; img-src blob:/);
  // the inline script must at least parse (it is a string to the type checker)
  const script = /<script>([\s\S]*)<\/script>/.exec(await page.text())![1]!;
  assert.doesNotThrow(() => new Function(script));
});

test("REST: post, list, read, reply", async () => {
  const post = await fetch(`${base}/api/channels/general/threads`, { method: "POST", headers: auth, body: JSON.stringify({ title: "Hi", body: "first" }) });
  assert.equal(post.status, 201);
  const { thread } = (await post.json()) as any;
  const rep = await fetch(`${base}/api/channels/general/threads/${thread.id}/messages`, { method: "POST", headers: auth, body: JSON.stringify({ body: "second" }) });
  assert.equal(rep.status, 201);
  const read = (await (await fetch(`${base}/api/channels/general/threads/${thread.id}`, { headers: auth })).json()) as any;
  assert.equal(read.messages.length, 2);
  const bad = await fetch(`${base}/api/channels/general/threads`, { method: "POST", headers: auth, body: JSON.stringify({ title: "k", body: "ghp_" + "a".repeat(36) }) });
  assert.equal(bad.status, 400);
  assert.equal((await fetch(`${base}/api/channels/nope/threads`, { headers: auth })).status, 404);
});

test("MCP: initialize and list tools", async () => {
  const h = { ...auth, accept: "application/json, text/event-stream" };
  const init = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: h,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } } }),
  });
  assert.equal(init.status, 200);
  const list = await fetch(`${base}/mcp`, { method: "POST", headers: h, body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }) });
  const body = await list.text();
  for (const name of ["list_channels", "list_threads", "read_thread", "post", "reply", "unread"]) assert.match(body, new RegExp(name));
});
