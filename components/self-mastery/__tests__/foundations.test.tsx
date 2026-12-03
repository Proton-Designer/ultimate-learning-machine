import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FoundationsView } from "@/lib/self-mastery/foundations/for-book";

const findBookFoundations = vi.fn();
const compareIdea = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/foundations-actions", () => ({ findBookFoundations: (...a: unknown[]) => findBookFoundations(...a) }));
vi.mock("@/app/(app)/library/concepts/compare-actions", () => ({ compareIdea: (...a: unknown[]) => compareIdea(...a) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const { FoundationsPanel, FAILED_WORDS, NOT_FOUND_WORDS, NOT_SET_UP_WORDS, ORDER_WORDS, askWords } = await import("../foundations-panel");
const { ConceptCompare, askWords: compareAsk } = await import("../concept-compare");

let online = true;
beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
});
const ok = (over: Partial<Extract<FoundationsView, { status: "ok" }>> = {}): FoundationsView => ({ status: "ok", foundOn: null, links: 0, dropped: 0, added: 0, ideas: 7, hasKey: true, ...over });
const panel = (view: FoundationsView, foundationsOrder = false) => render(<FoundationsPanel bookId="b1" view={view} foundationsOrder={foundationsOrder} />);
const press = async (name: string | RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const text = (id: string) => screen.getByTestId(id).textContent ?? "";

describe("the foundations panel", () => {
  it.each([
    [{ status: "failed" }, FAILED_WORDS],
    [{ status: "not_set_up" }, NOT_SET_UP_WORDS],
  ] as const)("%o is said, with no button", (view, words) => {
    panel(view);
    expect(text("foundations")).toBe(words);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("not looked yet: says so and what one press sends and costs", () => {
    panel(ok());
    expect(text("foundations")).toContain(NOT_FOUND_WORDS);
    expect(text("foundations")).toContain(askWords(7));
    expect(askWords(7)).toContain("1 request with your own key, counted against your monthly spending limit");
    expect(screen.queryByRole("link", { name: "Show foundations first" })).toBeNull();
  });

  it("found: date, that it can be wrong, what was left out and added, and the order only on request", () => {
    const first = panel(ok({ foundOn: "3 December 2026", links: 2, dropped: 1, added: 1 }));
    expect(text("foundations")).toContain("Your AI looked on 3 December 2026. It can be wrong. 2 links between ideas. 1 link was left out because it would have made a circle. 1 idea was added afterwards and wasn't looked at.");
    expect(screen.getByRole("link", { name: "Show foundations first" })).toHaveAttribute("href", "/library/b1?order=foundations");
    expect(text("foundations")).not.toContain(ORDER_WORDS);
    first.unmount();
    panel(ok({ foundOn: "3 December 2026", links: 2 }), true);
    expect(text("foundations")).toContain(ORDER_WORDS);
    expect(screen.getByRole("link", { name: "Back to the usual order" })).toHaveAttribute("href", "/library/b1");
  });

  it("found nothing: said, and no order to choose", () => {
    panel(ok({ foundOn: "3 December 2026" }));
    expect(text("foundations")).toContain("It found no idea that builds on another.");
    expect(screen.queryByRole("link", { name: "Show foundations first" })).toBeNull();
  });

  it.each([ok({ hasKey: false }), ok({ ideas: 1 }), ok({ ideas: 101 })])("without a key, or with a book it can't take, there is no button", (view) => {
    panel(view);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("one press, one request, and the result; offline nothing can be asked", async () => {
    findBookFoundations.mockResolvedValue({ status: "saved", links: 3, dropped: 0 });
    const first = panel(ok());
    await press("Find what builds on what");
    expect(findBookFoundations).toHaveBeenCalledTimes(1);
    expect(findBookFoundations).toHaveBeenCalledWith("b1");
    expect(text("foundations-result")).toBe("Done: 3 links between ideas.");
    first.unmount();
    online = false;
    panel(ok());
    expect(screen.getByRole("button", { name: "Find what builds on what" })).toBeDisabled();
  });
});

describe("whether the books agree, on the concept map", () => {
  const ui = (over: Partial<Parameters<typeof ConceptCompare>[0]> = {}) => render(<ConceptCompare name="Rest" lessonIds={["a", "b"]} books={2} saved={null} hasKey {...over} />);

  it("not asked: what one press sends and costs; one press asks about exactly these lessons", async () => {
    compareIdea.mockResolvedValue({ status: "saved" });
    ui();
    expect(text("concept-compare")).toContain(compareAsk(2, 2));
    await press(/^Do these books agree\?/);
    expect(compareIdea).toHaveBeenCalledWith(["a", "b"]);
    expect(text("compare-result")).toBe("Compared.");
  });

  it("asked: the verdict, a line per book, whose reading and that it can be wrong", () => {
    ui({ saved: { stance: "clash", comparedOn: "3 December 2026", books: [{ bookTitle: "Deep Work", reason: "Block time." }, { bookTitle: "Make Time", reason: "One highlight." }] } });
    expect(text("concept-compare")).toContain("They clash");
    expect(text("concept-compare")).toContain("Deep Work: Block time.");
    expect(text("concept-compare")).toContain("Your AI's reading on 3 December 2026. It can be wrong.");
    expect(screen.getByRole("button", { name: /^Ask again/ })).toBeTruthy();
  });

  it("a refusal is said in the server's words", async () => {
    compareIdea.mockResolvedValue({ status: "failed", message: "Nothing was saved." });
    ui();
    await press(/^Do these books agree\?/);
    expect(text("compare-result")).toBe("Nothing was saved.");
  });

  it.each([{ hasKey: false }, { lessonIds: Array.from({ length: 9 }, (_, i) => `l${i}`) }])("no key, or too many lessons: no button", (over) => {
    ui(over);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
