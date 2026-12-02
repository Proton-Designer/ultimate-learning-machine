/** What an auth form action hands back to its form: an error, a plain message, or nothing yet. */
export interface AuthFormState {
  error?: string;
  message?: string;
}
