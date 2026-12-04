// The browser tab of a book's page names the book.
import { describe, expect, it, vi } from "vitest";

const read = vi.fn();
const asked: [string, unknown][] = [];
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const q = { select: () => q, eq: (c: string, v: unknown) => (asked.push([c, v]), q), is: (c: string, v: unknown) => (asked.push([c, v]), q), maybeSingle: () => read() };
    return { from: () => q };
  },
}));
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: vi.fn() }));
vi.mock("@/components/self-mastery/book-detail-view", () => ({ BookDetailView: () => null }));
import { generateMetadata } from "../page";

const ID = "11111111-1111-4111-8111-111111111111";
const title = (bookId: string) => generateMetadata({ params: Promise.resolve({ bookId }) });

describe("a book page's title", () => {
  it("is the book's name, read for this id and not from the bin", async () => {
    read.mockResolvedValue({ data: { title: "The Art of Money Getting" } });
    expect(await title(ID)).toEqual({ title: "The Art of Money Getting · ULM" });
    expect(asked).toEqual([["id", ID], ["deleted_at", null]]);
  });
  it("stays the app's name when there is no such book, it can't be read, or the address is not a book's", async () => {
    read.mockResolvedValue({ data: null });
    expect(await title(ID)).toEqual({});
    read.mockRejectedValue(new Error("down"));
    expect(await title(ID)).toEqual({});
    expect(await title("nonsense")).toEqual({});
  });
});
