import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";

/**
 * The one address the app talks to in the account-deletion test, standing in for what a real project puts in front of its services:
 *  - /auth/v1/*  -> the REAL auth service (GoTrue, in Docker), path prefix removed
 *  - /rest/v1/*  -> the REAL API in front of the database (PostgREST, in Docker), path prefix removed
 *  - /storage/v1/* -> an in-memory Storage that speaks the two calls account deletion makes (list a folder, remove objects)
 * Nothing here ever reaches a real project: every port is on this machine.
 */
export interface Gateway {
  url: string;
  /** every stored object: path -> bytes */
  objects: Map<string, Buffer>;
  /** make listing / removing fail with a 500 (to test a step that fails) */
  fail: { list: boolean; remove: boolean };
  /** things that happen while a request passes through (e.g. a file uploaded just before the purge reaches the database) */
  hooks: { beforePurge?: () => void };
  /** calls made to the fake Storage, in order */
  log: string[];
  stop: () => Promise<void>;
}

export function signJwt(secret: string, claims: Record<string, unknown>): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims });
  return `${head}.${body}.${createHmac("sha256", secret).update(`${head}.${body}`).digest("base64url")}`;
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const parts: Buffer[] = [];
  for await (const chunk of req) parts.push(chunk as Buffer);
  return Buffer.concat(parts);
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function startGateway(ports: { auth: number; rest: number }): Promise<Gateway> {
  const objects = new Map<string, Buffer>();
  const fail = { list: false, remove: false };
  const log: string[] = [];
  const hooks: Gateway["hooks"] = {};

  const forward = async (req: IncomingMessage, res: ServerResponse, port: number, rest: string) => {
    const body = await readBody(req);
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && !["host", "connection", "content-length"].includes(k)) headers.set(k, v);
    const out = await fetch(`http://127.0.0.1:${port}${rest}`, { method: req.method, headers, body: body.length > 0 && req.method !== "GET" && req.method !== "HEAD" ? new Uint8Array(body) : undefined });
    const outHeaders: Record<string, string> = {};
    out.headers.forEach((v, k) => {
      if (!["content-encoding", "transfer-encoding", "connection", "content-length"].includes(k)) outHeaders[k] = v;
    });
    res.writeHead(out.status, outHeaders);
    res.end(Buffer.from(await out.arrayBuffer()));
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? "/", "http://gateway");
      const p = reqUrl.pathname;
      if (p.startsWith("/auth/v1/")) return await forward(req, res, ports.auth, `/${p.slice("/auth/v1/".length)}${reqUrl.search}`);
      if (p === "/rest/v1/rpc/purge_user_data") hooks.beforePurge?.();
      if (p.startsWith("/rest/v1/")) return await forward(req, res, ports.rest, `/${p.slice("/rest/v1/".length)}${reqUrl.search}`);

      const s = decodeURIComponent(p);
      if (req.method === "POST" && s === "/storage/v1/object/list/books") {
        const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { prefix?: string; limit?: number; offset?: number };
        log.push(`list ${body.prefix ?? ""}`);
        if (fail.list) return json(res, 500, { statusCode: "500", error: "fake storage down", message: "fake storage down" });
        const prefix = (body.prefix ?? "").replace(/\/$/, "");
        const names = new Map<string, boolean>(); // name -> is a file
        for (const key of [...objects.keys()].sort()) {
          if (!key.startsWith(`${prefix}/`)) continue;
          const rest = key.slice(prefix.length + 1);
          const slash = rest.indexOf("/");
          if (slash === -1) names.set(rest, true);
          else if (!names.has(rest.slice(0, slash))) names.set(rest.slice(0, slash), false);
        }
        const all = [...names.entries()];
        const page = all.slice(body.offset ?? 0, (body.offset ?? 0) + (body.limit ?? 100));
        return json(res, 200, page.map(([name, isFile]) => ({ name, id: isFile ? `id-${name}` : null, updated_at: null, created_at: null, last_accessed_at: null, metadata: isFile ? { size: objects.get(`${prefix}/${name}`)?.length ?? 0 } : null })));
      }
      if (req.method === "DELETE" && s === "/storage/v1/object/books") {
        const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { prefixes?: string[] };
        log.push(`remove ${(body.prefixes ?? []).length}`);
        if (fail.remove) return json(res, 500, { statusCode: "500", error: "fake storage down", message: "fake storage down" });
        const removed: { name: string }[] = [];
        for (const path of body.prefixes ?? []) if (objects.delete(path)) removed.push({ name: path });
        return json(res, 200, removed);
      }
      return json(res, 404, { message: `no such fake route ${req.method} ${s}` });
    } catch (e) {
      return json(res, 502, { message: e instanceof Error ? e.message : String(e) });
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return { url: `http://127.0.0.1:${port}`, objects, fail, hooks, log, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
