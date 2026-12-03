import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BLOCKER_WORDS, ConceptMatching, SplitButton, planWords, resultWords } from "../concept-matching";
import { ConceptMapView } from "../concept-map";
import { buildConcepts, type LessonIdea } from "@/lib/self-mastery/concepts/build-concepts";
import { pairKey } from "@/lib/self-mastery/concepts/verdicts";

const planConceptMatching = vi.fn();
const findMatchingIdeas = vi.fn();
const splitConcept = vi.fn();
vi.mock("@/app/(app)/library/concepts/actions", () => ({
  planConceptMatching: () => planConceptMatching(),
  findMatchingIdeas: () => findMatchingIdeas(),
  splitConcept: (ids: string[]) => splitConcept(ids),
}));
vi.mock("next/link", () => ({ default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const plan = { ready: true as const, lessonsWithoutVector: 70, vectorRequests: 2, questionRequests: 6 };
const done = { status: "done" as const, message: null, vectorsAdded: 2, asked: 4, matched: 1, more: false };
const click = async (name: string | RegExp) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  planConceptMatching.mockResolvedValue(plan);
  findMatchingIdeas.mockResolvedValue(done);
  splitConcept.mockResolvedValue({ ok: true });
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
});

describe("find matching ideas", () => {
  it("nothing runs by itself; the first press only says what would be used; only Start runs it", async () => {
    render(<ConceptMatching />);
    expect(planConceptMatching).not.toHaveBeenCalled();
    await click("Find matching ideas");
    expect(screen.getByRole("group", { name: "Find matching ideas?" })).toHaveTextContent("This uses your own AI key");
    expect(screen.getByRole("group")).toHaveTextContent("2 requests to compare meanings (70 ideas not compared yet), then up to 6 questions to your AI model");
    expect(findMatchingIdeas).not.toHaveBeenCalled();
    await click("Start");
    expect(findMatchingIdeas).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("matching-result")).toHaveTextContent("1 new match from 4 pairs asked.");
  });
  it("Cancel runs nothing", async () => {
    render(<ConceptMatching />);
    await click("Find matching ideas");
    await click("Cancel");
    expect(findMatchingIdeas).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Find matching ideas" })).toBeEnabled();
  });
  it("something missing: said plainly, no Start offered", async () => {
    planConceptMatching.mockResolvedValue({ ready: false, blocker: "no_embeddings_key" });
    render(<ConceptMatching />);
    await click("Find matching ideas");
    expect(screen.getByTestId("matching-result")).toHaveTextContent(BLOCKER_WORDS.no_embeddings_key);
    expect(screen.queryByRole("button", { name: "Start" })).toBeNull();
  });
  it("offline: the button is off and says why", () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    render(<ConceptMatching />);
    expect(screen.getByRole("button", { name: "Find matching ideas" })).toBeDisabled();
    expect(screen.getByText(/You are offline\. The map stays as it is/)).toBeInTheDocument();
  });
  it("no answer from the server never says what happened; a failed look says nothing was sent", async () => {
    findMatchingIdeas.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ConceptMatching />);
    await click("Find matching ideas");
    await click("Start");
    expect(await screen.findByRole("alert")).toHaveTextContent("we can't tell how far it got");
    planConceptMatching.mockRejectedValue(new Error("boom"));
    await click("Find matching ideas");
    expect(await screen.findByRole("alert")).toHaveTextContent("Nothing was sent.");
    expect(document.body.textContent).not.toMatch(/boom|Failed to fetch/);
  });
});

describe("the words about a run", () => {
  it("without lessons to compare, only the questions are named", () => {
    expect(planWords({ ...plan, vectorRequests: 0, lessonsWithoutVector: 0 })).not.toMatch(/compare meanings/);
    expect(planWords(plan)).toMatch(/Only each idea's title and one sentence are sent/);
  });
  it("never claims more than happened", () => {
    expect(resultWords({ ...done, matched: 0 })).toBe("No new matches in the 4 pairs asked.");
    expect(resultWords({ ...done, asked: 0, matched: 0 })).toBe("There were no close pairs left to ask about.");
    expect(resultWords({ ...done, more: true })).toMatch(/There is more to check: press again/);
    expect(resultWords({ ...done, status: "limit", message: "Budget reached.", asked: 0, matched: 0, more: true })).toBe("Stopped at your spending limit. Budget reached. No matches were added, so the map is unchanged.");
    expect(resultWords({ ...done, status: "failed", message: "Your AI provider didn't answer.", asked: 10, matched: 2, more: true })).toBe("Couldn't finish. Your AI provider didn't answer. Kept: 2 new matches from 10 pairs asked.");
    expect(resultWords({ status: "blocked", blocker: "no_key" })).toBe(BLOCKER_WORDS.no_key);
  });
});

const lesson = (id: string, book: string, title: string, claim: string): LessonIdea => ({ lessonId: id, bookId: book, bookTitle: `Book ${book}`, title, claim, quote: "q", page: 1, rank: 0, vector: null, vectorModel: null });
const lessons = [lesson("l1", "A", "alpha beta", "gamma delta"), lesson("l2", "B", "epsilon zeta", "eta theta")];
const mapOf = (concepts = buildConcepts(lessons, new Map([[pairKey("l1", "l2"), { same: true, by: "ai" as const }]])), extra = {}) => ({ concepts, matchingAvailable: true, bookCount: 2, lessonCount: 2, withVector: 0, truncated: false, ...extra });

describe("AI matches on the map", () => {
  it("is clearly marked and can be taken apart, naming every lesson of the entry", async () => {
    render(<ConceptMapView map={mapOf()} />);
    expect(screen.getByTestId("concept-ai-match")).toHaveTextContent("AI match: your AI said these are the same idea. It can be wrong.");
    await click(/Not the same idea/);
    expect(splitConcept).toHaveBeenCalledWith(["l1", "l2"]);
  });
  it("an entry not made by the AI has neither", () => {
    render(<ConceptMapView map={mapOf(buildConcepts(lessons))} />);
    expect(screen.queryByTestId("concept-ai-match")).toBeNull();
    expect(screen.queryByRole("button", { name: /Not the same idea/ })).toBeNull();
  });
  it("a failed split says the ideas are still grouped", async () => {
    splitConcept.mockResolvedValue({ ok: false });
    render(<SplitButton lessonIds={["l1", "l2"]} name="alpha" />);
    await click(/Not the same idea/);
    expect(await screen.findByRole("alert")).toHaveTextContent("still grouped");
  });
  it("the button is offered with two books and a set-up database, not otherwise", () => {
    const { unmount } = render(<ConceptMapView map={mapOf()} />);
    expect(screen.getByRole("button", { name: "Find matching ideas" })).toBeInTheDocument();
    unmount();
    const { unmount: second } = render(<ConceptMapView map={mapOf([], { matchingAvailable: false })} />);
    expect(screen.queryByRole("button", { name: "Find matching ideas" })).toBeNull();
    second();
    render(<ConceptMapView map={mapOf([], { bookCount: 1 })} />);
    expect(screen.queryByRole("button", { name: "Find matching ideas" })).toBeNull();
  });
});
