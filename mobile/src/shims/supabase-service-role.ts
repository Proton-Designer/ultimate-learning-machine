// Stand-in for the web's lib/supabase/service-role (shared/rules.js). The phone never holds the server's key.
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { onlyOnTheServer } from "./refuse";

export const createServiceRoleClient = onlyOnTheServer("createServiceRoleClient") as () => SupabaseClient<Database>;
export const serviceRoleConfigured = (): boolean => false;
