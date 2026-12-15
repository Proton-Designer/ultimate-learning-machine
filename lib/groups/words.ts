import type { GroupFailure } from "./store";

export const NAME_MAX = 60;
export const SHOWN_MAX = 40;

export const ABOUT = "Off until you join a group. A group sees only what you choose to share: copies of a book's title and main ideas, and, if you turn them on, your points and your reading (the book you're reading now, how far you are and the words you read today). It never sees your cards, answers or reviews. Everyone in the group sees what you share, also people who join later.";
export const LEAVE = "Leaving removes everything you shared in this group.";
export const LEAVE_OWNER = "You made this group: leaving ends it for everybody and removes everything shared in it.";
export const POINTS_AS_OF = "Each person's own app sends their points and reading when they open ULM, at most every 10 minutes. They run on trust: ULM doesn't check them.";
export const POINTS_FAILED = "Your own points and reading couldn't be brought up to date just now. The ones shown are from before.";
export const POINTS_NUDGE = "Turn on to appear on the leaderboard.";
export const READING_NUDGE = "Turn on so your friends see what you're reading.";
export const NO_BOARD = "Nobody here shows their points yet. Turn yours on to start the leaderboard.";
export const NO_READING = "Nobody here shows their reading yet.";
export const NO_BOOK_YET = "Not reading a book in ULM yet";
export const NO_BOOKS_SHARED = "Nobody has shared a book here yet.";
export const COPY_WORDS = "Sharing makes a copy of the title and main ideas (up to 200; very long ones are shortened). Later changes aren't copied: share again to bring it up to date.";
export const REMOVED_WORDS = "A removed person can come back with the code. Change the code to prevent that.";
export const CODE_WORDS = "Anyone with this code can join and see what is shared. Give it only to people you trust.";
export const CUT = "You have a lot of shared books: only the newest 1,000 of all your groups are shown.";
export const NOT_SAVED = "ULM didn't answer, so this may not have been saved. Reload to check.";
export const NO_SUCH_CODE = "No group has that code, so you haven't joined one. 10 wrong codes an hour are allowed.";
export const NOT_SET_UP = "The shared library isn't set up on this server yet.";
export const LOAD_FAILED = "Your groups couldn't be loaded just now. Reload to try again.";

export const FAILURE_WORDS: Record<GroupFailure, string> = {
  too_many_groups: "You are in 10 groups, which is the most. Leave one first.",
  too_many_tries: "Too many wrong codes. Try again in an hour.",
  full: "That group is full (50 people).",
  too_many_books: "You share 50 books in this group, which is the most. Stop sharing one first.",
  no_ideas: "That book has no ideas to share.",
  not_allowed: "That isn't possible any more. Reload to see what changed.",
  failed: "We couldn't tell whether that was saved. Reload to check.",
};
