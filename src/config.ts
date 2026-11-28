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
