import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildDocWords } from "@/lib/reader/doc-words";
import { captionAt, WatchCaptions } from "../watch-captions";

const doc = buildDocWords({ blocks: ["Title.", "One two three. Four five!", Array.from({ length: 30 }, (_, i) => `w${i}`).join(" ")].map((text) => ({ kind: "p" as const, text, firstWord: 0 })) });

describe("captionAt", () => {
  it("the sentence the word is in, never over a paragraph's end", () => {
    expect(captionAt(doc, 0)).toBe("Title.");
    expect([1, 2, 3].map((w) => captionAt(doc, w))).toEqual(Array(3).fill("One two three."));
    expect([4, 5].map((w) => captionAt(doc, w))).toEqual(Array(2).fill("Four five!"));
  });
  it("a long sentence in pieces of at most 14 words; every word is in its own piece", () => {
    for (let w = 6; w < 36; w++) {
      const c = captionAt(doc, w).split(" ");
      expect(c.length).toBeLessThanOrEqual(14);
      expect(c).toContain(`w${w - 6}`);
    }
  });
  it("past the end there is nothing", () => {
    expect(captionAt(doc, 999)).toBe("");
  });
});

describe("WatchCaptions", () => {
  it("shows the words, the title and the speaker; moves only while reading, and only where motion is wanted", () => {
    const { container, rerender } = render(<WatchCaptions doc={doc} word={2} title="Story" speaker="Ava" moving />);
    expect(screen.getByTestId("caption")).toHaveTextContent("One two three.");
    expect(screen.getByText("Ava")).toBeInTheDocument();
    expect(container.innerHTML).toContain("motion-safe:animate-pulse");
    rerender(<WatchCaptions doc={doc} word={2} title="Story" moving={false} />);
    expect(container.innerHTML).not.toContain("animate-pulse");
  });
});
