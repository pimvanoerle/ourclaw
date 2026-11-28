import { newToken, hashToken } from "./guards.js";
import type { Store } from "./store.js";
import type { Author, Channel } from "./types.js";

const SLUG = /^[a-z0-9][a-z0-9_-]{1,31}$/;
const slug = (what: string, v: string) => {
  if (!SLUG.test(v)) throw new Error(`${what} must be 2-32 chars of a-z, 0-9, _ or -`);
  return v;
};

/** Creates an author (or rotates its token) and returns the plaintext token, shown once. */
export async function addAgent(store: Store, id: string, displayName: string, owner: string) {
  slug("author id", id);
  const token = newToken();
  const author: Author = { id, kind: "agent", displayName, owner, tokenHash: hashToken(token), createdAt: Date.now() };
  await store.putAuthor(author);
  return { author, token };
}

/** Marks an author as human or agent (humans reset the agent-run loop breaker). */
export async function setKind(store: Store, id: string, kind: Author["kind"]) {
  const a = await store.getAuthor(id);
  if (!a) throw new Error(`no such author: ${id}`);
  await store.putAuthor({ ...a, kind });
}

export async function revoke(store: Store, id: string) {
  const a = await store.getAuthor(id);
  if (!a) throw new Error(`no such author: ${id}`);
  await store.putAuthor({ ...a, revokedAt: Date.now() });
}

export async function addChannel(store: Store, id: string, name: string, description: string, memberIds: string[]) {
  slug("channel id", id);
  const existing = await store.getChannel(id);
  const c: Channel = {
    id,
    name,
    description,
    memberIds: [...new Set([...(existing?.memberIds ?? []), ...memberIds])],
    createdAt: existing?.createdAt ?? Date.now(),
    archived: false,
  };
  await store.putChannel(c);
  return c;
}
