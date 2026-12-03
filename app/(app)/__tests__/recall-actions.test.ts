import { beforeEach, describe, expect, it, vi } from "vitest";
import { acceptSuggestion, finishRecall, markIdea, suggestRecallMarks } from "../library/[bookId]/recall/actions";
import { MAX_WRITTEN_CHARS } from "@/lib/self-mastery/recall/rules";

const requireUser = vi.fn();
const saveRecall = vi.fn();
const setMark = vi.fn();
const setMarkIfUnmarked = vi.fn();
const suggestMarks = vi.fn();
const revalidatePath = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidatePath(...a) }));
vi.mock("@/lib/self-mastery/recall/store", async (original) => ({ ...(await original<object>()), saveRecall: (...a: unknown[]) => saveRecall(...a), setMark: (...a: unknown[]) => setMark(...a), setMarkIfUnmarked: (...a: unknown[]) => setMarkIfUnmarked(...a) }));
vi.mock("@/lib/self-mastery/recall/suggest", () => ({ suggestMarks: (...a: unknown[]) => suggestMarks(...a) }));

const B = "11111111-1111-4111-8111-111111111111";
const R = "22222222-2222-4222-8222-222222222222";
const L = "33333333-3333-4333-8333-333333333333";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "session", userId: "u1" });
  saveRecall.mockResolvedValue("saved");
  setMark.mockResolvedValue(undefined);
});

describe("free recall actions", () => {
  it("who comes from the session first: signed out, nothing is touched", async () => {
    requireUser.mockRejectedValue(new Error("NEXT_REDIRECT /login"));
    await expect(finishRecall(B, R, "x")).rejects.toThrow("NEXT_REDIRECT");
    await expect(markIdea(R, L, "missed")).rejects.toThrow("NEXT_REDIRECT");
    await expect(suggestRecallMarks(B, R)).rejects.toThrow("NEXT_REDIRECT");
    await expect(acceptSuggestion(R, L, "missed")).rejects.toThrow("NEXT_REDIRECT");
    expect([saveRecall, setMark, setMarkIfUnmarked, suggestMarks].every((f) => f.mock.calls.length === 0)).toBe(true);
  });

  it("saves the cleaned text once, with the person's own session", async () => {
    expect(await finishRecall(B, R, "a\r\nb\u0000")).toEqual({ status: "saved" });
    expect(saveRecall).toHaveBeenCalledExactlyOnceWith("session", B, R, "a\nb");
    expect(revalidatePath).toHaveBeenCalledWith("/library/[bookId]/recall", "page");
  });

  it("a text of exactly the limit is saved whole, with either line end; one character more is refused, never cut", async () => {
    const full = `${"a".repeat(MAX_WRITTEN_CHARS - 2)}\nz`;
    expect(await finishRecall(B, R, full.replace("\n", "\r\n"))).toEqual({ status: "saved" });
    expect(saveRecall.mock.calls[0]![3]).toBe(full);
    expect(await finishRecall(B, R, `${full}!`)).toEqual({ status: "too_long" });
    expect(await finishRecall(B, R, "a".repeat(10_000_000))).toEqual({ status: "too_long" });
    expect(saveRecall).toHaveBeenCalledTimes(1);
  });

  it("blank is 'empty', ids that are not ids are refused: nothing is written", async () => {
    expect(await finishRecall(B, R, " \r\n\u0000 ")).toEqual({ status: "empty" });
    expect(await finishRecall("b", R, "x")).toEqual({ status: "failed" });
    expect(await finishRecall(B, "r", "x")).toEqual({ status: "failed" });
    expect(await finishRecall(B, R, 5 as never)).toEqual({ status: "failed" });
    expect(saveRecall).not.toHaveBeenCalled();
  });

  it("a save that throws is 'failed', not an error page", async () => {
    saveRecall.mockRejectedValue(new Error("down"));
    expect(await finishRecall(B, R, "x")).toEqual({ status: "failed" });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["not_set_up", "no_book", "no_ideas"])("%s: the page is not re-read, so the box keeps showing the text and the reason", async (status) => {
    saveRecall.mockResolvedValue(status);
    expect(await finishRecall(B, R, "x")).toEqual({ status });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it.each(["replaced", "kept"])("%s: the page is re-read", async (status) => {
    saveRecall.mockResolvedValue(status);
    await finishRecall(B, R, "x");
    expect(revalidatePath).toHaveBeenCalledTimes(1);
  });

  it("marks and unmarks the person's own row; a bad mark or id writes nothing; a failed write is not ok", async () => {
    expect(await markIdea(R, L, "partly")).toEqual({ ok: true });
    expect(setMark).toHaveBeenLastCalledWith("session", "u1", R, L, "partly");
    expect(await markIdea(R, L, null)).toEqual({ ok: true });
    expect(setMark).toHaveBeenLastCalledWith("session", "u1", R, L, null);
    expect(await markIdea(R, L, "perfect" as never)).toEqual({ ok: false });
    expect(await markIdea("r", L, "missed")).toEqual({ ok: false });
    expect(await markIdea(R, "l", "missed")).toEqual({ ok: false });
    expect(setMark).toHaveBeenCalledTimes(2);
    revalidatePath.mockClear();
    setMark.mockRejectedValue(new Error("down"));
    expect(await markIdea(R, L, "missed")).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("accepting writes only where there is no mark, and answers with the mark the idea has; bad input writes nothing", async () => {
    setMarkIfUnmarked.mockResolvedValue("partly");
    expect(await acceptSuggestion(R, L, "missed")).toEqual({ ok: true, mark: "partly" });
    expect(setMarkIfUnmarked).toHaveBeenCalledExactlyOnceWith("session", "u1", R, L, "missed");
    expect(setMark).not.toHaveBeenCalled();
    expect(revalidatePath).toHaveBeenCalledTimes(1);
    expect(await acceptSuggestion(R, L, null as never)).toEqual({ ok: false });
    expect(await acceptSuggestion("r", L, "missed")).toEqual({ ok: false });
    expect(await acceptSuggestion(R, "l", "missed")).toEqual({ ok: false });
    expect(setMarkIfUnmarked).toHaveBeenCalledTimes(1);
    revalidatePath.mockClear();
    setMarkIfUnmarked.mockRejectedValue(new Error("down"));
    expect(await acceptSuggestion(R, L, "missed")).toEqual({ ok: false });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("suggestions are asked for the signed-in person only; bad ids ask nothing", async () => {
    suggestMarks.mockResolvedValue({ status: "suggested", suggestions: {}, asked: 1 });
    await suggestRecallMarks(B, R);
    expect(suggestMarks).toHaveBeenCalledExactlyOnceWith("session", "u1", B, R);
    expect(await suggestRecallMarks(B, "x")).toEqual({ status: "blocked", blocker: "no_recall" });
    expect(suggestMarks).toHaveBeenCalledTimes(1);
  });
});
