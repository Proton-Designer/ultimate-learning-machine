import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BookDetailLesson } from "@/lib/self-mastery/types";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn(), recordVerdict: vi.fn() }));
const makeOwnExample = vi.fn();
const removeOwnExample = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/example-actions", () => ({ makeOwnExample: (...a: unknown[]) => makeOwnExample(...a), removeOwnExample: (...a: unknown[]) => removeOwnExample(...a) }));
vi.mock("../provenance-drill-down", () => ({ ProvenanceDrillDown: () => null }));

const { LessonCard } = await import("../lesson-card");

const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");
const lesson = (over: Partial<BookDetailLesson> = {}): BookDetailLesson =>
  ({ id: "l", title: "Spacing", coreClaim: null, mechanism: null, actionTemplate: null, evidenceStrength: null, provenanceQuote: "q", pageRef: null, sourceChunkId: null, sectionTitle: null, memoryStrength: 0, cards: [], ...over }) as BookDetailLesson;
const time = () => screen.getByTestId("lesson-time").textContent;

describe("a lesson's reading time", () => {
  it.each(["title", "mechanism", "coreClaim", "provenanceQuote", "actionTemplate"] as const)("counts the words of the %s", (part) => {
    render(<LessonCard lesson={lesson({ [part]: words(500) })} />);
    expect(time()).toBe("about 3 min read");
  });

  it("a short lesson is said to be short, and labels and the section title are not counted", () => {
    render(<LessonCard lesson={lesson({ sectionTitle: words(500), pageRef: 3 })} />);
    expect(time()).toBe("under 1 min read");
  });

  it("counts the example from the person's world while it is on screen: also one made or removed just now", async () => {
    makeOwnExample.mockResolvedValue({ status: "made", example: words(400, "mine") });
    removeOwnExample.mockResolvedValue({ ok: true });
    render(<LessonCard lesson={lesson()} own={{ example: null, hasProfile: true }} />);
    expect(time()).toBe("under 1 min read");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Example from my world/ })));
    expect(time()).toBe("about 2 min read");
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Remove the example/ })));
    expect(time()).toBe("under 1 min read");
  });

  it("a saved example counts from the start; one that couldn't be read does not", () => {
    const first = render(<LessonCard lesson={lesson()} own={{ example: words(600), hasProfile: true }} />);
    expect(time()).toBe("about 3 min read");
    first.unmount();
    render(<LessonCard lesson={lesson()} own="failed" />);
    expect(time()).toBe("under 1 min read");
  });

  it("a story is closed until opened and is not counted", () => {
    render(<LessonCard lesson={lesson()} story={{ story: { title: "T", story: words(900) } as never }} />);
    expect(time()).toBe("under 1 min read");
  });

  it("the order of the parts stays; the quote is called the book's words, never an example; without one from their world only the button", () => {
    render(<LessonCard lesson={lesson({ mechanism: "Because.", coreClaim: "Claim.", actionTemplate: "Do it." })} own={{ example: null, hasProfile: true }} />);
    const text = document.body.textContent!;
    const at = ["Spacing", "under 1 min read", "Why it works", "The idea", "In the book's words", "From your world", "How to use it"].map((w) => text.indexOf(w));
    expect(at.every((n) => n >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(screen.queryByText(/^example$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Example from my world/ })).toBeInTheDocument();
    expect(screen.queryByTestId("own-example-text")).not.toBeInTheDocument();
  });
});
