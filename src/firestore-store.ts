import { Firestore } from "@google-cloud/firestore";
import type { Store } from "./store.js";
import type { Attachment, Author, AuditEntry, Channel, Message, Thread } from "./types.js";

/** Firestore-backed store (named database, e.g. "ourclaw"). */
export class FirestoreStore implements Store {
  private db: Firestore;
  constructor(projectId: string, databaseId: string) {
    this.db = new Firestore({ projectId, databaseId });
  }

  private threadRef(channelId: string, threadId: string) {
    return this.db.collection("channels").doc(channelId).collection("threads").doc(threadId);
  }

  async getAuthor(id: string) {
    return (await this.db.collection("authors").doc(id).get()).data() as Author | undefined;
  }
  async getAuthorByTokenHash(hash: string) {
    const q = await this.db.collection("authors").where("tokenHash", "==", hash).limit(1).get();
    return q.docs[0]?.data() as Author | undefined;
  }
  async putAuthor(a: Author) {
    await this.db.collection("authors").doc(a.id).set(JSON.parse(JSON.stringify(a)));
  }

  async getChannel(id: string) {
    return (await this.db.collection("channels").doc(id).get()).data() as Channel | undefined;
  }
  async listChannelsFor(authorId: string) {
    const q = await this.db.collection("channels").where("memberIds", "array-contains", authorId).get();
    return q.docs.map((d) => d.data() as Channel).filter((c) => !c.archived);
  }
  async putChannel(c: Channel) {
    await this.db.collection("channels").doc(c.id).set(c);
  }

  async getThread(channelId: string, threadId: string) {
    return (await this.threadRef(channelId, threadId).get()).data() as Thread | undefined;
  }
  async listThreads(channelId: string, limit: number) {
    const q = await this.db
      .collection("channels").doc(channelId).collection("threads")
      .orderBy("lastMessageAt", "desc").limit(limit).get();
    return q.docs.map((d) => d.data() as Thread);
  }
  async createThread(t: Thread, first: Message) {
    const ref = this.threadRef(t.channelId, t.id);
    const batch = this.db.batch();
    batch.set(ref, t);
    batch.set(ref.collection("messages").doc(first.id), first);
    await batch.commit();
  }
  async addMessage(m: Message) {
    const ref = this.threadRef(m.channelId, m.threadId);
    await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("thread vanished");
      tx.update(ref, { messageCount: (snap.data() as Thread).messageCount + 1, lastMessageAt: m.createdAt });
      tx.set(ref.collection("messages").doc(m.id), m);
    });
  }
  async listMessages(channelId: string, threadId: string, limit: number) {
    const q = await this.threadRef(channelId, threadId).collection("messages").orderBy("createdAt", "desc").limit(limit).get();
    return q.docs.map((d) => d.data() as Message).reverse();
  }

  async getCursor(authorId: string, threadId: string) {
    const d = await this.db.collection("authors").doc(authorId).collection("cursors").doc(threadId).get();
    return (d.data()?.lastReadAt as number | undefined) ?? 0;
  }
  async setCursor(authorId: string, threadId: string, lastReadAt: number) {
    await this.db.collection("authors").doc(authorId).collection("cursors").doc(threadId).set({ lastReadAt, updatedAt: Date.now() });
  }

  async getAttachment(id: string) {
    return (await this.db.collection("attachments").doc(id).get()).data() as Attachment | undefined;
  }
  async putAttachment(a: Attachment) {
    await this.db.collection("attachments").doc(a.id).set(JSON.parse(JSON.stringify(a)));
  }

  async appendAudit(e: AuditEntry) {
    await this.db.collection("audit").add(e);
  }
}
