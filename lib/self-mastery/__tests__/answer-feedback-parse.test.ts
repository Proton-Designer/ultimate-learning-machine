import { describe, expect, it } from "vitest";
import { parseFeedback } from "../answer-feedback-parse";

describe("parsing model feedback", () => {
  it("extracts the rating and strips it from the prose", () => {
    const r = parseFeedback("You got the core idea but missed the second clause.\nRATING: 3");
    expect(r.suggestedRating).toBe(3);
    expect(r.feedback).not.toMatch(/RATING/);
    expect(r.feedback).toMatch(/second clause/);
  });

  it("returns NO rating when the model ignores the format", () => {
    // Deliberate: an invented rating would feed a real review grade and corrupt the schedule. Feedback without a
    // suggestion is strictly better than a confident wrong number.
    const r = parseFeedback("That's roughly right.");
    expect(r.suggestedRating).toBeNull();
    expect(r.feedback).toBe("That's roughly right.");
  });

  it("ignores an out-of-range rating rather than clamping it", () => {
    expect(parseFeedback("Nope.\nRATING: 9").suggestedRating).toBeNull();
  });

  it("never returns empty feedback", () => {
    expect(parseFeedback("RATING: 4").feedback.length).toBeGreaterThan(0);
  });
});
