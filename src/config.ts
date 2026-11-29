import { GcsBlobs, MemoryBlobs, type BlobStore } from "./blobs.js";
import { FirestoreStore } from "./firestore-store.js";
import { MemoryStore } from "./memory-store.js";
import type { Store } from "./store.js";

export function createStore(): Store {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const database = process.env.OURCLAW_DATABASE ?? "ourclaw";
  if (process.env.OURCLAW_STORE === "memory" || !project) {
    console.error("Using in-memory store (data is lost on exit)");
    return new MemoryStore();
  }
  console.error(`Using Firestore ${project}/${database}`);
  return new FirestoreStore(project, database);
}

/** Attachments are on when a bucket is configured (OURCLAW_BUCKET) or when running in memory. */
export function createBlobs(): BlobStore | undefined {
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  const bucket = process.env.OURCLAW_BUCKET;
  if (process.env.OURCLAW_STORE === "memory" || !project) return new MemoryBlobs();
  if (!bucket) {
    console.error("OURCLAW_BUCKET not set: attachments are disabled");
    return undefined;
  }
  console.error(`Attachments in gs://${bucket}`);
  return new GcsBlobs(project, bucket);
}
