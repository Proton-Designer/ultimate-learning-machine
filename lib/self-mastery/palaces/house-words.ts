/** The day the person learned the ULM House, in words ("5 December 2026"). The same on the server and in the browser. Pure. */
export const learnedWords = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
