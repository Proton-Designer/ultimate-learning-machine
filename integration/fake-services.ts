import http, { type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";

/**
 * Local stand-ins for the two services a real project provides that the test database container does not have:
 *  - the API in front of the database (the real PostgREST container is behind it; this only adds the /rest/v1 prefix the client uses),
 *  - Storage (an in-memory bucket speaking the few calls the app makes: list, signed upload, signed download, download, remove).
 * No AI service exists here at all: the test never gives anyone an AI key, and every outgoing request to another host is refused.
 */

export interface StoredObject {
  bytes: Buffer;
  mimetype: string;
}

export interface Fakes {
  url: string;
  port: number;
  objects: Map<string, StoredObject>;
  /** milliseconds every file download waits, so two simultaneous callers really overlap */
  downloadDelayMs: { value: number };
  /** a path whose download always fails (500), to test a job that cannot succeed */
  failDownloadFor: Set<string>;
  downloads: string[];
  stop: () => Promise<void>;
}

export function signJwt(secret: string, claims: Record<string, unknown>): string {
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 3600, ...claims });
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

const BUCKET = "books";

export async function startFakes(restPort: number): Promise<Fakes> {
  const objects = new Map<string, StoredObject>();
  const downloadDelayMs = { value: 0 };
  const failDownloadFor = new Set<string>();
  const downloads: string[] = [];

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? "/", "http://fake");
      const p = decodeURIComponent(reqUrl.pathname);

      if (p.startsWith("/rest/v1/")) {
        const target = `http://127.0.0.1:${restPort}/${p.slice("/rest/v1/".length)}${reqUrl.search}`;
        const body = await readBody(req);
        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && !["host", "connection", "content-length"].includes(k)) headers.set(k, v);
        const out = await fetch(target, { method: req.method, headers, body: body.length > 0 && req.method !== "GET" && req.method !== "HEAD" ? new Uint8Array(body) : undefined });
        const outHeaders: Record<string, string> = {};
        out.headers.forEach((v, k) => {
          if (!["content-encoding", "transfer-encoding", "connection", "content-length"].includes(k)) outHeaders[k] = v;
        });
        res.writeHead(out.status, outHeaders);
        res.end(Buffer.from(await out.arrayBuffer()));
        return;
      }

      if (!p.startsWith("/storage/v1/")) return json(res, 404, { message: `no such fake route ${p}` });
      const s = p.slice("/storage/v1".length);

      // list: POST /object/list/<bucket>   body { prefix, search, limit, ... }
      if (req.method === "POST" && s === `/object/list/${BUCKET}`) {
        const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { prefix?: string; search?: string };
        const prefix = body.prefix ? `${body.prefix}/` : "";
        const rows = [...objects.entries()]
          .filter(([path]) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
          .map(([path, o]) => ({ name: path.slice(prefix.length), id: path, metadata: { size: o.bytes.length, mimetype: o.mimetype } }))
          .filter((r) => !body.search || r.name.includes(body.search));
        return json(res, 200, rows);
      }

      // signed upload address: POST /object/upload/sign/<bucket>/<path>
      if (req.method === "POST" && s.startsWith(`/object/upload/sign/${BUCKET}/`)) {
        const path = s.slice(`/object/upload/sign/${BUCKET}/`.length);
        return json(res, 200, { url: `/object/upload/sign/${BUCKET}/${path}?token=upload-token-${path}` });
      }
      // the browser's upload: PUT /object/upload/sign/<bucket>/<path>?token=...
      if (req.method === "PUT" && s.startsWith(`/object/upload/sign/${BUCKET}/`)) {
        const path = s.slice(`/object/upload/sign/${BUCKET}/`.length);
        if (reqUrl.searchParams.get("token") !== `upload-token-${path}`) return json(res, 403, { message: "bad upload token" });
        const raw = await readBody(req);
        // supabase-js sends the file as multipart form data; keep only the file part's bytes
        const type = String(req.headers["content-type"] ?? "");
        const boundary = /boundary=(.+)$/.exec(type)?.[1];
        let bytes = raw;
        let mimetype = type;
        if (boundary) {
          // the file is the part that has a filename; the other parts are plain fields
          const text = raw.toString("latin1");
          for (const part of text.split(`--${boundary}`)) {
            const headEnd = part.indexOf("\r\n\r\n");
            if (headEnd < 0 || !/filename=/i.test(part.slice(0, headEnd))) continue;
            mimetype = /Content-Type: ([^\r\n]+)/i.exec(part.slice(0, headEnd))?.[1] ?? "application/octet-stream";
            bytes = Buffer.from(part.slice(headEnd + 4, part.lastIndexOf("\r\n")), "latin1");
          }
        }
        objects.set(path, { bytes, mimetype });
        return json(res, 200, { Key: `${BUCKET}/${path}` });
      }

      // signed download address: POST /object/sign/<bucket>/<path>, then GET /object/sign/<bucket>/<path>?token=
      if (req.method === "POST" && s.startsWith(`/object/sign/${BUCKET}/`)) {
        const path = s.slice(`/object/sign/${BUCKET}/`.length);
        return json(res, 200, { signedURL: `/object/sign/${BUCKET}/${path}?token=dl` });
      }
      for (const prefix of [`/object/sign/${BUCKET}/`, `/object/authenticated/${BUCKET}/`, `/object/${BUCKET}/`]) {
        if ((req.method === "GET" || req.method === "HEAD") && s.startsWith(prefix)) {
          const path = s.slice(prefix.length);
          if (!prefix.includes("/sign/")) downloads.push(path);
          if (failDownloadFor.has(path)) return json(res, 500, { message: "storage is having a bad day" });
          const o = objects.get(path);
          if (!o) return json(res, 404, { message: "Object not found" });
          if (downloadDelayMs.value > 0 && !prefix.includes("/sign/")) await new Promise((r) => setTimeout(r, downloadDelayMs.value));
          const range = /bytes=(\d+)-(\d+)/.exec(String(req.headers.range ?? ""));
          const body = range ? o.bytes.subarray(Number(range[1]), Number(range[2]) + 1) : o.bytes;
          res.writeHead(range ? 206 : 200, { "content-type": o.mimetype, "content-length": String(body.length) });
          res.end(body);
          return;
        }
      }

      // the server's own upload (the reader writes its document back): POST or PUT /object/<bucket>/<path>
      if ((req.method === "POST" || req.method === "PUT") && s.startsWith(`/object/${BUCKET}/`)) {
        const path = s.slice(`/object/${BUCKET}/`.length);
        objects.set(path, { bytes: await readBody(req), mimetype: String(req.headers["content-type"] ?? "application/octet-stream") });
        return json(res, 200, { Key: `${BUCKET}/${path}` });
      }

      // remove: DELETE /object/<bucket>   body { prefixes: [...] }
      if (req.method === "DELETE" && s === `/object/${BUCKET}`) {
        const body = JSON.parse((await readBody(req)).toString("utf8") || "{}") as { prefixes?: string[] };
        const removed: unknown[] = [];
        for (const path of body.prefixes ?? []) if (objects.delete(path)) removed.push({ name: path });
        return json(res, 200, removed);
      }

      return json(res, 404, { message: `no such fake storage route ${req.method} ${s}` });
    } catch (err) {
      return json(res, 500, { message: err instanceof Error ? err.message : String(err) });
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    objects,
    downloadDelayMs,
    failDownloadFor,
    downloads,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/**
 * Serves the real processing route (its POST handler) on all interfaces, so the database container can reach it through
 * host.docker.internal exactly like a deployed app is reached from the database.
 */
export async function serveRoute(handler: (request: Request) => Promise<Response>): Promise<{ port: number; calls: { authorization: string | null }[]; stop: () => Promise<void> }> {
  const calls: { authorization: string | null }[] = [];
  const server = http.createServer(async (req, res) => {
    try {
      const body = await readBody(req);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
      calls.push({ authorization: headers.get("authorization") });
      const request = new Request(`http://127.0.0.1${req.url ?? "/"}`, {
        method: req.method,
        headers,
        body: req.method === "GET" || req.method === "HEAD" ? undefined : new Uint8Array(body),
      });
      const out = await handler(request);
      const outHeaders: Record<string, string> = {};
      out.headers.forEach((v, k) => (outHeaders[k] = v));
      res.writeHead(out.status, outHeaders);
      res.end(Buffer.from(await out.arrayBuffer()));
    } catch (err) {
      res.writeHead(500);
      res.end(err instanceof Error ? err.message : String(err));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
  const port = (server.address() as AddressInfo).port;
  return { port, calls, stop: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}
