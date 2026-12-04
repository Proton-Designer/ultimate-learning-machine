// Stand-in for the web's lib/supabase/client (shared/rules.js): a web helper that asks for "the browser's client" gets the phone's signed-in one.
import { supabase } from "@/lib/supabase";

export const createClient = () => supabase;
