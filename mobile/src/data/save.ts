// The web's one way of saving (a call that gets no answer ends, a failure is told in plain words), asking the phone's own session who is signed in.
import { runSave, type RunSaveOptions, type SaveFailure, type SaveOutcome } from "@/lib/client/run-save";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { supabase } from "@/lib/supabase";

export { SLOW_SAVE_TIMEOUT_MS };
export type { SaveFailure, SaveOutcome };

export const isSignedIn = async () => Boolean((await supabase.auth.getSession()).data.session);

export function save<T>(action: () => Promise<T>, options: RunSaveOptions<T> = {}) {
  return runSave(action, { isSignedIn, ...options });
}
