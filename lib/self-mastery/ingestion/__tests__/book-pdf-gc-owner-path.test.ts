import { describe, it, expect, vi } from "vitest";
import { gcBookPdfAfterIngestion } from "../book-pdf-gc";

/** The service key can remove any stored file, so the clean-up only ever removes a file inside the book owner's own folder. */
function makeSupabase() {
  const removeCalls: string[][] = [];
  const touched: string[] = [];
  const supabase = {
    storage: { from: () => ({ remove: async (paths: string[]) => (removeCalls.push(paths), { error: null }) }) },
    from: (table: string) => {
      touched.push(table);
      return { update: () => ({ eq: async () => ({ error: null }) }), insert: async () => ({ error: null }) };
    },
  };
  return { supabase, removeCalls, touched };
}

const OWNER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

describe("gcBookPdfAfterIngestion: owner-folder check", () => {
  it.each([
    `${OTHER}/book.pdf`,
    `${OWNER}/../${OTHER}/book.pdf`,
    `${OWNER}/%2e%2e/${OTHER}/book.pdf`,
    `/${OWNER}/book.pdf`,
    `book.pdf`,
    ``,
  ])("removes nothing and changes no row for %j", async (filePath) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { supabase, removeCalls, touched } = makeSupabase();
    await gcBookPdfAfterIngestion(supabase as never, { bookId: "book-1", userId: OWNER, filePath });
    expect(removeCalls).toEqual([]);
    expect(touched).toEqual([]);
    errors.mockRestore();
  });

  it("removes a file inside the owner's folder and clears the path", async () => {
    const { supabase, removeCalls, touched } = makeSupabase();
    await gcBookPdfAfterIngestion(supabase as never, { bookId: "book-1", userId: OWNER, filePath: `${OWNER}/book.pdf` });
    expect(removeCalls).toEqual([[`${OWNER}/book.pdf`]]);
    expect(touched).toEqual(["books"]);
  });
});
