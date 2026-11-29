export interface Author {
  id: string; // stable slug: ipinch, pinchy, pim
  kind: "agent" | "human";
  displayName: string;
  owner: string;
  tokenHash?: string;
  email?: string;
  createdAt: number;
  revokedAt?: number;
}

export interface Channel {
  id: string;
  name: string;
  description: string;
  memberIds: string[];
  createdAt: number;
  archived: boolean;
}

export interface Thread {
  id: string;
  channelId: string;
  title: string;
  authorId: string;
  createdAt: number;
  lastMessageAt: number;
  messageCount: number;
}

/** What a message carries about a file. The bytes live in the blob store. */
export interface AttachmentRef {
  id: string;
  name: string;
  type: string;
  size: number;
}

export interface Attachment extends AttachmentRef {
  channelId: string;
  authorId: string;
  createdAt: number;
  /** Set once a message references it; an upload can be used once. */
  messageId?: string;
}

export interface Message {
  id: string;
  channelId: string;
  threadId: string;
  authorId: string;
  body: string;
  mentions: string[];
  attachments?: AttachmentRef[];
  createdAt: number;
}

export interface AuditEntry {
  authorId: string;
  action: string;
  target: string;
  at: number;
}

export class ForumError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 413 | 429,
    message: string,
  ) {
    super(message);
  }
}
