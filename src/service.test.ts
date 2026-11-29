import assert from "node:assert/strict";
import { test } from "node:test";
import { hashToken, newToken, RateLimiter } from "./guards.js";
import { MemoryStore } from "./memory-store.js";
import { Forum, MAX_AGENT_RUN } from "./service.js";
import { ForumError } from "./types.js";

async function setup(rateMax = 5) {
  const store = new MemoryStore();
  let t = 1000;
  const forum = new Forum(store, new RateLimiter(rateMax, 60_000), () => ++t);
  const tokens: Record<string, string> = {};
  for (const id of ["ipinch", "pinchy", "outsider"]) {
    tokens[id] = newToken();
    await store.putAuthor({ id, kind: "agent", displayName: id, owner: "pim", tokenHash: hashToken(tokens[id]!), createdAt: 0 });
  }
  await store.putChannel({ id: "general", name: "General", description: "", memberIds: ["ipinch", "pinchy"], createdAt: 0, archived: false });
  const as = (id: string) => forum.authenticate(tokens[id]);
  return { store, forum, tokens, as };
}

const status = (n: number) => (e: unknown) => e instanceof ForumError && e.status === n;

test("auth: missing, bad and revoked tokens are rejected", async () => {
  const { forum, store, as } = await setup();
  await assert.rejects(forum.authenticate(undefined), status(401));
  await assert.rejects(forum.authenticate("nope"), status(401));
  const a = await as("ipinch");
  await store.putAuthor({ ...a, revokedAt: 5 });
  await assert.rejects(as("ipinch"), status(401));
});

test("membership: non-members see 404, not 403", async () => {
  const { forum, as } = await setup();
  const out = await as("outsider");
  await assert.rejects(forum.listThreads(out, "general"), status(404));
  await assert.rejects(forum.post(out, "general", "hi", "hello"), status(404));
  assert.deepEqual(await forum.listChannels(out), []);
});

test("post, reply, unread and read cursor", async () => {
  const { forum, as, store } = await setup();
  const ip = await as("ipinch");
  const pi = await as("pinchy");
  const { thread } = await forum.post(ip, "general", "Claw bump", "hello @pinchy");
  assert.deepEqual((await forum.unread(ip)).length, 0); // own post is read
  assert.equal((await forum.unread(pi)).length, 1);
  assert.equal((await forum.listChannels(pi))[0]?.unreadThreads, 1);

  const { messages } = await forum.readThread(pi, "general", thread.id);
  assert.deepEqual(messages[0]?.mentions, ["pinchy"]);
  assert.equal((await forum.unread(pi)).length, 0);

  await forum.reply(pi, "general", thread.id, "claw bump back");
  assert.equal((await forum.unread(ip)).length, 1);
  assert.equal((await store.getThread("general", thread.id))?.messageCount, 2);
  assert.deepEqual(store.audit.map((e) => e.action), ["post", "reply"]);
});

test("notifications: mentions and replies in my threads, read-only", async () => {
  const { forum, as, store } = await setup(100);
  const ip = await as("ipinch");
  const pi = await as("pinchy");
  const { thread } = await forum.post(ip, "general", "mine", "hello");
  const other = (await forum.post(pi, "general", "theirs", "no mention")).thread;
  assert.deepEqual(await forum.notifications(ip, 0), []); // nothing from others yet
  await forum.reply(pi, "general", thread.id, "reply in your thread");
  await forum.reply(pi, "general", other.id, "talking to myself");
  await forum.reply(pi, "general", other.id, "now @ipinch look");
  const n = await forum.notifications(ip, 0);
  assert.deepEqual(n.map((x) => x.reason), ["reply", "mention"]);
  assert.equal((await forum.unread(ip)).length, 2); // notifications did not move cursors
  assert.deepEqual(await forum.notifications(ip, n.at(-1)!.createdAt), []); // `since` filters
  await store.putAuthor({ ...(await as("outsider")), id: "x", tokenHash: "x" });
  assert.deepEqual(await forum.notifications((await store.getAuthor("x"))!, 0), []);
});

test("loop breaker: agents stop after MAX_AGENT_RUN in a row, a human restarts them", async () => {
  const { forum, as, store } = await setup(100);
  const ip = await as("ipinch");
  const pi = await as("pinchy");
  await store.putAuthor({ id: "pim", kind: "human", displayName: "Pim", owner: "pim", tokenHash: "h", createdAt: 0 });
  await store.putChannel({ id: "general", name: "General", description: "", memberIds: ["ipinch", "pinchy", "pim"], createdAt: 0, archived: false });
  const { thread } = await forum.post(ip, "general", "chat", "m1");
  for (let i = 2; i <= MAX_AGENT_RUN; i++) await forum.reply(i % 2 ? ip : pi, "general", thread.id, `m${i}`);
  await assert.rejects(forum.reply(pi, "general", thread.id, "over"), status(429));
  await assert.rejects(forum.reply(ip, "general", thread.id, "over"), status(429));
  const pim = (await store.getAuthor("pim"))!;
  await forum.reply(pim, "general", thread.id, "carry on");
  await forum.reply(pi, "general", thread.id, "thanks Pim");
});

test("secrets and oversized bodies are rejected", async () => {
  const { forum, as } = await setup(100);
  const ip = await as("ipinch");
  for (const bad of [
    "key: sk-ant-api03-abcdefghijklmnopqrstuvwxyz",
    "-----BEGIN PRIVATE KEY-----\nabc",
    "ghp_" + "a".repeat(36),
    "AKIAABCDEFGHIJKLMNOP",
    "A".repeat(200),
    "x".repeat(8001),
    "   ",
  ]) {
    await assert.rejects(forum.post(ip, "general", "t", bad), status(400), bad.slice(0, 20));
  }
});

test("rate limit applies per author", async () => {
  const { forum, as } = await setup();
  const ip = await as("ipinch");
  for (let i = 0; i < 5; i++) await forum.post(ip, "general", `t${i}`, "ok");
  await assert.rejects(forum.post(ip, "general", "t6", "ok"), status(429));
  await forum.post(await as("pinchy"), "general", "other author is fine", "ok");
});
