import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FAILED_WORDS, NO_KEY_WORDS } from "@/components/self-mastery/two-authors-view";

const load = vi.fn();
const hasKey = vi.fn();
const asked = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: async () => ({ id: "u1" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => "the-client" }));
vi.mock("@/lib/ai/gateway", () => ({ hasUsableIngestionKey: (...a: unknown[]) => hasKey(...a), gatewayChat: (...a: unknown[]) => asked(...a) }));
vi.mock("@/lib/self-mastery/two-authors/books", () => ({ loadFinishedBooks: (...a: unknown[]) => load(...a) }));
vi.mock("@/components/shell/page-header", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/self-mastery/two-authors-form", () => ({ TwoAuthorsForm: (p: { books: unknown[]; noKey: boolean }) => <div data-testid="form">{`${p.books.length} ${p.noKey}`}</div> }));

const open = async () => render(await (await import("../library/concepts/two-authors/page")).default());
const books = [{ bookId: "a", title: "A", author: null }, { bookId: "b", title: "B", author: null }];

beforeEach(() => {
  load.mockReset().mockResolvedValue(books);
  hasKey.mockReset().mockResolvedValue({ usable: true, providerLabel: "OpenAI" });
  asked.mockReset();
});

describe("the two books page", () => {
  it("reads the signed-in person's books; opening it asks no AI", async () => {
    await open();
    expect(load).toHaveBeenCalledExactlyOnceWith("the-client", "u1");
    expect(screen.getByTestId("form")).toHaveTextContent("2 false");
    expect(screen.queryByTestId("two-no-key")).toBeNull();
    expect(asked).not.toHaveBeenCalled();
    expect(screen.getByRole("link", { name: "Concept map" })).toHaveAttribute("href", "/library/concepts");
  });
  it.each([0, 1])("with %i finished books it says two are needed, with the number", async (n) => {
    load.mockResolvedValue(books.slice(0, n));
    await open();
    expect(screen.getByTestId("two-too-few")).toHaveTextContent(`This needs two finished books with ideas. You have ${n}.`);
    expect(screen.queryByTestId("form")).toBeNull();
  });
  it("a failed read is said, never as 'no books'", async () => {
    load.mockRejectedValue(new Error("x"));
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED_WORDS);
    expect(screen.queryByTestId("two-too-few")).toBeNull();
    expect(screen.queryByTestId("form")).toBeNull();
  });
  it("no key is said up front, with the way to add one", async () => {
    hasKey.mockResolvedValue({ usable: false, providerLabel: "OpenAI" });
    await open();
    expect(screen.getByTestId("two-no-key")).toHaveTextContent(NO_KEY_WORDS);
    expect(screen.getByRole("link", { name: "Add one in Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.getByTestId("form")).toHaveTextContent("2 true");
  });
  it.each([
    ["a failed key check", () => hasKey.mockRejectedValue(new Error("x"))],
    ["a key preference that couldn't be read", () => hasKey.mockResolvedValue({ usable: false })],
  ])("%s claims nothing about a key", async (_n, arrange) => {
    arrange();
    await open();
    expect(screen.queryByTestId("two-no-key")).toBeNull();
    expect(screen.getByTestId("form")).toHaveTextContent("2 false");
  });
});
