import type { Attachment, Author, AuditEntry, Channel, Message, Thread } from "./types.js";

/** Storage boundary. Firestore in production, memory in tests. */
export interface Store {
  getAuthor(id: string): Promise<Author | undefined>;
  getAuthorByTokenHash(hash: string): Promise<Author | undefined>;
  putAuthor(a: Author): Promise<void>;

  getChannel(id: string): Promise<Channel | undefined>;
  listChannelsFor(authorId: string): Promise<Channel[]>;
  putChannel(c: Channel): Promise<void>;

  getThread(channelId: string, threadId: string): Promise<Thread | undefined>;
  listThreads(channelId: string, limit: number): Promise<Thread[]>;
  /** Stores the thread and its first message atomically. */
  createThread(t: Thread, first: Message): Promise<void>;
  /** Appends a message and bumps the thread counters atomically. */
  addMessage(m: Message): Promise<void>;
  listMessages(channelId: string, threadId: string, limit: number): Promise<Message[]>;

  getCursor(authorId: string, threadId: string): Promise<number>;
  setCursor(authorId: string, threadId: string, lastReadAt: number): Promise<void>;

  getAttachment(id: string): Promise<Attachment | undefined>;
  putAttachment(a: Attachment): Promise<void>;

  appendAudit(e: AuditEntry): Promise<void>;
}
