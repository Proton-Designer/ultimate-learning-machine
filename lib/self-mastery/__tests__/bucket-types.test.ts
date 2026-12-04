// @vitest-environment node
// Real storage refuses a file whose type its bucket doesn't list; the local stand-ins take anything, so the types are pinned here.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { mimeForExtension as readerType, sourceExtension } from "@/lib/reader/server/paths";
import { BOOKS_BUCKET_TYPES } from "../bucket-types";
import { ALL_SOURCE_EXTENSIONS, LESSON_SOURCES, mimeForExtension as bookType } from "../upload-sources";

/** The list the first database file gives a bucket it creates. */
function schemaTypes(): string[] {
  const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/20261202000000_ulm_schema.sql"), "utf8");
  const list = /insert into storage\.buckets \(id, name, public, file_size_limit, allowed_mime_types\)\s*values \('books'[^[]*array\[([^\]]+)\]/.exec(sql)![1]!;
  return [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
}

describe("what is sent to the books bucket", () => {
  const readerNames = ["a.pdf", "a.epub", "a.txt", "a.text", "a.md", "a.markdown", "a.mdown", "a.html", "a.htm", "a.xhtml"];

  it("every type the server names for a file is one the real bucket takes", () => {
    for (const name of readerNames) expect(BOOKS_BUCKET_TYPES, name).toContain(readerType(sourceExtension(name)!));
    for (const ext of ALL_SOURCE_EXTENSIONS) expect(BOOKS_BUCKET_TYPES, ext).toContain(bookType(ext));
    for (const kind of Object.values(LESSON_SOURCES)) expect(BOOKS_BUCKET_TYPES, kind.ext).toContain(kind.mimeTypes[0]);
  });

  it("a bucket the first database file creates takes all of them too", () => {
    for (const type of BOOKS_BUCKET_TYPES) expect(schemaTypes()).toContain(type);
  });

  it("the local stand-in refuses what the real bucket refuses", () => {
    const list = /const BOOK_TYPES = \[([^\]]+)\]/.exec(readFileSync(path.join(process.cwd(), "scripts/local-stack/gateway.mjs"), "utf8"))![1]!;
    expect([...list.matchAll(/"([^"]+)"/g)].map((m) => m[1])).toEqual([...BOOKS_BUCKET_TYPES]);
  });

  it("only these places put files into storage; a new one must name an allowed type and be listed here", () => {
    const found: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(path.join(process.cwd(), dir), { withFileTypes: true })) {
        const at = `${dir}/${entry.name}`;
        if (entry.isDirectory()) {
          if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(at);
        } else if (/\.tsx?$/.test(entry.name) && /\.(upload|uploadToSignedUrl|update)\(\s*[\w.]*[Pp]ath\b/.test(readFileSync(at, "utf8"))) found.push(at);
      }
    };
    for (const dir of ["app", "components", "lib"]) walk(dir);
    expect(found.sort()).toEqual(["components/reader/import-reader-dialog.tsx", "components/upload/upload-book-dialog.tsx", "lib/reader/server/core.ts"]);
  });
});
