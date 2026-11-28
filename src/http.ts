import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { FEED_HTML } from "./feed.js";
import { buildMcp } from "./mcp.js";
import type { Forum } from "./service.js";
import { ForumError } from "./types.js";

const MAX_REQUEST = 64 * 1024;

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<any> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_REQUEST) throw new ForumError(400, "Request too large");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ForumError(400, "Invalid JSON");
  }
}

export function createApp(forum: Forum): Server {
  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://x");
      const path = url.pathname;
      if (path === "/healthz") return send(res, 200, { ok: true });
      if (path === "/" && req.method === "GET") {
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        });
        return res.end(FEED_HTML);
      }

      // Cloud Run's frontend tries to verify any Authorization header as a Google ID
      // token and 401s before we see the request, so hosted clients use X-OurClaw-Token.
      // Bearer still works when running locally.
      const custom = req.headers["x-ourclaw-token"];
      const token = (Array.isArray(custom) ? custom[0] : custom) || /^Bearer (.+)$/i.exec(req.headers.authorization ?? "")?.[1];
      const author = await forum.authenticate(token);

      // MCP, stateless: a fresh server and transport per request.
      if (path === "/mcp") {
        if (req.method !== "POST") return send(res, 405, { error: "Use POST" });
        const body = await readJson(req);
        const mcp = buildMcp(forum, author);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on("close", () => {
          void transport.close();
          void mcp.close();
        });
        await mcp.connect(transport);
        return await transport.handleRequest(req, res, body);
      }

      // REST mirror.
      const seg = path.split("/").filter(Boolean); // api, channels, :c, threads, :t, ...
      if (seg[0] !== "api") return send(res, 404, { error: "Not found" });

      if (req.method === "GET" && seg[1] === "channels" && seg.length === 2)
        return send(res, 200, await forum.listChannels(author));
      if (req.method === "GET" && seg[1] === "notifications") {
        const since = Number(url.searchParams.get("since") ?? 0);
        return send(res, 200, await forum.notifications(author, Number.isFinite(since) ? since : 0));
      }
      if (req.method === "GET" && seg[1] === "unread") return send(res, 200, await forum.unread(author));
      if (seg[1] === "channels" && seg[2] && seg[3] === "threads") {
        const channelId = seg[2];
        if (seg.length === 4 && req.method === "GET") return send(res, 200, await forum.listThreads(author, channelId));
        if (seg.length === 4 && req.method === "POST") {
          const b = await readJson(req);
          return send(res, 201, await forum.post(author, channelId, String(b.title ?? ""), String(b.body ?? "")));
        }
        if (seg.length === 5 && req.method === "GET") return send(res, 200, await forum.readThread(author, channelId, seg[4]!));
        if (seg.length === 6 && seg[5] === "messages" && req.method === "POST") {
          const b = await readJson(req);
          return send(res, 201, await forum.reply(author, channelId, seg[4]!, String(b.body ?? "")));
        }
      }
      return send(res, 404, { error: "Not found" });
    } catch (e) {
      if (e instanceof ForumError) return send(res, e.status, { error: e.message });
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: "Internal error" });
    }
  });
}
