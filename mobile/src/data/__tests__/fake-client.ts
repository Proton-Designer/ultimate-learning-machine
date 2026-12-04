// A made-up stand-in for the Supabase client: rows in memory, enough of the query builder for the phone's reads and writes. No network.
import type { Client } from "../client";

type Row = Record<string, unknown>;
export interface Call {
  table: string;
  action: "select" | "insert" | "update" | "upsert" | "delete" | "rpc";
  columns?: string;
  eq: Record<string, unknown>;
  value?: unknown;
}

export function fakeClient(tables: Record<string, Row[]> = {}, options: { fail?: string[]; rpc?: Record<string, (args: Row) => { data?: unknown; error?: unknown }> } = {}) {
  const calls: Call[] = [];
  const failing = new Set(options.fail ?? []);
  const from = (table: string) => {
    const call: Call = { table, action: "select", eq: {} };
    let filters: ((r: Row) => boolean)[] = [];
    let span: [number, number] | null = null;
    let one = false;
    const run = () => {
      calls.push(call);
      if (failing.has(table)) return { data: null, error: { code: "XX000", message: "made-up failure" }, count: null };
      const all = (tables[table] ??= []);
      const hit = all.filter((r) => filters.every((f) => f(r)));
      if (call.action === "delete") tables[table] = all.filter((r) => !hit.includes(r));
      if (call.action === "update") hit.forEach((r) => Object.assign(r, call.value as Row));
      if (call.action === "insert" || (call.action === "upsert" && hit.length === 0)) all.push({ ...(call.value as Row) });
      const rows = span ? hit.slice(span[0], span[1] + 1) : hit;
      return { data: one ? (rows[0] ?? null) : rows, error: null, count: hit.length };
    };
    const builder: Record<string, unknown> = {
      select: (columns: string) => ((call.columns = columns), builder),
      eq: (column: string, value: unknown) => ((call.eq[column] = value), filters.push((r) => r[column] === undefined || r[column] === value), builder),
      in: (column: string, values: unknown[]) => (filters.push((r) => values.includes(r[column])), builder),
      is: (column: string, value: unknown) => (filters.push((r) => (r[column] ?? null) === value), builder),
      not: (column: string) => (filters.push((r) => (r[column] ?? null) !== null), builder),
      like: () => builder,
      order: () => builder,
      limit: () => builder,
      returns: () => builder,
      range: (a: number, b: number) => ((span = [a, b]), builder),
      maybeSingle: () => ((one = true), builder),
      single: () => ((one = true), builder),
      insert: (value: unknown) => ((call.action = "insert"), (call.value = value), builder),
      update: (value: unknown) => ((call.action = "update"), (call.value = value), builder),
      upsert: (value: unknown) => ((call.action = "upsert"), (call.value = value), builder),
      delete: () => ((call.action = "delete"), builder),
      then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  };
  const rpc = async (name: string, args: Row) => {
    calls.push({ table: name, action: "rpc", eq: {}, value: args });
    if (failing.has(name)) return { data: null, error: { code: "XX000", message: "made-up failure" } };
    return { data: null, error: null, ...options.rpc?.[name]?.(args) };
  };
  return { client: { from, rpc } as unknown as Client, calls, tables };
}
