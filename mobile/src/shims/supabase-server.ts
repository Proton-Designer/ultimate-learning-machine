// The web's server client, on the phone: the app's own Supabase client with the signed-in person's session (row rules apply).
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase";
import type { Database } from "@/lib/supabase/database.types";

export const phoneClient = () => supabase as unknown as SupabaseClient<Database>;

export const createClient = async (): Promise<SupabaseClient<Database>> => phoneClient();
