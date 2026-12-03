"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/auth";
import { endAllConnections, endConnection, listConnections, serviceForConnections, type ConnectionView, type EndResult } from "@/lib/mcp/connections";

/**
 * The Settings screen's three actions for "Connected AI apps". Every one reads WHO from the session first (a signed-out call throws before
 * anything is read) and hands only that id on; no action takes a person id, and ending takes only the id of the connection to end, which
 * is checked against the person's own rows (lib/mcp/connections.ts).
 */

export type ConnectionsState = { ok: true; connections: ConnectionView[] } | { ok: false };

export async function getMyConnections(): Promise<ConnectionsState> {
  const { supabase, userId } = await requireUser();
  return listConnections({ person: supabase, service: serviceForConnections(), userId });
}

export async function endMyConnection(connectionId: string): Promise<EndResult> {
  const { supabase, userId } = await requireUser();
  const result = await endConnection({ person: supabase, service: serviceForConnections(), userId }, connectionId);
  revalidatePath("/settings");
  return result;
}

export async function endAllMyConnections(): Promise<EndResult> {
  const { supabase, userId } = await requireUser();
  const result = await endAllConnections({ person: supabase, service: serviceForConnections(), userId });
  revalidatePath("/settings");
  return result;
}
