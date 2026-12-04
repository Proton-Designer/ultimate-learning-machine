// How the phone app imports web code. One set of rules for Metro (metro.config.js) and the tests (vitest.config.mts); tsconfig.json says the same to tsc.
// The phone may use web modules that are pure, or that take a Supabase client. Nothing that needs a server, a browser or a secret.
const fs = require("fs");
const path = require("path");

const MOBILE = path.resolve(__dirname, "..");
const REPO = path.resolve(MOBILE, "..");

// Web helpers that only exist on the server: on the phone they are stand-ins in src/shims ("server-only" does nothing; the Supabase ones throw if called).
const STAND_INS = {
  "server-only": "src/shims/server-only.ts",
  "next/cache": "src/shims/next-cache.ts",
  "@/lib/supabase/client": "src/shims/supabase-client.ts",
  "@/lib/supabase/auth": "src/shims/supabase-auth.ts",
  "@/lib/supabase/server": "src/shims/supabase-server.ts",
  "@/lib/supabase/service-role": "src/shims/supabase-service-role.ts",
  // server work that only the web's types mention
  "@/lib/self-mastery/ingestion/agent-stage": "src/shims/agent-stage.ts",
};
const NEVER = /^(next(\/|$)|node:|react-dom(\/|$))/;

/** A web file: in the repository but outside the phone app. */
const isWebFile = (file) => file.startsWith(REPO + path.sep) && !file.startsWith(MOBILE + path.sep);

const found = (base) => ["", ".ts", ".tsx", ".js", ".json", "/index.ts", "/index.tsx", "/index.js"].some((end) => fs.existsSync(base + end) && fs.statSync(base + end).isFile());

/** What an import means here: null = as usual; otherwise the name to resolve instead, and the file to resolve it from. */
function mapImport(name, from) {
  if (STAND_INS[name]) return { name: path.join(MOBILE, STAND_INS[name]), from };
  const web = isWebFile(from);
  if (web && name === "react") return { name: path.join(MOBILE, "src/shims/react-cache.ts"), from };
  if (web && NEVER.test(name)) throw new Error(`${path.relative(REPO, from)} imports "${name}": the phone app can't use a web file that needs a server or a browser`);
  if (name.startsWith("@/") && !name.startsWith("@/assets/")) {
    const rest = name.slice(2);
    // "@/..." is the phone's own src first; in a web file, or when the phone has no such file, it is the web's
    const own = path.join(MOBILE, "src", rest);
    return { name: !web && found(own) ? own : path.join(REPO, rest), from };
  }
  // a package asked for by a web file comes from the phone's own node_modules: one copy of each, and the web's need not be installed
  if (web && !name.startsWith(".") && !path.isAbsolute(name)) return { name, from: path.join(MOBILE, "package.json") };
  return null;
}

module.exports = { MOBILE, REPO, isWebFile, mapImport };
