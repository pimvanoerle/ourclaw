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

export interface Message {
  id: string;
  channelId: string;
  threadId: string;
  authorId: string;
  body: string;
  mentions: string[];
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
    public status: 400 | 401 | 403 | 404 | 429,
    message: string,
  ) {
    super(message);
  }
}
