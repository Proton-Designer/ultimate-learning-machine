import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { AppState } from "react-native";

import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";

// The user's own session, like the web: every read and write goes through the same row rules (own rows only).
export const supabase = createClient(SUPABASE_URL || "http://missing.invalid", SUPABASE_ANON_KEY || "missing", {
  auth: { storage: AsyncStorage, autoRefreshToken: true, persistSession: true, detectSessionInUrl: false },
});

// Refresh the sign-in only while the app is on screen (Supabase's advice for React Native).
AppState.addEventListener("change", (state) => {
  if (state === "active") void supabase.auth.startAutoRefresh();
  else void supabase.auth.stopAutoRefresh();
});
