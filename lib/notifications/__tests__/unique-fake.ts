import type { FakeDb } from "@/lib/reader/server/__tests__/fake-db";

/** FakeDb has no unique rules: make `table` refuse a second insert with the same `cols` the way the database does (error code 23505). */
export function enforceUnique(db: FakeDb, table: string, cols: string[]) {
  const real = db.from.bind(db);
  db.from = ((t: string) => {
    const q = real(t) as unknown as { insert: (r: Record<string, unknown>) => unknown };
    if (t === table) {
      const insert = q.insert.bind(q);
      q.insert = (r: Record<string, unknown>) =>
        (db.tables[table] ?? []).some((x) => cols.every((c) => x[c] === r[c])) ? Promise.resolve({ error: { code: "23505", message: "duplicate key value violates unique constraint" } }) : insert(r);
    }
    return q;
  }) as typeof db.from;
}
