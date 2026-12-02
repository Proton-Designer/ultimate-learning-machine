import { z } from "zod";

/** bcrypt (what the auth server uses) ignores everything past 72 bytes, so longer passwords are refused up front. */
const PASSWORD_MAX_BYTES = 72;
export const PASSWORD_MIN_LENGTH = 8;

export const emailSchema = z.string().trim().toLowerCase().max(254).email();

export const newPasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`)
  .refine((p) => new TextEncoder().encode(p).length <= PASSWORD_MAX_BYTES, "That password is too long (72 bytes at most).");

/** A sign-in password is only checked for presence: the server decides whether it is right. */
export const signInPasswordSchema = z.string().min(1).max(1024);

export function formString(formData: FormData, key: string): string {
  const v = formData.get(key);
  return typeof v === "string" ? v : "";
}
