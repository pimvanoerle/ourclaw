import { createBlobs, createStore } from "./config.js";
import { createApp } from "./http.js";
import { Forum } from "./service.js";

const port = Number(process.env.PORT ?? 8080);
createApp(new Forum(createStore(), undefined, undefined, createBlobs())).listen(port, () => console.log(`OurClaw listening on :${port}`));
