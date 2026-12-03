import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getDomain, listDomains, REGISTRY } from "../registry";
import type { RunMcpToolOutcome } from "../tool-wrapper";
import { ToolInputError } from "../tool-input-error";
import { localDateString } from "@/lib/date-utils";

/**
 * `list_capabilities`: what this connector can show, for this person. With no argument: today (the person's own local date, time zone
 * and time) and the domains with their entity names. With a domain: each entity's fields, filters and limits. Nothing here is read from
 * the person's rows except their time zone (their own profile row).
 */
export interface ListCapabilitiesContext {
  userClient: SupabaseClient;
  userId: string;
  now: Date;
}

export function resolveListCapabilitiesOperation(domain: string | undefined): string {
  return domain ? `discovery.${domain}.list_capabilities` : "discovery.list_capabilities";
}

async function timezoneOf(supabase: SupabaseClient, userId: string): Promise<string> {
  const { data } = await supabase.from("profiles").select("timezone").eq("user_id", userId).maybeSingle();
  const tz = (data as { timezone?: unknown } | null)?.timezone;
  if (typeof tz === "string" && tz) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    } catch {
      /* an invalid name falls back to UTC */
    }
  }
  return "UTC";
}

function localTime(now: Date, timezone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
}

export async function listCapabilitiesTool(domain: string | undefined, ctx: ListCapabilitiesContext): Promise<RunMcpToolOutcome> {
  if (domain !== undefined) {
    const def = getDomain(domain);
    if (!def) throw new ToolInputError(`Unknown domain "${domain}". Call list_capabilities() for the valid set: ${Object.keys(REGISTRY).join(", ")}.`);
    const entities = Object.values(def.entities).map((e) => ({
      entity: e.entity,
      description: e.description,
      fields: e.fullColumns,
      summary_fields: e.summaryColumns,
      filterable_fields: e.filterableColumns,
      range_filterable_fields: e.rangeFilterableColumns ?? [],
      requires_filter: e.requiredFilter ?? null,
      max_rows_per_page: Math.min(20, e.maxPageSize ?? 20),
    }));
    const payload = { domain: def.domain, description: def.description, entities };
    return { result: { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload }, summary: `described ${entities.length} entities of ${def.domain}` };
  }

  const timezone = await timezoneOf(ctx.userClient, ctx.userId);
  const payload = {
    today: { local_date: localDateString(ctx.now, timezone), timezone, local_time: localTime(ctx.now, timezone) },
    domains: listDomains().map((d) => ({ ...d, entities: Object.keys(REGISTRY[d.domain].entities) })),
  };
  return { result: { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: payload }, summary: "returned the account map" };
}
