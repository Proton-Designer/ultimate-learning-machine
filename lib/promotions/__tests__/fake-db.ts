import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/** What one query looked like when it ran: the table, whether it read or wrote, every filter, and the row written. */
export interface Query {
  table: string;
  op: "select" | "insert";
  filters: [method: string, column: string, value: unknown][];
  row?: Record<string, unknown>;
  select?: string;
}
type Answer = { data: unknown; error: unknown };

/** A chain that records every call and answers with what the test says for that table (read or write). */
export function fakeDb(answer: (q: Query) => Answer) {
  const queries: Query[] = [];
  function from(table: string) {
    const q: Query = { table, op: "select", filters: [] };
    const chain: Record<string, unknown> = {};
    const run = () => {
      queries.push(q);
      return Promise.resolve(answer(q));
    };
    for (const m of ["eq", "is", "in", "lte", "gte", "neq"]) {
      chain[m] = (column: string, value: unknown) => {
        q.filters.push([m, column, value]);
        return chain;
      };
    }
    chain.select = (cols?: string) => {
      q.select = cols;
      return chain;
    };
    chain.order = (column: string, options?: { ascending?: boolean }) => {
      q.filters.push(["order", column, options?.ascending !== false]);
      return chain;
    };
    chain.range = (from: number, to: number) => {
      q.filters.push(["range", String(from), to]);
      return chain;
    };
    chain.limit = () => chain;
    chain.insert = (row: Record<string, unknown>) => {
      q.op = "insert";
      q.row = row;
      return chain;
    };
    chain.maybeSingle = run;
    chain.single = run;
    chain.then = (resolve: (v: Answer) => unknown, reject: (e: unknown) => unknown) => run().then(resolve, reject);
    return chain;
  }
  return { db: { from } as unknown as SupabaseClient<Database>, queries };
}

export const USER = "11111111-1111-4111-8111-111111111111";
export const LESSON = "22222222-2222-4222-8222-222222222222";
export const PROMOTION = "33333333-3333-4333-8333-333333333333";
export const BOOK = "44444444-4444-4444-8444-444444444444";
