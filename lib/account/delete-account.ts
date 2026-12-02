/**
 * Deleting your own account and everything in it. This file holds the ORDER of the steps and the words shown to the person; every
 * step that needs the server key is behind `AccountServerOps` (lib/account/delete-account-server.ts), which is bound to ONE person's
 * id when it is made. Nothing in here knows or accepts an id: who is being deleted was decided by the session before this runs.
 *
 * THE ORDER (each step only runs if the one before it worked; every refusal before the purge leaves the account exactly as it was):
 *   1. the typed confirmation and the password are present                        (nothing is touched)
 *   2. one of a limited number of tries is used up                                 (a fixed window, per person)
 *   3. the CURRENT password is checked against the auth service                    (a wrong one stops here)
 *   4. the list of files to clean up is SAVED (every file in the person's folder)  (it must outlive the account)
 *   5. open AI jobs are stopped, the person's other sessions are ended
 *   6. the account and its data are purged (one database transaction: all or nothing)
 *   7. the account is confirmed GONE; only then is it reported as deleted
 *   8. the files are removed; any that fail stay on the list for the drain (the account is gone either way)
 * Trying again after any failure is safe: the file list never holds a path twice and the purge is all or nothing.
 */

export const DELETE_CONFIRMATION_PHRASE = "DELETE MY ACCOUNT";
/** Password tries per person per window. A try counts whether or not the password is right. */
export const DELETE_TRIES_LIMIT = 5;
export const DELETE_TRIES_WINDOW_SECONDS = 15 * 60;

export const DELETE_MESSAGES = {
  confirmationWrong: `Type ${DELETE_CONFIRMATION_PHRASE} exactly to confirm.`,
  passwordMissing: "Enter your current password.",
  noEmail: "This account has no email address to check a password against, so it can't be deleted here.",
  tooManyTries: "Too many tries. Wait a few minutes and try again.",
  limiterDown: "We couldn't check how many tries you have left. Nothing was deleted. Try again in a moment.",
  passwordWrong: "That password isn't right. Nothing was deleted.",
  passwordCheckDown: "We couldn't check your password right now. Nothing was deleted. Try again in a moment.",
  listFailed: "We couldn't get your files ready for removal. Nothing was deleted. Try again.",
  jobsFailed: "We couldn't stop your running tasks. Nothing was deleted. Try again.",
  purgeFailed: "We couldn't finish deleting your account. Nothing is lost that you did not ask to lose, and you can try again.",
  notConfirmed: "We couldn't confirm that your account is gone. Check by signing in; if it still works, try again.",
} as const;

export interface AccountServerOps {
  /** Uses up one try; false = no tries left (with how long to wait). Throws when the counter cannot be reached (the caller then refuses). */
  consumeTry(): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }>;
  /** Saves every file of the person on the clean-up list (idempotent). Throws on any failure. */
  saveCleanupList(): Promise<void>;
  /** Cancels open agent jobs and removes ingestion jobs. Throws on any failure. */
  stopOpenJobs(): Promise<void>;
  /** Purges the account and its data in one transaction. Throws on any failure. */
  purge(): Promise<void>;
  /** True only when the auth service says there is no such account any more. */
  isGone(): Promise<boolean>;
  /** Removes the files on the list and clears what was removed; returns how many are still on the list. Never throws. */
  removeFiles(): Promise<{ remaining: number | null }>;
  /** Forgets the try counter of this person (it holds their id). Never throws. */
  forgetTries(): Promise<void>;
}

export interface DeleteAccountDeps {
  /** Checks the CURRENT password of the signed-in person (true only for the right one). Throws when the auth service cannot be asked. */
  verifyPassword(email: string, password: string): Promise<boolean>;
  /** Ends the person's sessions on other devices. Never throws. */
  endOtherSessions(): Promise<void>;
  ops: AccountServerOps;
  log?: (message: string) => void;
}

/** `filesLeft`: files still on the clean-up list after the account is gone (null = could not be counted); they are retried by the drain. */
export type DeleteAccountResult = { ok: true; filesLeft: number | null } | { ok: false; message: string };

/** The text as the person typed it, compared without caring about capitals or extra spaces. */
export function confirmationMatches(value: unknown): boolean {
  return typeof value === "string" && value.trim().replace(/\s+/g, " ").toUpperCase() === DELETE_CONFIRMATION_PHRASE;
}

export async function deleteOwnAccount(
  person: { email: string | null },
  input: { password: unknown; confirmation: unknown },
  deps: DeleteAccountDeps,
): Promise<DeleteAccountResult> {
  const log = deps.log ?? ((m: string) => console.error(m));
  const fail = (message: string): DeleteAccountResult => ({ ok: false, message });

  // 1. nothing is touched until the person has typed the confirmation and a password
  if (!confirmationMatches(input.confirmation)) return fail(DELETE_MESSAGES.confirmationWrong);
  const password = typeof input.password === "string" ? input.password : "";
  if (password.length === 0 || password.length > 1024) return fail(DELETE_MESSAGES.passwordMissing);
  if (!person.email) return fail(DELETE_MESSAGES.noEmail);

  // 2. a limited number of tries, counted BEFORE the password is checked (a refusal here costs nothing else)
  try {
    const permit = await deps.ops.consumeTry();
    if (!permit.allowed) return fail(DELETE_MESSAGES.tooManyTries);
  } catch (e) {
    log(`[delete-account] try counter unavailable: ${describe(e)}`);
    return fail(DELETE_MESSAGES.limiterDown);
  }

  // 3. the CURRENT password, checked by the auth service
  let passwordRight: boolean;
  try {
    passwordRight = await deps.verifyPassword(person.email, password);
  } catch (e) {
    log(`[delete-account] password check unavailable: ${describe(e)}`);
    return fail(DELETE_MESSAGES.passwordCheckDown);
  }
  if (!passwordRight) return fail(DELETE_MESSAGES.passwordWrong);

  // 4. the clean-up list first: it must be saved BEFORE the account goes, and it survives the account
  try {
    await deps.ops.saveCleanupList();
  } catch (e) {
    log(`[delete-account] saving the file list failed: ${describe(e)}`);
    return fail(DELETE_MESSAGES.listFailed);
  }

  // 5. stop what is running for this person, and end their other sessions
  try {
    await deps.ops.stopOpenJobs();
  } catch (e) {
    log(`[delete-account] stopping open jobs failed: ${describe(e)}`);
    return fail(DELETE_MESSAGES.jobsFailed);
  }
  await deps.endOtherSessions();

  // 6. the purge: the account and all its data, or nothing
  try {
    await deps.ops.purge();
  } catch (e) {
    log(`[delete-account] purge failed: ${describe(e)}`);
    return fail(DELETE_MESSAGES.purgeFailed);
  }

  // 7. success is reported only when the auth service itself says the account is gone
  let gone = false;
  try {
    gone = await deps.ops.isGone();
  } catch (e) {
    log(`[delete-account] could not confirm the account is gone: ${describe(e)}`);
  }
  if (!gone) return fail(DELETE_MESSAGES.notConfirmed);

  // 8. the account is gone; the files follow (what fails stays on the list for the drain), and the try counter is forgotten
  const files = await deps.ops.removeFiles();
  await deps.ops.forgetTries();
  return { ok: true, filesLeft: files.remaining };
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
