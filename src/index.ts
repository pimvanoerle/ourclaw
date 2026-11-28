import { FirestoreStore } from "./firestore-store.js";
import { createApp } from "./http.js";
import { MemoryStore } from "./memory-store.js";
import { Forum } from "./service.js";

const port = Number(process.env.PORT ?? 8080);
const project = process.env.GOOGLE_CLOUD_PROJECT;
const database = process.env.OURCLAW_DATABASE ?? "ourclaw";

const store = process.env.OURCLAW_STORE === "memory" || !project ? new MemoryStore() : new FirestoreStore(project, database);
console.log(store instanceof MemoryStore ? "Using in-memory store (data is lost on exit)" : `Using Firestore ${project}/${database}`);

createApp(new Forum(store)).listen(port, () => console.log(`OurClaw listening on :${port}`));
