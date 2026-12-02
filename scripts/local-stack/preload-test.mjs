// Proves the outgoing-call guard (preload-fetch.cjs) in a fresh Node process: calls leaving this machine are refused by fetch AND by node:http,
// node:https, node:net and node:tls; a call to this machine still works; an AI provider's address goes to the local fake. Nothing is sent
// anywhere: every attempt that should be refused is refused before a socket opens, and the "allowed" ones go to a server on 127.0.0.1.
// The refused targets are names and addresses that cannot reach anything anyway (.invalid, the documentation range 192.0.2.0/24, an unused private
// address), so even if the guard were broken the test would not contact a real server.
//   node scripts/local-stack/preload-test.mjs        (start.sh runs it first and stops if it fails)
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const state = mkdtempSync(join(tmpdir(), "ls-preload-"));

const child = String.raw`
const http = require("node:http"), https = require("node:https"), net = require("node:net"), tls = require("node:tls");
const out = {};
const settle = (name, p) => p.then(() => (out[name] = "went through"), (e) => (out[name] = String(e && e.message || e).includes("local stack") ? "refused" : "failed: " + (e && e.code || e && e.message)));
const sockErr = (name, make) => new Promise((resolve) => { const s = make(); s.on("error", (e) => { out[name] = String(e.message).includes("local stack") ? "refused" : "failed: " + e.code; resolve(); }); s.on("connect", () => { out[name] = "went through"; s.destroy(); resolve(); }); });
(async () => {
  const local = http.createServer((req, res) => res.end("hello")).listen(0, "127.0.0.1");
  await new Promise((r) => local.on("listening", r));
  const port = local.address().port;
  const ai = http.createServer((req, res) => res.end("fake-ai:" + req.url)).listen(0, "127.0.0.1");
  await new Promise((r) => ai.on("listening", r));
  process.env.__ai = "http://127.0.0.1:" + ai.address().port;
  await settle("fetch to a public host", fetch("https://guard-test.invalid/"));
  await settle("fetch to a public IP", fetch("http://192.0.2.1/"));
  await settle("http.get to a public host", new Promise((res, rej) => http.get("http://guard-test.invalid/", res).on("error", rej)));
  await settle("https.request to a public host", new Promise((res, rej) => https.request("https://guard-test.invalid/", res).on("error", rej).end()));
  await sockErr("net.connect to a public IP", () => net.connect({ host: "192.0.2.1", port: 443 }));
  await sockErr("net.connect(port, host) to a public host", () => net.connect(443, "guard-test.invalid"));
  await sockErr("new net.Socket().connect(port, host) to a public host", () => new net.Socket().connect(443, "guard-test.invalid"));
  await sockErr("tls.connect to a public host", () => tls.connect({ host: "guard-test.invalid", port: 443 }));
  await sockErr("net.connect to a private network address", () => net.connect({ host: "172.31.255.254", port: 80 }));
  const body = await new Promise((res, rej) => http.get("http://127.0.0.1:" + port + "/", (r) => { let b = ""; r.on("data", (c) => (b += c)); r.on("end", () => res(b)); }).on("error", rej));
  out["http.get to this machine"] = body === "hello" ? "works" : "wrong: " + body;
  const r2 = await fetch("http://localhost:" + port + "/").then((r) => r.text(), (e) => "failed: " + e.message);
  out["fetch to localhost"] = r2 === "hello" ? "works" : r2;
  await sockErr("net.connect to this machine", () => net.connect({ host: "127.0.0.1", port }));
  const viaAi = await fetch("https://api.openai.com/v1/chat/completions").then((r) => r.text(), (e) => "failed: " + e.message);
  out["fetch to an AI provider's address"] = viaAi.startsWith("fake-ai:/api.openai.com/v1/chat/completions") ? "goes to the fake" : "wrong: " + viaAi;
  console.log(JSON.stringify(out));
  process.exit(0);
})();
`;

// The fake AI service lives inside the child on a fixed port, and the preload is told where it is (ULM_LS_AI_URL) when it loads.
const AI_PORT = 54899 + Math.floor(Math.random() * 90);
const childSource = child.replace('listen(0, "127.0.0.1");\n  await new Promise((r) => ai.on("listening", r));\n  process.env.__ai = "http://127.0.0.1:" + ai.address().port;', `listen(${AI_PORT}, "127.0.0.1");\n  await new Promise((r) => ai.on("listening", r));`);
if (childSource === child) throw new Error("preload-test: the fake AI port could not be set");
const res = spawnSync(process.execPath, ["-e", childSource], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_OPTIONS: `--require ${join(here, "preload-fetch.cjs")}`, ULM_LS_STATE_DIR: state, ULM_LS_AI_URL: `http://127.0.0.1:${AI_PORT}` },
  encoding: "utf8",
  timeout: 60000,
});

let failed = 0;
let got = {};
try {
  got = JSON.parse(res.stdout.trim().split("\n").pop());
} catch {
  console.error("the guard test could not run:", res.stderr || res.stdout);
  process.exit(1);
}
const expected = {
  "fetch to a public host": "refused",
  "fetch to a public IP": "refused",
  "http.get to a public host": "refused",
  "https.request to a public host": "refused",
  "net.connect to a public IP": "refused",
  "net.connect(port, host) to a public host": "refused",
  "new net.Socket().connect(port, host) to a public host": "refused",
  "tls.connect to a public host": "refused",
  "net.connect to a private network address": "refused",
  "http.get to this machine": "works",
  "fetch to localhost": "works",
  "net.connect to this machine": "went through",
  "fetch to an AI provider's address": "goes to the fake",
};
for (const [name, want] of Object.entries(expected)) {
  const ok = got[name] === want;
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}: ${got[name] ?? "(no answer)"}${ok ? "" : ` (wanted ${want})`}`);
}
const log = existsSync(join(state, "outgoing.log")) ? readFileSync(join(state, "outgoing.log"), "utf8") : "";
const refusedLines = log.split("\n").filter((l) => l.includes("REFUSED")).length;
const wantLines = Object.values(expected).filter((v) => v === "refused").length;
if (refusedLines < wantLines) {
  failed++;
  console.log(`FAIL outgoing.log has ${refusedLines} refusals, wanted at least ${wantLines}`);
} else console.log(`ok   outgoing.log recorded ${refusedLines} refusals`);
if (failed) {
  console.error(`GUARD TEST FAILED (${failed})`);
  process.exit(1);
}
console.log("GUARD TEST OK");
