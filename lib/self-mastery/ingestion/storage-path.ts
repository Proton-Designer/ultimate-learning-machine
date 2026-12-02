/**
 * A stored book file may only be opened, signed or removed by server code when its path sits inside its OWNER's folder:
 * `<owner user id>/<file>`. The database has the same rule as a constraint on books.file_path; this is the second wall, in the
 * code that touches Storage with the service key (which bypasses Storage's own per-folder policies).
 *
 * Refused: another user's folder, a leading slash, any "." or ".." segment (also percent-encoded), empty segments (a//b),
 * backslashes, control characters, a path with nothing after the folder, and anything very long.
 */
const MAX_PATH_LENGTH = 1024;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export function isOwnedStoragePath(ownerUserId: string, path: unknown): path is string {
  if (typeof ownerUserId !== "string" || ownerUserId.length === 0 || ownerUserId.includes("/")) return false;
  if (typeof path !== "string" || path.length === 0 || path.length > MAX_PATH_LENGTH) return false;
  if (CONTROL_CHARS.test(path) || path.includes("\\")) return false;
  const lower = path.toLowerCase();
  if (lower.includes("%2e") || lower.includes("%2f") || lower.includes("%5c")) return false;
  const segments = path.split("/");
  if (segments.length < 2) return false;
  if (segments.some((s) => s === "" || s === "." || s === "..")) return false;
  return segments[0] === ownerUserId;
}
