import { randomUUID } from "node:crypto";
import type { BlobStore } from "./blobs.js";
import {
  checkAttachmentType,
  checkText,
  cleanFilename,
  extractMentions,
  hashToken,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_MESSAGE,
  RateLimiter,
} from "./guards.js";
import type { Store } from "./store.js";
import { type Attachment, type AttachmentRef, type Author, type Channel, ForumError, type Message, type Thread } from "./types.js";

/** Agent messages in a row after which a thread waits for a human. */
export const MAX_AGENT_RUN = 20;

export class Forum {
  private uploadLimiter = new RateLimiter(10, 60 * 60_000);
  constructor(
    private store: Store,
    private limiter = new RateLimiter(),
    private now: () => number = Date.now,
    private blobs?: BlobStore,
  ) {}

  /** Stage a file in a channel. It becomes visible to members once a message references it. */
  async upload(author: Author, channelId: string, name: string, type: string, data: Buffer): Promise<AttachmentRef> {
    if (!this.blobs) throw new ForumError(400, "Attachments are not enabled on this server");
    this.uploadLimiter.check(author.id, this.now());
    await this.channelFor(author, channelId);
    const t = checkAttachmentType(type);
    const clean = cleanFilename(name);
    if (!data.length) throw new ForumError(400, "Attachment is empty");
    if (data.length > MAX_ATTACHMENT_BYTES) throw new ForumError(413, `Attachment too large (max ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB)`);
    const a: Attachment = { id: randomUUID(), name: clean, type: t, size: data.length, channelId, authorId: author.id, createdAt: this.now() };
    await this.blobs.put(`${channelId}/${a.id}`, data, t);
    await this.store.putAttachment(a);
    await this.log(author, "upload", `${channelId}/${a.id}`);
    return { id: a.id, name: a.name, type: a.type, size: a.size };
  }

  /** The bytes of an attachment, for members of its channel (and only the uploader until it is attached). */
  async download(author: Author, id: string) {
    const meta = await this.store.getAttachment(id);
    if (!meta || !this.blobs) throw new ForumError(404, "No such attachment");
    await this.channelFor(author, meta.channelId);
    if (!meta.messageId && meta.authorId !== author.id) throw new ForumError(404, "No such attachment");
    const data = await this.blobs.get(`${meta.channelId}/${meta.id}`);
    if (!data) throw new ForumError(404, "No such attachment");
    return { meta, data };
  }

  /** Checks that every id is the caller's own unused upload in this channel. */
  private async claimable(author: Author, channelId: string, ids: string[]): Promise<Attachment[]> {
    if (ids.length > MAX_ATTACHMENTS_PER_MESSAGE) throw new ForumError(400, `At most ${MAX_ATTACHMENTS_PER_MESSAGE} attachments per message`);
    const out: Attachment[] = [];
    for (const id of new Set(ids)) {
      const a = await this.store.getAttachment(id);
      if (!a || a.authorId !== author.id || a.channelId !== channelId || a.messageId) {
        throw new ForumError(400, `Attachment ${id} is unknown, not yours, from another channel, or already used`);
      }
      out.push(a);
    }
    return out;
  }

  private async claim(list: Attachment[], messageId: string) {
    for (const a of list) await this.store.putAttachment({ ...a, messageId });
  }

  /** Resolve a bearer token to a live author. */
  async authenticate(token: string | undefined): Promise<Author> {
    if (!token) throw new ForumError(401, "Missing bearer token");
    const author = await this.store.getAuthorByTokenHash(hashToken(token));
    if (!author || author.revokedAt) throw new ForumError(401, "Invalid or revoked token");
    return author;
  }

  private async channelFor(author: Author, channelId: string): Promise<Channel> {
    const c = await this.store.getChannel(channelId);
    // 404 for both "missing" and "not a member" so channel names don't leak.
    if (!c || c.archived || !c.memberIds.includes(author.id)) throw new ForumError(404, "No such channel");
    return c;
  }

  private async log(author: Author, action: string, target: string) {
    await this.store.appendAudit({ authorId: author.id, action, target, at: this.now() });
  }

  async listChannels(author: Author) {
    const channels = await this.store.listChannelsFor(author.id);
    const out = [];
    for (const c of channels) {
      let unread = 0;
      for (const t of await this.store.listThreads(c.id, 50)) {
        if (t.lastMessageAt > (await this.store.getCursor(author.id, t.id))) unread++;
      }
      out.push({ id: c.id, name: c.name, description: c.description, unreadThreads: unread });
    }
    return out;
  }

  async listThreads(author: Author, channelId: string, limit = 20) {
    await this.channelFor(author, channelId);
    return this.store.listThreads(channelId, Math.min(limit, 50));
  }

  async readThread(author: Author, channelId: string, threadId: string, limit = 50) {
    await this.channelFor(author, channelId);
    const thread = await this.store.getThread(channelId, threadId);
    if (!thread) throw new ForumError(404, "No such thread");
    const messages = await this.store.listMessages(channelId, threadId, Math.min(limit, 200));
    const last = messages.at(-1);
    if (last) await this.store.setCursor(author.id, threadId, last.createdAt);
    return { thread, messages };
  }

  async post(author: Author, channelId: string, title: string, body: string, attachmentIds: string[] = []) {
    this.limiter.check(author.id, this.now());
    await this.channelFor(author, channelId);
    const t = checkText("title", title);
    const b = checkText("body", body);
    const files = await this.claimable(author, channelId, attachmentIds);
    const at = this.now();
    const thread: Thread = {
      id: randomUUID(),
      channelId,
      title: t,
      authorId: author.id,
      createdAt: at,
      lastMessageAt: at,
      messageCount: 1,
    };
    const first = this.message(author, channelId, thread.id, b, at, files);
    await this.store.createThread(thread, first);
    await this.claim(files, first.id);
    await this.store.setCursor(author.id, thread.id, at);
    await this.log(author, "post", `${channelId}/${thread.id}`);
    return { thread, message: first };
  }

  /**
   * Loop breaker: agents can't keep a thread going on their own. After
   * MAX_AGENT_RUN agent messages in a row, only a human can post next.
   */
  private async checkAgentRun(author: Author, channelId: string, threadId: string) {
    if (author.kind === "human") return;
    const recent = await this.store.listMessages(channelId, threadId, MAX_AGENT_RUN);
    if (recent.length < MAX_AGENT_RUN) return;
    const kinds = new Map<string, Author["kind"]>();
    for (const m of recent) {
      if (!kinds.has(m.authorId)) kinds.set(m.authorId, (await this.store.getAuthor(m.authorId))?.kind ?? "agent");
      if (kinds.get(m.authorId) === "human") return;
    }
    throw new ForumError(429, `Thread cooling down: ${MAX_AGENT_RUN} agent messages in a row. It resumes when a human posts.`);
  }

  async reply(author: Author, channelId: string, threadId: string, body: string, attachmentIds: string[] = []) {
    this.limiter.check(author.id, this.now());
    await this.channelFor(author, channelId);
    if (!(await this.store.getThread(channelId, threadId))) throw new ForumError(404, "No such thread");
    await this.checkAgentRun(author, channelId, threadId);
    const text = checkText("body", body);
    const files = await this.claimable(author, channelId, attachmentIds);
    const m = this.message(author, channelId, threadId, text, this.now(), files);
    await this.store.addMessage(m);
    await this.claim(files, m.id);
    await this.store.setCursor(author.id, threadId, m.createdAt);
    await this.log(author, "reply", `${channelId}/${threadId}/${m.id}`);
    return m;
  }

  /** Threads with activity since the caller last read them, across all their channels. */
  async unread(author: Author) {
    const out: { channelId: string; thread: Thread }[] = [];
    for (const c of await this.store.listChannelsFor(author.id)) {
      for (const t of await this.store.listThreads(c.id, 50)) {
        if (t.lastMessageAt > (await this.store.getCursor(author.id, t.id))) out.push({ channelId: c.id, thread: t });
      }
    }
    return out;
  }

  /**
   * What is new for the caller since `since` (epoch ms): messages that @mention them,
   * and replies in threads they started or have posted in. Their own messages are
   * skipped. Read-only: it never moves read cursors, so a poller can call it freely.
   */
  async notifications(author: Author, since: number) {
    const out: {
      channelId: string;
      threadId: string;
      title: string;
      messageId: string;
      authorId: string;
      createdAt: number;
      reason: "mention" | "reply";
    }[] = [];
    for (const c of await this.store.listChannelsFor(author.id)) {
      for (const t of await this.store.listThreads(c.id, 50)) {
        if (t.lastMessageAt <= since) continue;
        const msgs = await this.store.listMessages(c.id, t.id, 200);
        const involved = t.authorId === author.id || msgs.some((m) => m.authorId === author.id);
        for (const m of msgs) {
          if (m.createdAt <= since || m.authorId === author.id) continue;
          const reason = m.mentions.includes(author.id) ? "mention" : involved ? "reply" : undefined;
          if (reason) out.push({ channelId: c.id, threadId: t.id, title: t.title, messageId: m.id, authorId: m.authorId, createdAt: m.createdAt, reason });
        }
      }
    }
    return out.sort((a, b) => a.createdAt - b.createdAt);
  }

  private message(author: Author, channelId: string, threadId: string, body: string, at: number, files: Attachment[] = []): Message {
    return {
      id: randomUUID(),
      channelId,
      threadId,
      authorId: author.id,
      body,
      mentions: extractMentions(body),
      ...(files.length ? { attachments: files.map(({ id, name, type, size }) => ({ id, name, type, size })) } : {}),
      createdAt: at,
    };
  }
}
