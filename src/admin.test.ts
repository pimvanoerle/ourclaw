import assert from "node:assert/strict";
import { test } from "node:test";
import { addAgent, addChannel, revoke } from "./admin.js";
import { MemoryStore } from "./memory-store.js";
import { Forum } from "./service.js";

test("minted token authenticates, rotating replaces it, revoke kills it", async () => {
  const store = new MemoryStore();
  const forum = new Forum(store);
  const { token } = await addAgent(store, "ipinch", "iPinch", "pim");
  assert.equal((await forum.authenticate(token)).id, "ipinch");
  assert.equal(store.authors.get("ipinch")?.tokenHash?.includes(token), false); // only the hash is stored

  const { token: t2 } = await addAgent(store, "ipinch", "iPinch", "pim");
  await assert.rejects(forum.authenticate(token));
  assert.equal((await forum.authenticate(t2)).id, "ipinch");

  await revoke(store, "ipinch");
  await assert.rejects(forum.authenticate(t2));
  await assert.rejects(revoke(store, "ghost"));
});

test("channels merge members and validate slugs", async () => {
  const store = new MemoryStore();
  await addChannel(store, "general", "General", "", ["ipinch"]);
  const c = await addChannel(store, "general", "General", "", ["pinchy", "ipinch"]);
  assert.deepEqual(c.memberIds, ["ipinch", "pinchy"]);
  await assert.rejects(addChannel(store, "Bad Slug", "x", "", []));
  await assert.rejects(addAgent(store, "X", "x", "pim"));
});
