import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const { MOBILE, REPO, mapImport } = createRequire(import.meta.url)("./rules.js") as typeof import("./rules.js");
const web = path.join(REPO, "lib/self-mastery/types.ts");
const phone = path.join(MOBILE, "src/data/book.ts");

describe("how the phone imports web files", () => {
  it('"@/..." is the web\'s inside a web file, and the phone\'s own first inside the phone', () => {
    expect(mapImport("@/lib/self-mastery/types", web)!.name).toBe(path.join(REPO, "lib/self-mastery/types"));
    expect(mapImport("@/lib/theme", phone)!.name).toBe(path.join(MOBILE, "src/lib/theme"));
    expect(mapImport("@/lib/self-mastery/types", phone)!.name).toBe(path.join(REPO, "lib/self-mastery/types"));
    expect(mapImport("@/assets/x.png", phone)).toBeNull();
  });
  it("server helpers are stand-ins, and a web file that needs a server or a browser is refused", () => {
    expect(mapImport("server-only", web)!.name).toBe(path.join(MOBILE, "src/shims/server-only.ts"));
    expect(mapImport("@/lib/supabase/service-role", web)!.name).toBe(path.join(MOBILE, "src/shims/supabase-service-role.ts"));
    expect(mapImport("@/lib/supabase/client", web)!.name).toBe(path.join(MOBILE, "src/shims/supabase-client.ts"));
    expect(mapImport("@/lib/self-mastery/ingestion/agent-stage", web)!.name).toBe(path.join(MOBILE, "src/shims/agent-stage.ts"));
    expect(mapImport("next/cache", web)!.name).toBe(path.join(MOBILE, "src/shims/next-cache.ts"));
    expect(mapImport("react", web)!.name).toBe(path.join(MOBILE, "src/shims/react-cache.ts"));
    for (const name of ["next/headers", "node:crypto", "react-dom"]) expect(() => mapImport(name, web)).toThrow(/needs a server or a browser/);
  });
  it("a package asked for by a web file comes from the phone's own copy; the phone's own imports are as usual", () => {
    expect(mapImport("zod", web)).toEqual({ name: "zod", from: path.join(MOBILE, "package.json") });
    expect(mapImport("react", phone)).toBeNull();
    expect(mapImport("./card-state", phone)).toBeNull();
  });
});
