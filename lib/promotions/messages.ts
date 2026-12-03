/**
 * An error whose message was WRITTEN FOR THE PERSON (a planned sentence). The server actions show the message of this class and of
 * nothing else: any other error (a database error, a bug, a failed network call inside the server) becomes the generic sentence, so
 * text the database or a library wrote can never reach the screen.
 */
export class PromotionMessage extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PromotionMessage";
  }
}

/** The sentence for everything that is not a planned message. */
export const GENERIC_MESSAGE = "Something went wrong. Nothing was saved. Please try again.";

/** Both parts of a plan are needed. */
export const BOTH_PARTS_MESSAGE = "Write both parts: when it happens, and what you'll do.";
