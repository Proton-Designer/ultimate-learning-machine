// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const makeExample = vi.fn();
const removeExample = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/own-context/example", () => ({ makeExample: (...a: unknown[]) => makeExample(...a) }));
vi.mock("@/lib/self-mastery/own-context/store", () => ({ removeExample: (...a: unknown[]) => removeExample(...a) }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));

import { makeOwnExample, removeOwnExample } from "../[bookId]/example-actions";

const L = "aaaaaaaa-1111-4111-8111-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  makeExample.mockResolvedValue({ status: "made", example: "e" });
  removeExample.mockResolvedValue(undefined);
});

describe("a lesson's example actions", () => {
  it("signed out: nothing is read, made or removed", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(makeOwnExample(L)).rejects.toThrow("Not authenticated");
    await expect(removeOwnExample(L)).rejects.toThrow("Not authenticated");
    expect(makeExample).not.toHaveBeenCalled();
    expect(removeExample).not.toHaveBeenCalled();
  });
  it("act with the session's own client and id and refresh the page", async () => {
    expect(await makeOwnExample(L)).toEqual({ status: "made", example: "e" });
    expect(makeExample).toHaveBeenCalledWith("client", "user-1", L);
    expect(await removeOwnExample(L)).toEqual({ ok: true });
    expect(removeExample).toHaveBeenCalledWith("client", "user-1", L);
    expect(revalidatePath).toHaveBeenCalledTimes(2);
  });
  it("something that is not a lesson id goes nowhere", async () => {
    for (const bad of ["", "x", "1; drop", null as never, [L] as never]) {
      expect(await makeOwnExample(bad)).toEqual({ status: "blocked", blocker: "no_lesson" });
      expect(await removeOwnExample(bad)).toEqual({ ok: false });
    }
    expect(makeExample).not.toHaveBeenCalled();
    expect(removeExample).not.toHaveBeenCalled();
  });
  it("a failed removal is not claimed", async () => {
    removeExample.mockRejectedValue(new Error("db"));
    expect(await removeOwnExample(L)).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});
