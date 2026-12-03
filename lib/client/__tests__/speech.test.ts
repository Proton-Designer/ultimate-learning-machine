import { describe, expect, it } from "vitest";
import { appendSpoken, fullWords, MAX_LISTEN_MS, SILENCE_MS, SPEECH_PRIVACY, START_MS, STOP_GRACE_MS } from "../speech";

describe("adding heard words to a box", () => {
  it("after what is there, with one space only where one is missing", () => {
    expect(appendSpoken("", "hello", 100)).toBe("hello");
    expect(appendSpoken("the", "hippocampus", 100)).toBe("the hippocampus");
    expect(appendSpoken("line\n", "next", 100)).toBe("line\nnext");
    expect(appendSpoken("the ", "end", 100)).toBe("the end");
  });
  it("exactly to the limit; one character more adds nothing, so no word or emoji is ever cut", () => {
    expect(appendSpoken("abc", "de", 6)).toBe("abc de");
    expect(appendSpoken("abc", "def", 6)).toBeNull();
    expect(appendSpoken("abc", "d😀", 6)).toBeNull();
    expect(appendSpoken("abc", "😀", 6)).toBe("abc 😀");
  });
  it("the words said about it hold the whole phrase", () => {
    expect(fullWords(6, "d😀 more")).toBe("The box holds 6 characters, so this wasn't added: “d😀 more”");
  });
});

describe("what is said and how long", () => {
  it("says where the sound may go, and that ULM gets none", () => {
    expect(SPEECH_PRIVACY).toContain("Some browsers send the sound to their maker's servers to turn it into words (Chrome does).");
    expect(SPEECH_PRIVACY).toContain("ULM doesn't receive or store sound.");
  });
  it("the times: a few seconds of silence, two minutes at most", () => {
    expect([SILENCE_MS, START_MS, STOP_GRACE_MS, MAX_LISTEN_MS]).toEqual([8000, 30000, 4000, 120000]);
  });
});
