/** What an auth form action hands back to its form: an error, a plain message, or nothing yet. */
export interface AuthFormState {
  error?: string;
  message?: string;
  /** What the person typed in the Email box, handed back so it survives a failed try. Never the password. */
  email?: string;
}
