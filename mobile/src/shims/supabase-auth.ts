// Stand-in for the web's lib/supabase/auth (shared/rules.js). Typed like the real ones, so web files still type-check.
import type { SupabaseClient, User } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";
import { onlyOnTheServer } from "./refuse";

export const getAuthedUser = onlyOnTheServer("getAuthedUser") as () => Promise<User | null>;
export const requirePageUser = onlyOnTheServer("requirePageUser") as () => Promise<User>;
export const requireUser = onlyOnTheServer("requireUser") as () => Promise<{ supabase: SupabaseClient<Database>; userId: string }>;
export const getProfile = onlyOnTheServer("getProfile") as () => Promise<Database["public"]["Tables"]["profiles"]["Row"] | null>;
