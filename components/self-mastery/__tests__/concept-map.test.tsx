import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ConceptMapView, groupingNote } from "../concept-map";
import { buildConcepts, type LessonIdea } from "@/lib/self-mastery/concepts/build-concepts";
import type { ConceptMap } from "@/lib/self-mastery/concepts/fetch-concepts";

vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));

const lesson = (id: string, bookId: string, title: string, claim: string, quote: string, rank = 0): LessonIdea => ({ lessonId: id, bookId, bookTitle: `Book ${bookId}`, title, claim, quote, page: 7, rank, vector: null, vectorModel: null });
const shared = [
  lesson("l1", "A", "Space your practice", "Spreading study sessions over days beats cramming them into one.", "Quote from A"),
  lesson("l2", "B", "Spaced practice beats cramming", "Study spread across several days is remembered better than one cramming session.", "Quote from B"),
];
const mapOf = (lessons: LessonIdea[], extra: Partial<ConceptMap> = {}): ConceptMap => ({ concepts: buildConcepts(lessons), matchingAvailable: true, bookCount: new Set(lessons.map((l) => l.bookId)).size, lessonCount: lessons.length, withVector: 0, truncated: false, ...extra });

describe("the concept map screen", () => {
  it("a shared idea is one entry with both books, each with its own wording, quote and a link to its lesson", () => {
    render(<ConceptMapView map={mapOf(shared)} />);
    const entry = screen.getByTestId("concept");
    expect(within(entry).getByRole("heading", { level: 3 })).toHaveTextContent("Space your practice");
    expect(within(entry).getByTestId("concept-why")).toHaveTextContent("Core: 2 of your books say it. Grouped because the wording is close.");
    expect(within(entry).getByRole("link", { name: /Space your practice, lesson in Book A/ })).toHaveAttribute("href", "/library/A#lesson-l1");
    expect(within(entry).getByRole("link", { name: /Spaced practice beats cramming, lesson in Book B/ })).toHaveAttribute("href", "/library/B#lesson-l2");
    expect(entry).toHaveTextContent("Quote from A");
    expect(entry).toHaveTextContent("Quote from B");
    expect(entry).toHaveTextContent("Study spread across several days is remembered better");
    expect(screen.getByText(/1 idea from 2 books, 1 shared between books\./)).toBeInTheDocument();
  });
  it("an idea is short until pressed: name and one line; why, sources and quotes are in a closed fold", () => {
    render(<ConceptMapView map={mapOf(shared)} />);
    const entry = screen.getByTestId("concept");
    const fold = entry.querySelector(":scope > details")!;
    expect(fold).not.toHaveAttribute("open");
    expect(fold.querySelector(":scope > summary")).toHaveTextContent("From 2 books: why here, sources and quotes");
    // an arrow says it can be pressed
    expect(fold.querySelector(":scope > summary > svg")).not.toBeNull();
    expect(fold).toContainElement(screen.getByTestId("concept-why"));
    expect(fold).toContainElement(within(entry).getByRole("list", { name: /comes from/, hidden: true }));
    expect(fold).not.toContainElement(within(entry).getByRole("heading", { level: 3 }));
    expect(within(entry).getByText(shared[0]!.claim, { selector: "li > p" })).toHaveClass("line-clamp-1");
  });
  it("a one-book idea names its book once", () => {
    render(<ConceptMapView map={mapOf([shared[0]!])} />);
    const entry = screen.getByTestId("concept");
    // the link's hidden words for a screen reader aside
    entry.querySelectorAll(".sr-only").forEach((e) => e.remove());
    expect(entry.textContent!.split("Book A")).toHaveLength(2);
  });
  it("core ideas come in their own group before the rest", () => {
    const lessons = Array.from({ length: 10 }, (_, i) => lesson(`s${i}`, "A", `t${i}x`, `u${i}x v${i}x`, "q", i));
    render(<ConceptMapView map={mapOf(lessons)} />);
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Core ideas (2)", "Also worth knowing (8)"]);
  });
  it("empty: plain words and a way to the library", () => {
    render(<ConceptMapView map={mapOf([])} />);
    expect(screen.getByTestId("concepts-empty")).toHaveTextContent("No ideas yet");
    expect(screen.getByRole("link", { name: "Go to your library" })).toHaveAttribute("href", "/library");
    expect(screen.queryByTestId("concept-note")).toBeNull();
  });
  it("says how far the grouping can be trusted: one book, words only, with vectors", () => {
    expect(groupingNote(mapOf([shared[0]!]))).toMatch(/only one book there is nothing to merge/);
    expect(groupingNote(mapOf(shared))).toMatch(/word an idea alike, so the same idea in different words can still appear twice/);
    expect(groupingNote(mapOf(shared, { withVector: 1 }))).toMatch(/very nearly mean the same, so some repeats can remain/);
    expect(groupingNote(mapOf([]))).toBeNull();
    render(<ConceptMapView map={mapOf(shared)} />);
    expect(screen.getByTestId("concept-note")).toHaveTextContent(/different words can still appear twice/);
  });
  it("says when the map is cut short", () => {
    render(<ConceptMapView map={mapOf(shared, { truncated: true })} />);
    expect(screen.getByRole("status")).toHaveTextContent("this map shows the first 2 lessons");
  });
  it("links to the two-books page once there are two books, and not before", () => {
    const view = render(<ConceptMapView map={mapOf([shared[0]!])} />);
    expect(screen.queryByTestId("two-authors-link")).toBeNull();
    view.unmount();
    render(<ConceptMapView map={mapOf(shared, { matchingAvailable: false })} />);
    expect(screen.getByTestId("two-authors-link")).toHaveAttribute("href", "/library/concepts/two-authors");
  });
});

describe("rankings that couldn't be read", () => {
  it("are said on the map; otherwise nothing is said about them", () => {
    const lessons = [{ lessonId: "l1", bookId: "A", bookTitle: "A", title: "t", claim: "c", quote: "q", page: 1, rank: 0, vector: null, vectorModel: null }];
    const first = render(<ConceptMapView map={mapOf(lessons)} />);
    expect(screen.queryByTestId("concept-rankings-failed")).toBeNull();
    first.unmount();
    render(<ConceptMapView map={mapOf(lessons, { rankingsFailed: true })} />);
    expect(screen.getByTestId("concept-rankings-failed")).toHaveTextContent("Your AI rankings couldn't be loaded just now: ideas are placed by the lesson lists.");
  });
});
