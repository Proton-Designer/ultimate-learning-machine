import { beforeEach, describe, expect, it, vi } from "vitest";
import { askBothAuthors } from "../library/concepts/two-authors/actions";
import { MAX_PROBLEM_CHARS } from "@/lib/self-mastery/two-authors/rules";

const requireUser = vi.fn();
const askTwoAuthors = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("@/lib/self-mastery/two-authors/ask", () => ({ askTwoAuthors: (...a: unknown[]) => askTwoAuthors(...a) }));

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "session", userId: "u1" });
  askTwoAuthors.mockResolvedValue({ status: "blocked", blocker: "no_key" });
});

describe("asking both authors", () => {
  it("who comes from the session first: signed out, nothing is read or sent", async () => {
    requireUser.mockRejectedValue(new Error("NEXT_REDIRECT /login"));
    await expect(askBothAuthors(A, B, "x")).rejects.toThrow("NEXT_REDIRECT");
    expect(askTwoAuthors).not.toHaveBeenCalled();
  });
  it("asks with the person's own session, the cleaned problem, once", async () => {
    await askBothAuthors(A, B, "  late\r\nagain ");
    expect(askTwoAuthors).toHaveBeenCalledExactlyOnceWith("session", "u1", A, B, "late\nagain");
  });
  it("a problem of exactly the limit goes whole; one character more is refused, never cut", async () => {
    const full = "p".repeat(MAX_PROBLEM_CHARS);
    await askBothAuthors(A, B, full);
    expect(askTwoAuthors.mock.calls[0]![4]).toBe(full);
    expect(await askBothAuthors(A, B, `${full}!`)).toEqual({ status: "too_long" });
    expect(await askBothAuthors(A, B, " ".repeat(10_000_000))).toEqual({ status: "too_long" });
    expect(askTwoAuthors).toHaveBeenCalledTimes(1);
  });
  it("blank, the same book twice or ids that are not ids: nothing is sent", async () => {
    expect(await askBothAuthors(A, B, " \n ")).toEqual({ status: "empty" });
    expect(await askBothAuthors(A, B, 7 as never)).toEqual({ status: "empty" });
    expect(await askBothAuthors(A, A, "x")).toEqual({ status: "same_book" });
    expect(await askBothAuthors("a", B, "x")).toEqual({ status: "blocked", blocker: "no_book" });
    expect(await askBothAuthors(A, "b", "x")).toEqual({ status: "blocked", blocker: "no_book" });
    expect(askTwoAuthors).not.toHaveBeenCalled();
  });
});
