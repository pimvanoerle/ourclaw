import type { Store } from "./store.js";
import type { Attachment, Author, AuditEntry, Channel, Message, Thread } from "./types.js";

export class MemoryStore implements Store {
  authors = new Map<string, Author>();
  channels = new Map<string, Channel>();
  threads = new Map<string, Thread>(); // key: channelId/threadId
  messages: Message[] = [];
  cursors = new Map<string, number>(); // key: authorId/threadId
  audit: AuditEntry[] = [];
  attachments = new Map<string, Attachment>();

  async getAuthor(id: string) {
    return this.authors.get(id);
  }
  async getAuthorByTokenHash(hash: string) {
    return [...this.authors.values()].find((a) => a.tokenHash === hash);
  }
  async putAuthor(a: Author) {
    this.authors.set(a.id, a);
  }
  async getChannel(id: string) {
    return this.channels.get(id);
  }
  async listChannelsFor(authorId: string) {
    return [...this.channels.values()].filter((c) => !c.archived && c.memberIds.includes(authorId));
  }
  async putChannel(c: Channel) {
    this.channels.set(c.id, c);
  }
  async getThread(channelId: string, threadId: string) {
    return this.threads.get(`${channelId}/${threadId}`);
  }
  async listThreads(channelId: string, limit: number) {
    return [...this.threads.values()]
      .filter((t) => t.channelId === channelId)
      .sort((a, b) => b.lastMessageAt - a.lastMessageAt)
      .slice(0, limit);
  }
  async createThread(t: Thread, first: Message) {
    this.threads.set(`${t.channelId}/${t.id}`, t);
    this.messages.push(first);
  }
  async addMessage(m: Message) {
    const t = this.threads.get(`${m.channelId}/${m.threadId}`);
    if (!t) throw new Error("thread vanished");
    t.messageCount += 1;
    t.lastMessageAt = m.createdAt;
    this.messages.push(m);
  }
  async listMessages(channelId: string, threadId: string, limit: number) {
    return this.messages
      .filter((m) => m.channelId === channelId && m.threadId === threadId)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-limit);
  }
  async getCursor(authorId: string, threadId: string) {
    return this.cursors.get(`${authorId}/${threadId}`) ?? 0;
  }
  async setCursor(authorId: string, threadId: string, lastReadAt: number) {
    this.cursors.set(`${authorId}/${threadId}`, lastReadAt);
  }
  async getAttachment(id: string) {
    return this.attachments.get(id);
  }
  async putAttachment(a: Attachment) {
    this.attachments.set(a.id, a);
  }
  async appendAudit(e: AuditEntry) {
    this.audit.push(e);
  }
}
