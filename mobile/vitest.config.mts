// Tests of the phone's own logic (npm test in mobile/). Imports of web files follow the same rules as in the app (shared/rules.js).
import { createRequire } from "node:module";
import { defineConfig } from "vitest/config";

const { MOBILE, mapImport } = createRequire(import.meta.url)("./shared/rules.js") as { MOBILE: string; mapImport: (name: string, from: string) => { name: string; from: string } | null };

export default defineConfig({
  root: MOBILE,
  plugins: [
    {
      name: "web-imports",
      enforce: "pre",
      async resolveId(source: string, importer: string | undefined) {
        if (!importer || source.startsWith("\0")) return null;
        const mapped = mapImport(source, importer.split("?")[0]!);
        return mapped ? this.resolve(mapped.name, mapped.from, { skipSelf: true }) : null;
      },
    },
  ],
  test: { include: ["src/**/*.test.ts", "shared/**/*.test.ts"], environment: "node" },
});
