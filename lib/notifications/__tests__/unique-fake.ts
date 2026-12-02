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

/**
 * Makes the FakeDb behave like the real service in two ways the app has to live with: an answer is cut at `maxRows` (the service's default
 * is 1000) and a long `.in(...)` list is a problem (the list sits in the request address). Returns what it saw so a test can assert on it.
 */
export function postgrestLike(db: FakeDb, opts: { maxRows?: number } = {}): { longestIn: number } {
  const maxRows = opts.maxRows ?? 1000;
  const seen = { longestIn: 0 };
  const real = db.from.bind(db);
  db.from = ((t: string) => {
    const q = real(t) as unknown as { in: (c: string, v: unknown[]) => unknown; then: (ok?: (v: { data: unknown; error: unknown }) => unknown, bad?: (e: unknown) => unknown) => unknown };
    const inFn = q.in.bind(q);
    q.in = (c: string, v: unknown[]) => {
      seen.longestIn = Math.max(seen.longestIn, v.length);
      return inFn(c, v);
    };
    const thenFn = q.then.bind(q);
    q.then = (ok, bad) =>
      thenFn((res) => {
        const cut = Array.isArray(res.data) && res.data.length > maxRows ? { ...res, data: res.data.slice(0, maxRows) } : res;
        return ok ? ok(cut) : cut;
      }, bad);
    return q;
  }) as typeof db.from;
  return seen;
}
