// Stand-in for the web's lib/supabase/server (shared/rules.js).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { onlyOnTheServer } from "./refuse";

export const createClient = onlyOnTheServer("createClient") as () => Promise<SupabaseClient<Database>>;
