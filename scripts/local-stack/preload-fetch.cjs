// Loaded into the app's Node process on the local stack (NODE_OPTIONS=--require ...), and so into every Node process the app starts
// (next dev's workers inherit NODE_OPTIONS). Three jobs:
//   1. a global fetch() to an AI provider's address (DeepSeek, Claude, OpenAI, Gemini, Kimi, Grok) goes to the local FAKE AI service instead;
//   2. a fetch() to any other host outside this machine is REFUSED with a clear error;
//   3. every TCP/TLS connection from Node is checked at the one place they all go through, net.Socket.prototype.connect: node:http, node:https,
//      node:net, node:tls, undici (fetch itself), web-push and any package built on them. A connection to a host that is not this machine
//      is REFUSED (the socket gets an error, nothing is sent).
// Each refusal is written to <state dir>/outgoing.log. ULM_LS_ALLOW_EXTERNAL=1 turns the refusals off (for example to import a real web page).
// NOT covered: UDP (DNS lookups) and programs other than Node; the app starts none. It changes no app file; without it the app behaves as in production.
// scripts/local-stack/preload-test.mjs proves all of this, and start.sh runs it before it starts the app.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("node:fs");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const net = require("node:net");
const AI_HOSTS = new Set(["api.deepseek.com", "api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com", "api.moonshot.ai", "api.x.ai"]);
const LOCAL = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal", "0.0.0.0", "::"]);
const fake = (process.env.ULM_LS_AI_URL || "").replace(/\/$/, "");
const stateDir = process.env.ULM_LS_STATE_DIR || ".local-stack";
const allowExternal = process.env.ULM_LS_ALLOW_EXTERNAL === "1";

function isLocalHost(host) {
  const h = String(host).toLowerCase().replace(/^\[|\]$/g, "");
  return LOCAL.has(h) || /^127\.\d+\.\d+\.\d+$/.test(h) || h.endsWith(".localhost");
}
function note(what) {
  try {
    const where = String(new Error().stack || "").split("\n").slice(2, 7).map((l) => l.trim()).join(" | ");
    fs.appendFileSync(`${stateDir}/outgoing.log`, `${new Date().toISOString()} REFUSED ${what} (process ${process.argv[1] || process.title}; from ${where})\n`);
  } catch {}
}

const real = globalThis.fetch;
if (typeof real === "function") {
  globalThis.fetch = function patchedFetch(input, init) {
    try {
      const raw = typeof input === "string" || input instanceof URL ? String(input) : input && input.url ? input.url : "";
      const u = new URL(raw);
      if (fake && AI_HOSTS.has(u.hostname)) {
        const target = `${fake}/${u.hostname}${u.pathname}${u.search}`;
        return real(typeof Request !== "undefined" && input instanceof Request ? new Request(target, input) : target, init);
      }
      if (!isLocalHost(u.hostname) && !allowExternal) {
        note(`fetch ${u.protocol}//${u.hostname}${u.pathname}`);
        return Promise.reject(new TypeError(`local stack: a call to ${u.hostname} was refused (nothing leaves this machine; ULM_LS_ALLOW_EXTERNAL=1 allows it)`));
      }
    } catch {}
    return real(input, init);
  };
}

const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function guardedConnect(...args) {
  if (!allowExternal) {
    // The same argument shapes net.Socket.connect takes: (options[, cb]), (path[, cb]) for a unix socket, (port[, host][, cb]), or the normalized array form.
    let a = args;
    if (Array.isArray(a[0])) a = a[0];
    const first = a[0];
    let host;
    let unix = false;
    if (first !== null && typeof first === "object") {
      if (first.path && !first.port) unix = true;
      host = first.host ?? first.hostname ?? "localhost";
    } else if (typeof first === "string" && !/^\d+$/.test(first)) {
      unix = true; // connect(path)
    } else {
      host = typeof a[1] === "string" ? a[1] : "localhost";
    }
    if (!unix && !isLocalHost(host)) {
      note(`socket ${host}`);
      const err = new Error(`local stack: a connection to ${host} was refused (nothing leaves this machine; ULM_LS_ALLOW_EXTERNAL=1 allows it)`);
      err.code = "ECONNREFUSED";
      process.nextTick(() => this.destroy(err));
      return this;
    }
  }
  return realConnect.apply(this, args);
};
