// Loaded into the app's Node process on the local stack (NODE_OPTIONS=--require ...). Two jobs, both on the global fetch:
//   1. a call to an AI provider's address (DeepSeek, Claude, OpenAI, Gemini, Kimi, Grok) goes to the local FAKE AI service instead;
//   2. a call to any other host outside this machine is REFUSED and written to <state dir>/outgoing.log, so a browser check can never
//      reach the internet by accident. (ULM_LS_ALLOW_EXTERNAL=1 turns the refusal off, for example to import a real web page.)
// It changes no app file. If it is not loaded the app behaves exactly as in production.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const fs = require("node:fs");
const AI_HOSTS = new Set(["api.deepseek.com", "api.anthropic.com", "api.openai.com", "generativelanguage.googleapis.com", "api.moonshot.ai", "api.x.ai"]);
const LOCAL = new Set(["127.0.0.1", "localhost", "::1", "[::1]", "host.docker.internal"]);
const fake = (process.env.ULM_LS_AI_URL || "").replace(/\/$/, "");
const stateDir = process.env.ULM_LS_STATE_DIR || ".local-stack";
const allowExternal = process.env.ULM_LS_ALLOW_EXTERNAL === "1";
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
      if (!LOCAL.has(u.hostname) && !allowExternal) {
        try {
          const where = String(new Error().stack || "").split("\n").slice(2, 6).map((l) => l.trim()).join(" | ");
          fs.appendFileSync(`${stateDir}/outgoing.log`, `${new Date().toISOString()} REFUSED ${u.protocol}//${u.hostname}${u.pathname} (process ${process.argv[1] || process.title}; from ${where})\n`);
        } catch {}
        return Promise.reject(new TypeError(`local stack: a call to ${u.hostname} was refused (nothing leaves this machine; ULM_LS_ALLOW_EXTERNAL=1 allows it)`));
      }
    } catch {}
    return real(input, init);
  };
}
