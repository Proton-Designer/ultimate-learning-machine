/**
 * Every message a signed-out person can see after a failed attempt. They are fixed texts, never the provider's own
 * error text, and none of them depends on whether an email has an account (no account enumeration).
 */
export const AUTH_MESSAGES = {
  signInFailed: "We couldn't sign you in. Check your email and password and try again.",
  tooManyAttempts: "Too many attempts. Wait a few minutes and try again.",
  emailSendLimit: "We can't send the confirmation email right now. Try again in an hour.",
  signUpCheckEmail: "Check your email to finish creating your account, then sign in.",
  signUpFailed: "We couldn't create your account. Try again in a moment.",
  resetRequested: "If that email has an account, we've sent a link to reset the password.",
  resetFailed: "We couldn't update the password. Open the link from your email again and retry.",
  resetDone: "Your password is updated.",
  linkInvalid: "That link is invalid or has expired. Request a new one.",
  passwordMismatch: "The two passwords don't match.",
  unavailable: "ULM can't be reached right now. Wait a moment and try again.",
  genericFailure: "Something went wrong. Try again in a moment.",
  accountDeleted: "Your account and everything in it has been deleted.",
} as const;
