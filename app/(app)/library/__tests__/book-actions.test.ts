import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const renameBookCore = vi.fn();
const deleteBookCore = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/book-admin", () => ({
  renameBookCore: (...a: unknown[]) => renameBookCore(...a),
  deleteBookCore: (...a: unknown[]) => deleteBookCore(...a),
}));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { deleteBook, renameBook } from "../book-actions";

const SUPABASE = { id: "the caller's own client" };
beforeEach(() => {
  for (const m of [requireUser, renameBookCore, deleteBookCore, revalidatePath]) m.mockReset();
  requireUser.mockResolvedValue({ supabase: SUPABASE, userId: "u1" });
});

describe("book actions", () => {
  it("rename runs as the signed-in person with their own client, and refreshes the pages only on success", async () => {
    renameBookCore.mockResolvedValue({ ok: true });
    expect(await renameBook("b1", { title: "T" })).toEqual({ ok: true });
    expect(renameBookCore).toHaveBeenCalledWith(SUPABASE, "u1", "b1", { title: "T" });
    expect(revalidatePath).toHaveBeenCalledWith("/library");
    revalidatePath.mockReset();
    renameBookCore.mockResolvedValue({ ok: false, message: "nope" });
    expect(await renameBook("b1", { title: "T" })).toEqual({ ok: false, message: "nope" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("delete runs as the signed-in person and refreshes only on success", async () => {
    deleteBookCore.mockResolvedValue({ ok: true, hardDeleted: true });
    expect(await deleteBook("b1")).toEqual({ ok: true, hardDeleted: true });
    expect(deleteBookCore).toHaveBeenCalledWith(SUPABASE, "u1", "b1");
    expect(revalidatePath).toHaveBeenCalledWith("/library");
  });

  it("a signed-out caller changes nothing: both actions reject before any work", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(renameBook("b1", { title: "T" })).rejects.toThrow("Not authenticated");
    await expect(deleteBook("b1")).rejects.toThrow("Not authenticated");
    expect(renameBookCore).not.toHaveBeenCalled();
    expect(deleteBookCore).not.toHaveBeenCalled();
  });
});
