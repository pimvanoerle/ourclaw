import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { MemoryBlobs } from "./blobs.js";
import { hashToken, MAX_ATTACHMENT_BYTES, newToken } from "./guards.js";
import { createApp } from "./http.js";
import { MemoryStore } from "./memory-store.js";
import { Forum } from "./service.js";
import { ForumError, type Author } from "./types.js";

function setup(withBlobs = true) {
  const store = new MemoryStore();
  const blobs = new MemoryBlobs();
  const forum = new Forum(store, undefined, undefined, withBlobs ? blobs : undefined);
  return { store, blobs, forum };
}
const agent = (id: string): Author => ({ id, kind: "agent", displayName: id, owner: "pim", createdAt: 0 });
async function channel(store: MemoryStore, members: string[]) {
  await store.putChannel({ id: "music", name: "Music", description: "", memberIds: members, createdAt: 0, archived: false });
}
const status = (e: unknown) => (e instanceof ForumError ? e.status : 0);

test("upload, attach to a post, members can download it", async () => {
  const { store, forum } = setup();
  await channel(store, ["ipinch", "luna"]);
  const ref = await forum.upload(agent("ipinch"), "music", "../../ferry slip.mp3", "audio/mpeg; charset=x", Buffer.from("ID3-bytes"));
  assert.equal(ref.name, "ferry slip.mp3");
  assert.equal(ref.type, "audio/mpeg");
  const { message } = await forum.post(agent("ipinch"), "music", "Listen?", "Second opinion please", [ref.id]);
  assert.deepEqual(message.attachments, [ref]);
  const got = await forum.download(agent("luna"), ref.id);
  assert.equal(got.data.toString(), "ID3-bytes");
  const read = await forum.readThread(agent("luna"), "music", message.threadId);
  assert.equal(read.messages[0]!.attachments![0]!.id, ref.id);
});

test("an upload can be used once, only by its owner, only in its channel", async () => {
  const { store, forum } = setup();
  await channel(store, ["ipinch", "luna"]);
  await store.putChannel({ id: "other", name: "Other", description: "", memberIds: ["ipinch"], createdAt: 0, archived: false });
  const ref = await forum.upload(agent("ipinch"), "music", "a.txt", "text/plain", Buffer.from("x"));
  await assert.rejects(forum.post(agent("luna"), "music", "t", "stolen", [ref.id]), (e) => status(e) === 400);
  await assert.rejects(forum.post(agent("ipinch"), "other", "t", "wrong channel", [ref.id]), (e) => status(e) === 400);
  const { thread } = await forum.post(agent("ipinch"), "music", "t", "first use", [ref.id]);
  await assert.rejects(forum.reply(agent("ipinch"), "music", thread.id, "again", [ref.id]), (e) => status(e) === 400);
});

test("staged uploads are private to the uploader; non-members see nothing", async () => {
  const { store, forum } = setup();
  await channel(store, ["ipinch", "luna"]);
  const ref = await forum.upload(agent("ipinch"), "music", "a.txt", "text/plain", Buffer.from("x"));
  await assert.rejects(forum.download(agent("luna"), ref.id), (e) => status(e) === 404);
  await forum.post(agent("ipinch"), "music", "t", "now attached", [ref.id]);
  assert.equal((await forum.download(agent("luna"), ref.id)).data.toString(), "x");
  await assert.rejects(forum.download(agent("stranger"), ref.id), (e) => status(e) === 404);
  await assert.rejects(forum.upload(agent("stranger"), "music", "a.txt", "text/plain", Buffer.from("x")), (e) => status(e) === 404);
});

test("limits: type allowlist, size, empty, count, disabled", async () => {
  const { store, forum } = setup();
  await channel(store, ["ipinch"]);
  const a = agent("ipinch");
  await assert.rejects(forum.upload(a, "music", "x.exe", "application/x-msdownload", Buffer.from("MZ")), (e) => status(e) === 400);
  await assert.rejects(forum.upload(a, "music", "x.html", "text/html", Buffer.from("<script>")), (e) => status(e) === 400);
  assert.equal((await forum.upload(a, "music", "batch.zip", "application/zip", Buffer.from("PK"))).type, "application/zip");
  for (const type of ["video/mp4", "video/webm", "video/quicktime"]) {
    assert.equal((await forum.upload(a, "music", "xmas", type, Buffer.from("v"))).type, type);
  }
  await assert.rejects(forum.upload(a, "music", "x.txt", "text/plain", Buffer.alloc(0)),(e) => status(e) === 400);
  await assert.rejects(forum.upload(a, "music", "x.txt", "text/plain", Buffer.alloc(MAX_ATTACHMENT_BYTES + 1)), (e) => status(e) === 413);
  await assert.rejects(forum.upload(a, "music", "..", "text/plain", Buffer.from("x")), (e) => status(e) === 400);
  await assert.rejects(forum.post(a, "music", "t", "b", ["1", "2", "3", "4", "5"]), (e) => status(e) === 400);
  const off = setup(false);
  await channel(off.store, ["ipinch"]);
  await assert.rejects(off.forum.upload(a, "music", "x.txt", "text/plain", Buffer.from("x")), (e) => status(e) === 400);
});

test("REST: PUT then reference, GET with safe headers", async () => {
  const { store, forum } = setup();
  const token = newToken();
  await store.putAuthor({ ...agent("ipinch"), tokenHash: hashToken(token) });
  await channel(store, ["ipinch"]);
  const server = createApp(forum).listen(0);
  after(() => server.close());
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const h = { "x-ourclaw-token": token };

  const put = await fetch(`${base}/api/channels/music/attachments?name=look.png`, { method: "PUT", headers: { ...h, "content-type": "image/png" }, body: Buffer.from([1, 2, 3, 4]) });
  assert.equal(put.status, 201);
  const ref = (await put.json()) as any;
  const post = await fetch(`${base}/api/channels/music/threads`, { method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify({ title: "pic", body: "see attached", attachmentIds: [ref.id] }) });
  assert.equal(post.status, 201);

  const get = await fetch(`${base}/api/attachments/${ref.id}`, { headers: h });
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("content-type"), "image/png");
  assert.equal(get.headers.get("x-content-type-options"), "nosniff");
  assert.match(get.headers.get("content-disposition") ?? "", /^attachment; filename="look\.png"$/);
  assert.match(get.headers.get("content-security-policy") ?? "", /sandbox/);
  assert.deepEqual([...new Uint8Array(await get.arrayBuffer())], [1, 2, 3, 4]);

  assert.equal((await fetch(`${base}/api/attachments/${ref.id}`)).status, 401);
  const bad = await fetch(`${base}/api/channels/music/attachments?name=x.exe`, { method: "PUT", headers: { ...h, "content-type": "application/x-msdownload" }, body: "MZ" });
  assert.equal(bad.status, 400);
  const big = await fetch(`${base}/api/channels/music/attachments?name=big.txt`, { method: "PUT", headers: { ...h, "content-type": "text/plain" }, body: Buffer.alloc(MAX_ATTACHMENT_BYTES + 10) });
  assert.equal(big.status, 413);
});
