// The one address the app talks to on the local stack (scripts/local-stack/start.sh). Plain Node, no packages.
//
// It stands in for what a real project puts in front of its services, and for the outside services the app would call:
//   /auth/v1/*      -> the REAL auth service (GoTrue, in Docker), path prefix removed
//   /rest/v1/*      -> the REAL API in front of the database (PostgREST, in Docker), path prefix removed
//   /storage/v1/*   -> an in-memory Storage (bucket "books"): list, signed upload, the browser's upload, signed download, download, remove.
//                      Files are lost when the stack stops.
//   /ai/*           -> a FAKE AI service (OpenAI-style chat and embeddings, plus a best-effort Anthropic and Google shape). No real AI
//                      service is ever called. Answers are made up and say so.
//   /templates/*    -> the two email templates (confirm, reset) so the emailed links land on the app's own /auth/confirm page
//   /mail, /mail.json -> every email the auth service "sent" (an SMTP sink on the SMTP port), with its links, so a person can click them
//   /_app/*         -> the app itself (so the database timer can reach it while the app listens on 127.0.0.1 only)
//   /__health       -> "ok"
// Everything listens on 127.0.0.1 ONLY (the gateway, the mail page and the SMTP sink): nobody else on the network can reach the mail page or the
// app. The containers still get here through host.docker.internal, which Docker Desktop forwards to this machine's loopback; start.sh checks that
// from inside a container and refuses to start if it does not hold. Nothing here reaches the internet.
import http from "node:http";
import net from "node:net";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, appendFileSync } from "node:fs";

const env = process.env;
const GW_PORT = Number(env.ULM_LS_GATEWAY_PORT);
const AUTH_PORT = Number(env.ULM_LS_AUTH_PORT);
const REST_PORT = Number(env.ULM_LS_REST_PORT);
const SMTP_PORT = Number(env.ULM_LS_SMTP_PORT);
const APP_URL = env.ULM_LS_APP_URL ?? "";
const APP_PORT = Number(env.ULM_LS_APP_PORT || 0);
const STATE_DIR = env.ULM_LS_STATE_DIR ?? ".local-stack";
if (!GW_PORT || !AUTH_PORT || !REST_PORT || !SMTP_PORT) {
  console.error("gateway: ULM_LS_GATEWAY_PORT, ULM_LS_AUTH_PORT, ULM_LS_REST_PORT and ULM_LS_SMTP_PORT are required");
  process.exit(2);
}
mkdirSync(STATE_DIR, { recursive: true });
const AI_LOG = `${STATE_DIR}/ai-calls.log`;

const BUCKET = "books";
/** path -> { bytes, mimetype } */
const objects = new Map();
/** every email: { at, to, from, subject, body, links } */
const mails = [];

// ---------------------------------------------------------------------------------------------------------------- helpers
async function readBody(req) {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  return Buffer.concat(parts);
}
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info, x-supabase-api-version, x-upsert, cache-control, range, prefer, accept-profile, content-profile",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
  "access-control-expose-headers": "content-range, content-length, content-type",
};
function send(res, status, body, headers = {}) {
  const isObj = body !== null && typeof body === "object" && !Buffer.isBuffer(body);
  res.writeHead(status, { ...CORS, ...(isObj ? { "content-type": "application/json" } : {}), ...headers });
  res.end(isObj ? JSON.stringify(body) : body);
}
async function forward(req, res, port, rest, body) {
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string" && !["host", "connection", "content-length"].includes(k)) headers.set(k, v);
  const out = await fetch(`http://127.0.0.1:${port}${rest}`, { method: req.method, headers, body: body.length > 0 && req.method !== "GET" && req.method !== "HEAD" ? new Uint8Array(body) : undefined });
  const outHeaders = { ...CORS };
  out.headers.forEach((v, k) => {
    if (!["content-encoding", "transfer-encoding", "connection", "content-length"].includes(k)) outHeaders[k] = v;
  });
  res.writeHead(out.status, outHeaders);
  res.end(Buffer.from(await out.arrayBuffer()));
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// ---------------------------------------------------------------------------------------------------------------- fake AI
function fillSchema(schema, key = "value", depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 8) return "Local fake text.";
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  if (schema.const !== undefined) return schema.const;
  for (const k of ["anyOf", "oneOf"]) if (Array.isArray(schema[k]) && schema[k].length > 0) return fillSchema(schema[k][0], key, depth + 1);
  const type = Array.isArray(schema.type) ? schema.type.find((t) => t !== "null") : schema.type;
  if (type === "object" || schema.properties) {
    const out = {};
    for (const [k, v] of Object.entries(schema.properties ?? {})) out[k] = fillSchema(v, k, depth + 1);
    return out;
  }
  if (type === "array") {
    const n = Math.max(1, Number(schema.minItems) || 1);
    return Array.from({ length: n }, (_, i) => fillSchema(schema.items ?? {}, `${key}-${i + 1}`, depth + 1));
  }
  if (type === "integer" || type === "number") return Number.isFinite(schema.minimum) ? schema.minimum : 1;
  if (type === "boolean") return true;
  return `Local fake text for ${key} (no real AI was used).`;
}
/**
 * The app throws away anything that is not grounded in the book (a lesson's quote must appear word for word in the passage), that merely
 * repeats the quote, whose title, claim and mechanism are about different things, or whose card questions give the answer away. A generic
 * "fill every string" answer fails all of that, so no book would ever finish. These answers pass those checks and say plainly that they are fake.
 */
const sentencesOf = (text) => text.replace(/\s+/g, " ").split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter((x) => x.length >= 30 && x.length <= 220 && /^[A-Za-z]/.test(x));
const topWord = (q) => (q.match(/[A-Za-z]{6,}/g) ?? ["idea"]).sort((a, b) => b.length - a.length)[0].toLowerCase();
function fakeLessons(messages) {
  const user = [...(messages ?? [])].reverse().find((m) => m.role === "user")?.content;
  const text = typeof user === "string" ? (user.split('"""')[1] ?? "") : "";
  const quotes = sentencesOf(text).slice(0, 2);
  if (quotes.length === 0 && text.trim().length >= 20) quotes.push(text.replace(/\s+/g, " ").trim().slice(0, 120));
  return {
    lessons: quotes.map((q) => {
      const w = topWord(q);
      return {
        title: `Build a steady daily habit around ${w}`,
        core_claim: `Doing a little ${w} each day, at a steady pace, builds the habit over time (local fake lesson).`,
        mechanism: `A steady daily pace builds a habit around ${w} because each small repetition makes the next one easier.`,
        action_template: `Do a small steady part of ${w} every day this week.`,
        provenance_quote: q,
      };
    }),
  };
}
function fakeCards() {
  return {
    free_recall_prompt: "Which routine does this card ask you to recall?",
    application_prompt: "You skipped your plan on a busy day. What would you do next?",
    application_answer: "Restart with a tiny step the same evening instead of waiting for a perfect day.",
    why_prompt: "Why does the approach in this lesson work?",
  };
}
function fakeToolArguments(name, schema, messages) {
  if (/entailment/i.test(name)) return { verdict: "SUPPORTS", reason: "Local fake verdict." };
  if (name === "extracted_lessons") return fakeLessons(messages);
  if (name === "generated_cards") return fakeCards();
  return fillSchema(schema, name);
}
/** A 384-number vector made from the words of the text, so texts that share words are near each other (search works a little). */
function fakeEmbedding(text, dims = 384) {
  const v = new Array(dims).fill(0);
  for (const w of String(text).toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    const h = createHash("sha1").update(w).digest();
    v[h.readUInt16BE(0) % dims] += 1;
    v[h.readUInt16BE(2) % dims] += 0.5;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}
function logAi(line) {
  appendFileSync(AI_LOG, `${new Date().toISOString()} ${line}\n`);
}
const FAKE_TEXT = "This is a local fake answer. No real AI service was used.";
let fakeExamples = 0;
let fakeStories = 0;
let fakeParts = 0;
/** Plain answers: the "explain it back" check wants a JSON object with follow-up questions and gap feedback; everything else gets the plain fake sentence. */
function fakeText(json) {
  const system = (json.messages ?? []).find((m) => m.role === "system")?.content;
  if (typeof system === "string" && /teach-back/i.test(system)) {
    return JSON.stringify({ followUpQuestions: ["Local fake question: what would you do on a day you skip it?"], gapFeedback: "Local fake feedback: this is a made-up answer and no real AI service was used." });
  }
  // "Add this idea" on a book's page: the quote check, then the questions
  if (typeof system === "string" && /source passage backs up a claim/i.test(system)) return JSON.stringify({ verdict: "SUPPORTS", reason: "Local fake verdict." });
  if (typeof system === "string" && /retrieval-practice study questions from a lesson/i.test(system)) return JSON.stringify(fakeCards());
  // the concept map's "same idea?" question: yes to the first pair, no to the rest, so both outcomes can be seen
  if (typeof system === "string" && /compare ideas that come from different books/i.test(system)) {
    const asked = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/"pair":(\d+)/g) ?? [];
    return JSON.stringify({ answers: asked.map((_, i) => ({ pair: i + 1, same: i === 0 })) });
  }
  // "Example from my world": the role that was sent is said back, so it can be seen what travelled; numbered, so "make again" visibly differs
  if (typeof system === "string" && /<about_the_person>/.test(system) && !/scenario question/i.test(system)) { // a scenario question can carry About you too
    const about = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<about_the_person>\n(.*)\n<\/about_the_person>/)?.[1];
    let role = "";
    try { role = JSON.parse(about ?? "{}").role ?? ""; } catch { /* not JSON */ }
    return JSON.stringify({ example: `Local fake example ${++fakeExamples}: imagine, as ${role || "yourself"}, you try this on your next piece of work. No real AI service was used.` });
  }
  // a podcast part: two hosts taking turns, long enough to pass as a conversation; the lessons that were sent are named, so it can be seen what travelled
  if (typeof system === "string" && /two-person conversation/i.test(system)) {
    const sent = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<lessons>\n(.*)\n<\/lessons>/)?.[1];
    let titles = [];
    try { titles = JSON.parse(sent ?? "[]").map((l) => l.title); } catch { /* not JSON */ }
    const n = ++fakeParts;
    const filler = "This is a made-up line for the local check, and no real AI service was used to write any of it today.";
    const lines = (titles.length ? titles : ["the lesson"]).flatMap((t) => [{ speaker: "A", text: `Let us talk about ${t}. ${filler}` }, { speaker: "B", text: `I am not sure I would use it. ${filler}` }, { speaker: "A", text: `Try it once on a quiet day. ${filler}` }, { speaker: "B", text: `All right, I will. ${filler}` }]);
    while (lines.length < 10) lines.push({ speaker: lines.length % 2 ? "B" : "A", text: filler });
    return JSON.stringify({ title: `Local fake conversation ${n}`, lines });
  }
  // role-play practice: a made-up reply in the other part; made-up feedback that quotes the reader once truly and once not
  if (typeof system === "string" && /playing the other side in a practice/i.test(system)) {
    return JSON.stringify({ reply: "Local fake reply in the other part: I hear you, but why now? No real AI service was used." });
  }
  if (typeof system === "string" && /feedback on a practice conversation/i.test(system)) {
    const sent = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<conversation>\n(.*)\n<\/conversation>/)?.[1];
    let mine = "";
    try { mine = JSON.parse(sent ?? "[]").find((l) => l.who === "you")?.text ?? ""; } catch { /* not JSON */ }
    return JSON.stringify({ well: [{ point: "Local fake: you opened plainly.", quote: mine.slice(0, 30) }, { point: "Local fake: a made-up quote.", quote: "words nobody wrote here" }], missed: [{ point: "Local fake: you did not ask what they need.", quote: "" }], try: "Local fake: ask one question before you argue. No real AI service was used." });
  }
  // "more on this idea": a made-up full lesson in four parts, or one made-up text
  if (typeof system === "string" && /about_the_reader/.test(system)) {
    const line = "This is a made-up sentence for the local check, and no real AI service was used to write it. ";
    if (/in four parts/.test(system)) return JSON.stringify({ why: line.repeat(8), idea: line.repeat(8), example: line.repeat(8), use: line.repeat(8) });
    return JSON.stringify({ text: line.repeat(6) });
  }
  // "ask your library": one made-up statement that names a sent passage (and one that was not), one that names none
  if (typeof system === "string" && /numbered passages from their own books/i.test(system)) {
    return JSON.stringify({ claims: [{ text: "Local fake statement drawn from the first passage. No real AI service was used.", from: [1, 99] }, { text: "Local fake statement with no passage.", from: [] }] });
  }
  if (typeof system === "string" && /short spoken story/i.test(system)) {
    const n = ++fakeStories;
    return JSON.stringify({ title: `Local fake story ${n}`, story: "Maya runs a small bakery and tries this lesson on a quiet morning. ".repeat(14) + "\n\n" + "By the end of the week she can see the difference it makes. No real AI service was used." });
  }
  // free recall's "suggest the groups": the first idea remembered, the second missed, the others not mentioned
  if (typeof system === "string" && /wrote from memory/i.test(system)) {
    return JSON.stringify({ ideas: [{ n: 1, group: "remembered" }, { n: 2, group: "missed" }] });
  }
  // "rank this book's ideas": the last idea first, the first three listed called core (more than the limit on a book of ten ideas or fewer, so the lowering can be seen), the last listed nice to know
  if (typeof system === "string" && /sort the ideas of one book/i.test(system)) {
    const sent = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<ideas>\n(.*)\n<\/ideas>/)?.[1];
    let numbers = [];
    try { numbers = JSON.parse(sent ?? "[]").map((i) => i.n); } catch { /* not JSON */ }
    const order = [...numbers.slice(-1), ...numbers.slice(0, -1)];
    return JSON.stringify({ ideas: order.map((n, k) => ({ n, group: k < 3 ? "core" : k === order.length - 1 ? "nice" : "useful", reason: `Local fake reason for idea ${n}: no real AI service was used.` })) });
  }
  // "what builds on what": every idea after the one before it, and the first on the last, which closes a circle (so a left-out link can be seen)
  if (typeof system === "string" && /build on other ideas of the same book/i.test(system)) {
    const sent = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<ideas>\n(.*)\n<\/ideas>/)?.[1];
    let numbers = [];
    try { numbers = JSON.parse(sent ?? "[]").map((i) => i.n); } catch { /* not JSON */ }
    return JSON.stringify({ ideas: numbers.map((n) => ({ n, builds_on: n === 1 ? [numbers.length] : [n - 1] })) });
  }
  // "do these books agree?": partly, with a made-up reason for every book sent
  if (typeof system === "string" && /whether different books agree/i.test(system)) {
    const sent = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<books>\n(.*)\n<\/books>/)?.[1];
    let numbers = [];
    try { numbers = JSON.parse(sent ?? "[]").map((b) => b.n); } catch { /* not JSON */ }
    return JSON.stringify({ verdict: "partly", books: numbers.map((n) => ({ n, reason: `Local fake reading of book ${n}: no real AI service was used.` })) });
  }
  // "look for disagreement": every pair disagrees, with a made-up reason per side
  if (typeof system === "string" && /compare pairs of ideas from different books/i.test(system)) {
    const sent = ((json.messages ?? []).find((m) => m.role === "user")?.content ?? "").match(/<pairs>\n(.*)\n<\/pairs>/)?.[1];
    let numbers = [];
    try { numbers = JSON.parse(sent ?? "[]").map((p) => p.n); } catch { /* not JSON */ }
    return JSON.stringify({ pairs: numbers.map((n) => ({ n, verdict: "disagree", a: `Local fake reading of the first side of pair ${n}: no real AI service was used.`, b: `Local fake reading of the second side of pair ${n}.` })) });
  }
  // "how would both authors handle this?": a whole made-up answer that names two ideas of the first book, one of the second, and one that was never sent; it also writes ids inside its sentences, as a real one did
  if (typeof system === "string" && /how the thinking of two books/i.test(system)) {
    return JSON.stringify({ a: { answer: "Local fake answer from the first book: you would start with one small block of time (a1, a2). No real AI service was used.", ideas: ["a1", "a2"] }, b: { answer: "Local fake answer from the second book: you would make the first step easy (b1).", ideas: ["b1", "b99"] }, compare: "Local fake: both start small (a1); they differ on how often (b1)." });
  }
  if (typeof system === "string" && /scenario question/i.test(system)) {
    return JSON.stringify({
      scenario_prompt: "Local fake: your new hires sat through one long briefing and by Friday nobody follows the closing routine. Which idea applies, and what would you change?",
      answer: "Local fake answer: split the briefing into short rounds on separate days and have each person say the routine back from memory.",
    });
  }
  return json.response_format?.type === "json_object" ? JSON.stringify({ result: FAKE_TEXT }) : FAKE_TEXT;
}

function handleAi(path, body) {
  let json = {};
  try {
    json = JSON.parse(body.toString("utf8") || "{}");
  } catch {
    /* not JSON */
  }
  // path looks like /<host-or-v1>/.../<endpoint>; only the ending decides the shape
  if (/\/embeddings$/.test(path)) {
    const input = Array.isArray(json.input) ? json.input : [json.input ?? ""];
    logAi(`embeddings ${input.length} text(s)`);
    return [200, { object: "list", data: input.map((t, index) => ({ object: "embedding", index, embedding: fakeEmbedding(t) })), model: json.model ?? "fake-embedding", usage: { prompt_tokens: 8, total_tokens: 8 } }];
  }
  if (/:embedContent$|:batchEmbedContents$/.test(path)) {
    const reqs = json.requests ?? [json];
    logAi(`google embeddings ${reqs.length}`);
    const vals = reqs.map((r) => ({ values: fakeEmbedding((r.content?.parts ?? []).map((p) => p.text ?? "").join(" ")) }));
    return [200, json.requests ? { embeddings: vals } : { embedding: vals[0] }];
  }
  if (/\/chat\/completions$/.test(path)) {
    const tool = json.tool_choice?.function?.name ?? json.tools?.[0]?.function?.name;
    logAi(`chat ${tool ? `tool ${tool}` : "text"}`);
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [{ id: "call_fake_1", type: "function", function: { name: tool, arguments: JSON.stringify(fakeToolArguments(tool, json.tools?.find((t) => t.function?.name === tool)?.function?.parameters, json.messages)) } }] }
      : { role: "assistant", content: fakeText(json) };
    return [200, { id: "chatcmpl-fake", object: "chat.completion", created: Math.floor(Date.now() / 1000), model: json.model ?? "fake-model", choices: [{ index: 0, message, finish_reason: tool ? "tool_calls" : "stop" }], usage: { prompt_tokens: 20, completion_tokens: 12, total_tokens: 32 }, total_cost_usd: 0 }];
  }
  if (/\/v1\/messages$/.test(path)) {
    logAi("anthropic messages");
    return [200, { id: "msg_fake", type: "message", role: "assistant", model: json.model ?? "fake-model", content: [{ type: "text", text: FAKE_TEXT }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 20, output_tokens: 12 } }];
  }
  if (/:generateContent$/.test(path)) {
    logAi("google generateContent");
    return [200, { candidates: [{ content: { role: "model", parts: [{ text: FAKE_TEXT }] }, finishReason: "STOP", index: 0 }], usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 12, totalTokenCount: 32 } }];
  }
  if (/\/models$/.test(path)) return [200, { object: "list", data: [{ id: "fake-model", object: "model" }] }];
  logAi(`unknown ${path}`);
  return [404, { error: { message: `the local fake AI has no route ${path}` } }];
}

// ---------------------------------------------------------------------------------------------------------------- storage
/** supabase-js sends a file as multipart form data (keep only the part that has a filename) or as the raw body with its content type. */
function parseUpload(raw, type) {
  const boundary = /boundary=(.+)$/.exec(type)?.[1];
  let bytes = raw;
  let mimetype = type;
  if (boundary) {
    const text = raw.toString("latin1");
    for (const part of text.split(`--${boundary}`)) {
      const headEnd = part.indexOf("\r\n\r\n");
      if (headEnd < 0 || !/filename=/i.test(part.slice(0, headEnd))) continue;
      mimetype = /Content-Type: ([^\r\n]+)/i.exec(part.slice(0, headEnd))?.[1] ?? "application/octet-stream";
      bytes = Buffer.from(part.slice(headEnd + 4, part.lastIndexOf("\r\n")), "latin1");
    }
  }
  return { bytes, mimetype };
}
/** What the real project's bucket takes (lib/self-mastery/bucket-types.ts holds the same list): anything else is refused here too. */
const BOOK_TYPES = ["application/pdf", "application/epub+zip", "text/plain", "text/markdown"];
function keep(res, path, file) {
  if (!BOOK_TYPES.includes(file.mimetype)) return send(res, 400, { statusCode: "415", error: "invalid_mime_type", message: `mime type ${file.mimetype} is not supported` });
  objects.set(path, file);
  return send(res, 200, { Key: `${BUCKET}/${path}` });
}
function handleStorage(req, res, reqUrl, bodyFn) {
  const s = decodeURIComponent(reqUrl.pathname).slice("/storage/v1".length);
  return (async () => {
    if (req.method === "POST" && s === `/object/list/${BUCKET}`) {
      const body = JSON.parse((await bodyFn()).toString("utf8") || "{}");
      const prefix = body.prefix ? `${String(body.prefix).replace(/\/$/, "")}/` : "";
      const names = new Map();
      for (const [path, o] of objects) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const slash = rest.indexOf("/");
        if (slash === -1) names.set(rest, o);
        else if (!names.has(rest.slice(0, slash))) names.set(rest.slice(0, slash), null);
      }
      const rows = [...names.entries()]
        .filter(([name]) => !body.search || name.includes(body.search))
        .map(([name, o]) => ({ name, id: o ? `${prefix}${name}` : null, updated_at: null, created_at: null, last_accessed_at: null, metadata: o ? { size: o.bytes.length, mimetype: o.mimetype } : null }));
      return send(res, 200, rows.slice(body.offset ?? 0, (body.offset ?? 0) + (body.limit ?? 100)));
    }
    if (req.method === "POST" && s.startsWith(`/object/upload/sign/${BUCKET}/`)) {
      const path = s.slice(`/object/upload/sign/${BUCKET}/`.length);
      return send(res, 200, { url: `/object/upload/sign/${BUCKET}/${path}?token=upload-token-${path}` });
    }
    if (req.method === "PUT" && s.startsWith(`/object/upload/sign/${BUCKET}/`)) {
      const path = s.slice(`/object/upload/sign/${BUCKET}/`.length);
      if (reqUrl.searchParams.get("token") !== `upload-token-${path}`) return send(res, 403, { message: "bad upload token" });
      return keep(res, path, parseUpload(await bodyFn(), String(req.headers["content-type"] ?? "")));
    }
    // The app's own server-side upload (for example the reader's prepared text, reader-v1.json): POST (or PUT with upsert) /object/<bucket>/<path>.
    if ((req.method === "POST" || req.method === "PUT") && s.startsWith(`/object/${BUCKET}/`)) {
      const path = s.slice(`/object/${BUCKET}/`.length);
      if (objects.has(path) && req.method === "POST" && String(req.headers["x-upsert"] ?? "") !== "true") return send(res, 400, { statusCode: "409", error: "Duplicate", message: "The resource already exists" });
      return keep(res, path, parseUpload(await bodyFn(), String(req.headers["content-type"] ?? "")));
    }
    if (req.method === "POST" && s.startsWith(`/object/sign/${BUCKET}/`)) {
      const path = s.slice(`/object/sign/${BUCKET}/`.length);
      return send(res, 200, { signedURL: `/object/sign/${BUCKET}/${path}?token=dl` });
    }
    for (const prefix of [`/object/sign/${BUCKET}/`, `/object/authenticated/${BUCKET}/`, `/object/${BUCKET}/`]) {
      if ((req.method === "GET" || req.method === "HEAD") && s.startsWith(prefix)) {
        const o = objects.get(s.slice(prefix.length));
        if (!o) return send(res, 404, { message: "Object not found" });
        const range = /bytes=(\d+)-(\d+)/.exec(String(req.headers.range ?? ""));
        const body = range ? o.bytes.subarray(Number(range[1]), Number(range[2]) + 1) : o.bytes;
        return send(res, range ? 206 : 200, body, { "content-type": o.mimetype, "content-length": String(body.length) });
      }
    }
    if (req.method === "DELETE" && s === `/object/${BUCKET}`) {
      const body = JSON.parse((await bodyFn()).toString("utf8") || "{}");
      const removed = [];
      for (const path of body.prefixes ?? []) if (objects.delete(path)) removed.push({ name: path });
      return send(res, 200, removed);
    }
    return send(res, 404, { message: `the local storage has no route ${req.method} ${s}` });
  })();
}

// ---------------------------------------------------------------------------------------------------------------- email templates and the mail page
const templates = {
  confirm: `<h2>Confirm your account</h2><p>Open this link to confirm your account:</p><p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=signup">Confirm my account</a></p>`,
  recovery: `<h2>Reset your password</h2><p>Open this link to choose a new password:</p><p><a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&amp;type=recovery">Reset my password</a></p>`,
};
function mailPage() {
  const items = mails
    .slice()
    .reverse()
    .map((m) => `<li><b>${escapeHtml(m.subject)}</b> to ${escapeHtml(m.to)} <small>${escapeHtml(m.at)}</small><ul>${m.links.map((l) => `<li><a href="${escapeHtml(l)}">${escapeHtml(l)}</a></li>`).join("")}</ul></li>`)
    .join("");
  return `<!doctype html><meta charset="utf-8"><title>Local mail</title><h1>Local mail (the emails the auth service "sent")</h1><p>${mails.length} message(s). Newest first. Refresh to update.</p><ul>${items || "<li>none yet</li>"}</ul>`;
}

// ---------------------------------------------------------------------------------------------------------------- the HTTP server
const server = http.createServer(async (req, res) => {
  try {
    const reqUrl = new URL(req.url ?? "/", "http://gateway");
    const p = reqUrl.pathname;
    if (req.method === "OPTIONS") return send(res, 204, "");
    let cached;
    const bodyFn = async () => (cached ??= await readBody(req));
    if (p === "/__health") return send(res, 200, "ok", { "content-type": "text/plain" });
    // The database container reaches the app through here (host.docker.internal:<gateway port>/_app/...), so the app itself can listen on
    // 127.0.0.1 only: a dev server bound to 0.0.0.0 builds its own redirect addresses with the host "0.0.0.0".
    if (APP_PORT && p.startsWith("/_app/")) return await forward(req, res, APP_PORT, `/${p.slice("/_app/".length)}${reqUrl.search}`, await bodyFn());
    if (p.startsWith("/auth/v1/")) return await forward(req, res, AUTH_PORT, `/${p.slice("/auth/v1/".length)}${reqUrl.search}`, await bodyFn());
    if (p.startsWith("/rest/v1/")) return await forward(req, res, REST_PORT, `/${p.slice("/rest/v1/".length)}${reqUrl.search}`, await bodyFn());
    if (p.startsWith("/storage/v1/")) return await handleStorage(req, res, reqUrl, bodyFn);
    if (p.startsWith("/ai/")) {
      const [status, out] = handleAi(p.slice("/ai".length), await bodyFn());
      return send(res, status, out);
    }
    if (p === "/templates/confirm.html") return send(res, 200, templates.confirm, { "content-type": "text/html; charset=utf-8" });
    if (p === "/templates/recovery.html") return send(res, 200, templates.recovery, { "content-type": "text/html; charset=utf-8" });
    if (p === "/mail") return send(res, 200, mailPage(), { "content-type": "text/html; charset=utf-8" });
    if (p === "/mail.json") return send(res, 200, mails);
    return send(res, 404, { message: `the local gateway has no route ${req.method} ${p}` });
  } catch (err) {
    return send(res, 502, { message: err instanceof Error ? err.message : String(err) });
  }
});
server.listen(GW_PORT, "127.0.0.1", () => console.log(`gateway: listening on ${GW_PORT} (app ${APP_URL || "unset"})`));

// ---------------------------------------------------------------------------------------------------------------- the SMTP sink
function decodeQuotedPrintable(text) {
  return text.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function saveMail(raw, from, to) {
  const headEnd = raw.search(/\r?\n\r?\n/);
  const head = raw.slice(0, headEnd < 0 ? raw.length : headEnd);
  let body = raw.slice(headEnd < 0 ? raw.length : headEnd).trim();
  if (/content-transfer-encoding:\s*quoted-printable/i.test(raw)) body = decodeQuotedPrintable(body);
  else if (/content-transfer-encoding:\s*base64/i.test(raw)) body = Buffer.from(body.replace(/\s+/g, ""), "base64").toString("utf8");
  const subject = /^subject:\s*(.*)$/im.exec(head)?.[1]?.trim() ?? "(no subject)";
  const links = [...new Set([...body.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0].replace(/&amp;/g, "&")))];
  const mail = { at: new Date().toISOString(), from, to, subject, links, body: body.slice(0, 4000) };
  mails.push(mail);
  writeFileSync(`${STATE_DIR}/mail.json`, JSON.stringify(mails, null, 2));
}
const smtp = net.createServer((socket) => {
  let from = "";
  let to = "";
  let data = null;
  let buffer = "";
  socket.write("220 local-mail ESMTP\r\n");
  socket.on("data", (chunk) => {
    buffer += chunk.toString("latin1");
    for (;;) {
      if (data !== null) {
        const end = buffer.indexOf("\r\n.\r\n");
        if (end < 0) return;
        data += buffer.slice(0, end);
        buffer = buffer.slice(end + 5);
        saveMail(data, from, to);
        data = null;
        socket.write("250 OK queued\r\n");
        continue;
      }
      const nl = buffer.indexOf("\r\n");
      if (nl < 0) return;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 2);
      const cmd = line.slice(0, 4).toUpperCase();
      if (cmd === "EHLO" || cmd === "HELO") socket.write("250-local-mail\r\n250 8BITMIME\r\n");
      else if (cmd === "MAIL") {
        from = line.replace(/^MAIL FROM:\s*/i, "");
        socket.write("250 OK\r\n");
      } else if (cmd === "RCPT") {
        const rcpt = line.replace(/^RCPT TO:\s*/i, "");
        to = to ? `${to}, ${rcpt}` : rcpt;
        socket.write("250 OK\r\n");
      } else if (cmd === "DATA") {
        data = "";
        socket.write("354 end with <CRLF>.<CRLF>\r\n");
      } else if (cmd === "QUIT") socket.end("221 bye\r\n");
      else if (cmd === "RSET") {
        from = "";
        to = "";
        socket.write("250 OK\r\n");
      } else socket.write("250 OK\r\n");
    }
  });
  socket.on("error", () => {});
});
smtp.listen(SMTP_PORT, "127.0.0.1", () => console.log(`gateway: mail sink on ${SMTP_PORT}`));

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => process.exit(0));
