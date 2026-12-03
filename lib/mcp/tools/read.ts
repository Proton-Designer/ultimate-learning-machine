import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDomain, getEntity, type EntityDef } from "../registry";
import type { RunMcpToolOutcome } from "../tool-wrapper";
import { ToolInputError, ToolNotFoundError } from "../tool-input-error";

/**
 * `read`: one entity at a time, a page of rows or one row by id, as the person (the database session is theirs, and every query also
 * names their id). What comes out is limited three ways:
 *  - columns: only the registry's lists (lib/mcp/registry.ts);
 *  - hidden books: a row that belongs to a hidden book is joined to its book and left out (the registry's `bookGuard`);
 *  - size: a page is at most 20 rows (5 for book text), each long text is cut, and the whole answer is cut to MAX_ANSWER_CHARS.
 */
export type ReadDetail = "ids" | "summary" | "full";
const PAGE_SIZE = 20;
/** The whole answer, as text, never exceeds this: rows are dropped from the end (and has_more says so) until it fits. */
export const MAX_ANSWER_CHARS = 60_000;

export type ReadRange = { gte?: string | number; lte?: string | number };

export interface ReadArgs {
  domain: string;
  entity: string;
  id?: string;
  filter?: Record<string, string | number | boolean | ReadRange>;
  detail?: ReadDetail;
  fields?: string[];
  cursor?: string;
  limit?: number;
}

function isRangeValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseRange(col: string, value: Record<string, unknown>): ReadRange {
  const keys = Object.keys(value);
  const scalar = (v: unknown) => typeof v === "string" || typeof v === "number";
  if (keys.length === 0 || keys.some((k) => k !== "gte" && k !== "lte") || keys.some((k) => !scalar(value[k]))) {
    throw new ToolInputError(`filter.${col} range must be { gte?, lte? } with at least one string or number bound.`);
  }
  return value as ReadRange;
}

function pageLimit(def: EntityDef): number {
  return Math.min(PAGE_SIZE, def.maxPageSize ?? PAGE_SIZE);
}

function resolvePageSize(def: EntityDef, args: ReadArgs): number {
  const max = pageLimit(def);
  if (args.limit === undefined) return max;
  if (typeof args.limit !== "number" || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > max) {
    throw new ToolInputError(`limit must be an integer from 1 to ${max}. Got: ${JSON.stringify(args.limit)}.`);
  }
  return args.limit;
}

function resolveEntity(domain: string, entity: string): EntityDef {
  const domainDef = getDomain(domain);
  if (!domainDef) throw new ToolInputError(`Unknown domain "${domain}". Call list_capabilities() for the valid set.`);
  const entityDef = getEntity(domain, entity);
  if (!entityDef) {
    throw new ToolInputError(`Unknown entity "${entity}" for domain "${domain}". Known entities: ${Object.keys(domainDef.entities).join(", ")}. Call list_capabilities("${domain}") for the valid set.`);
  }
  return entityDef;
}

function resolveColumns(def: EntityDef, detail: ReadDetail, fields?: string[]): string[] {
  if (detail === "ids") return []; // the floor: id and updated_at only; `fields` does not widen it
  const base = detail === "summary" ? def.summaryColumns : def.fullColumns;
  if (!fields || fields.length === 0) return base;
  const maximal = new Set(def.fullColumns);
  const invalid = fields.filter((f) => !maximal.has(f));
  if (invalid.length > 0) {
    throw new ToolInputError(`Field(s) not available for entity "${def.entity}": ${invalid.join(", ")}. Available: ${def.fullColumns.join(", ")}.`);
  }
  return fields;
}

function selectClause(def: EntityDef, columns: string[]): string {
  const own = Array.from(new Set<string>([def.idColumn, ...(def.updatedAtColumn ? [def.updatedAtColumn] : []), ...columns])).join(", ");
  return def.bookGuard.kind === "path" ? `${own}, ${def.bookGuard.embed}` : own;
}

/** Leave out the rows of hidden books (the registry says how this entity reaches its book). */
function applyBookGuard<Q extends { is(column: string, value: null): Q }>(query: Q, def: EntityDef): Q {
  switch (def.bookGuard.kind) {
    case "self":
      return query.is("deleted_at", null);
    case "path":
      return query.is(def.bookGuard.filter, null);
    case "none":
      return query;
  }
}

function applyTruncation(def: EntityDef, col: string, value: unknown): unknown {
  const max = def.truncateColumns?.[col];
  if (!max || typeof value !== "string" || value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

function toItem(def: EntityDef, row: Record<string, unknown>, columns: string[]): Record<string, unknown> {
  const item: Record<string, unknown> = { id: row[def.idColumn], updated_at: def.updatedAtColumn ? (row[def.updatedAtColumn] ?? null) : null };
  for (const col of columns) {
    if (col !== def.idColumn && col !== def.updatedAtColumn) item[col] = applyTruncation(def, col, row[col]);
  }
  return item;
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0;
  const n = Number.parseInt(Buffer.from(cursor, "base64url").toString("utf8"), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function encodeCursor(offset: number): string {
  return Buffer.from(String(offset), "utf8").toString("base64url");
}

export function resolveReadOperation(args: ReadArgs): string {
  return `${args.domain}.${args.entity}.read`;
}

export async function readTool(supabase: SupabaseClient, userId: string, args: ReadArgs): Promise<RunMcpToolOutcome> {
  const def = resolveEntity(args.domain, args.entity);
  const pageSize = resolvePageSize(def, args);
  const detail: ReadDetail = args.detail ?? "summary";
  if (detail !== "ids" && detail !== "summary" && detail !== "full") {
    throw new ToolInputError(`Invalid detail "${detail}". Must be one of: ids, summary, full.`);
  }
  const columns = resolveColumns(def, detail, args.fields);
  const select = selectClause(def, columns);

  if (args.id) {
    let idQuery = supabase.from(def.table).select(select).eq(def.idColumn, args.id).eq("user_id", userId);
    idQuery = applyBookGuard(idQuery, def);
    const { data, error } = await idQuery.maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw new ToolNotFoundError(`No ${def.entity} found with id "${args.id}".`);
    const item = toItem(def, data as unknown as Record<string, unknown>, columns);
    const text = JSON.stringify(item);
    if (text.length > MAX_ANSWER_CHARS) throw new ToolInputError(`That ${def.entity} is too large to return whole. Ask for fewer fields (fields: [...]) or detail "summary".`);
    return { result: { content: [{ type: "text", text }], structuredContent: item }, summary: `returned 1 ${def.entity} by id` };
  }

  if (def.requiredFilter) {
    const required = args.filter?.[def.requiredFilter];
    if (typeof required !== "string" || !required) {
      throw new ToolInputError(`Entity "${def.entity}" is always read inside one parent: pass filter.${def.requiredFilter}. It is never returned as an unscoped list.`);
    }
  }

  let query = supabase.from(def.table).select(select, { count: "exact" }).eq("user_id", userId);
  query = applyBookGuard(query, def);
  if (args.filter) {
    for (const [col, value] of Object.entries(args.filter)) {
      if (isRangeValue(value)) {
        const allowed = def.rangeFilterableColumns ?? [];
        if (!allowed.includes(col)) throw new ToolInputError(`"${col}" can't be range-filtered on entity "${def.entity}". Range-filterable: ${allowed.join(", ") || "(none)"}.`);
        const range = parseRange(col, value);
        if (range.gte !== undefined) query = query.gte(col, range.gte);
        if (range.lte !== undefined) query = query.lte(col, range.lte);
        continue;
      }
      if (!def.filterableColumns.includes(col)) {
        throw new ToolInputError(`Field "${col}" is not filterable on entity "${def.entity}". Filterable: ${def.filterableColumns.join(", ")}.`);
      }
      query = query.eq(col, value);
    }
  }
  for (const { column, ascending } of def.orderBy) query = query.order(column, { ascending });

  const offset = decodeCursor(args.cursor);
  const { data, error, count } = await query.range(offset, offset + pageSize - 1);
  if (error) throw new Error(error.message);

  const rows = data ?? [];
  let items = rows.map((row) => toItem(def, row as unknown as Record<string, unknown>, columns));
  const build = (list: Record<string, unknown>[]) => {
    const nextOffset = offset + list.length;
    const hasMore = count !== null ? nextOffset < count : list.length === pageSize;
    return { items: list, has_more: hasMore, cursor: hasMore ? encodeCursor(nextOffset) : null, total: count ?? null };
  };
  let payload = build(items);
  let text = JSON.stringify(payload);
  // the answer-size limit: drop rows from the end until it fits (the cursor then continues from the last row returned)
  while (text.length > MAX_ANSWER_CHARS && items.length > 1) {
    items = items.slice(0, Math.max(1, Math.floor(items.length / 2)));
    payload = build(items);
    text = JSON.stringify(payload);
  }
  if (text.length > MAX_ANSWER_CHARS) throw new ToolInputError(`One ${def.entity} is too large to return. Ask for fewer fields (fields: [...]) or detail "summary".`);

  return {
    result: { content: [{ type: "text", text }], structuredContent: payload },
    summary: `returned ${items.length} ${def.entity}(s)${payload.has_more ? ", more available" : ""}`,
  };
}
