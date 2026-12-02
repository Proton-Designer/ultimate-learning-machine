// @vitest-environment node
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REGISTRY, getDomain, getEntity, listDomains, type EntityDef } from "../registry";

/**
 * The registry is checked against the REAL first database file: every table and column it names exists, every table has a person
 * column, and nothing private can be reached. A column renamed in the schema, or a private column added to a list, fails here.
 */
const SCHEMA = fs.readFileSync(path.resolve(__dirname, "../../../supabase/migrations/20261202000000_ulm_schema.sql"), "utf8");

function tableColumns(table: string): string[] {
  const m = new RegExp(`CREATE TABLE public\\.${table} \\(([\\s\\S]*?)\\n\\);`).exec(SCHEMA);
  if (!m) throw new Error(`table ${table} not found in the schema file`);
  return m[1].split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("CONSTRAINT") && !l.startsWith("--")).map((l) => l.split(/\s+/)[0]);
}

const ENTITIES: EntityDef[] = Object.values(REGISTRY).flatMap((d) => Object.values(d.entities));

/** Columns that must never be reachable: files, embeddings, keys, typed answers, queued input/results, other people's tokens. */
const PRIVATE_COLUMNS = ["file_path", "embedding", "encrypted_key", "answered_text", "ai_feedback", "input", "result", "user_id", "token_hash", "claimed_by", "error_message", "dedupe_key", "response", "attempt_text"];

describe("the read registry matches the real schema", () => {
  it.each(ENTITIES.map((e) => [`${e.entity} (${e.table})`, e] as const))("%s: every column it names exists, and the table is the person's own", (_n, e) => {
    const cols = new Set(tableColumns(e.table));
    expect(cols.has("user_id"), `${e.table} has no user_id`).toBe(true);
    for (const c of [e.idColumn, ...(e.updatedAtColumn ? [e.updatedAtColumn] : []), ...e.summaryColumns, ...e.fullColumns, ...e.filterableColumns, ...(e.rangeFilterableColumns ?? []), ...e.orderBy.map((o) => o.column), ...Object.keys(e.truncateColumns ?? {})]) {
      expect(cols.has(c), `${e.table}.${c} is not in the schema file`).toBe(true);
    }
  });

  it.each(ENTITIES.map((e) => [e.entity, e] as const))("%s: summary columns are inside the full columns, filters inside the full columns, truncation only on listed columns", (_n, e) => {
    const full = new Set(e.fullColumns);
    for (const c of e.summaryColumns) expect(full.has(c), `summary ${c}`).toBe(true);
    for (const c of [...e.filterableColumns, ...(e.rangeFilterableColumns ?? [])]) expect(full.has(c), `filter ${c}`).toBe(true);
    for (const c of Object.keys(e.truncateColumns ?? {})) expect(full.has(c), `truncate ${c}`).toBe(true);
  });

  it.each(ENTITIES.map((e) => [e.entity, e] as const))("%s: no private column is reachable", (_n, e) => {
    for (const c of [...e.summaryColumns, ...e.fullColumns, ...e.filterableColumns]) expect(PRIVATE_COLUMNS, `${e.entity}.${c}`).not.toContain(c);
  });

  it("only self_mastery and agent exist: no school, question_review, day_connection or other Life OS part", () => {
    expect(Object.keys(REGISTRY).sort()).toEqual(["agent", "self_mastery"]);
    const everything = JSON.stringify(REGISTRY);
    for (const word of ["school", "question_review", "day_connection", "deen", "fitness", "kill_list", "widget", "life area", "lifeos"]) expect(everything.toLowerCase()).not.toContain(word);
  });

  it("every entity belonging to a book says how a hidden book is kept out (never silent)", () => {
    for (const e of ENTITIES) {
      expect(["self", "path", "none"], e.entity).toContain(e.bookGuard.kind);
      const cols = new Set(tableColumns(e.table));
      if (cols.has("book_id") && e.table !== "books") expect(e.bookGuard.kind, `${e.entity} has book_id but no guard`).toBe("path");
      if (e.bookGuard.kind === "self") expect(cols.has("deleted_at"), `${e.table} has no deleted_at`).toBe(true);
      if (e.bookGuard.kind === "none") expect(e.bookGuard.reason.length).toBeGreaterThan(10);
    }
    // the ones that reach their book through a lesson or a promotion
    expect(getEntity("self_mastery", "lesson_promotion")!.bookGuard).toMatchObject({ kind: "path", filter: "lesson_promotions.lessons.books.deleted_at" });
    expect(getEntity("self_mastery", "lesson_verdict")!.bookGuard).toMatchObject({ kind: "path", filter: "lesson_promotions.lessons.books.deleted_at" });
    expect(getEntity("self_mastery", "book")!.bookGuard).toEqual({ kind: "self" });
  });

  it("the book's own text and sections can only be read inside one book, and text comes in small pages", () => {
    expect(getEntity("self_mastery", "source_chunk")).toMatchObject({ requiredFilter: "book_id", maxPageSize: 5 });
    expect(getEntity("self_mastery", "book_section")).toMatchObject({ requiredFilter: "book_id" });
    expect(getEntity("self_mastery", "source_chunk")!.truncateColumns!.text).toBeLessThanOrEqual(4000);
  });

  it("descriptions are short, plain and free of internals (they go into an AI's context)", () => {
    for (const d of Object.values(REGISTRY)) {
      expect(d.description.length).toBeLessThanOrEqual(300);
      for (const e of Object.values(d.entities)) {
        expect(e.description.length, e.entity).toBeLessThanOrEqual(320);
        expect(e.description, e.entity).not.toMatch(/migration|\.sql|\.ts\b|lib\/|public\./i);
      }
    }
  });

  it("lookups use own properties only (no prototype names)", () => {
    for (const bad of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(getDomain(bad)).toBeNull();
      expect(getEntity("self_mastery", bad)).toBeNull();
    }
    expect(listDomains().map((d) => d.domain).sort()).toEqual(["agent", "self_mastery"]);
  });
});
