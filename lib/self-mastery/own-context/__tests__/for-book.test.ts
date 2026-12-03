// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const loadAbout = vi.fn();
const loadExamples = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: () => requireUser() }));
vi.mock("../store", () => ({ loadAbout: (...a: unknown[]) => loadAbout(...a), loadExamples: (...a: unknown[]) => loadExamples(...a) }));

import { loadOwnExamples } from "../for-book";

beforeEach(() => {
  vi.clearAllMocks();
  requireUser.mockResolvedValue({ supabase: "client", userId: "user-1" });
  loadAbout.mockResolvedValue({ available: true, about: { role: "r", businesses: "", goals: "" } });
  loadExamples.mockResolvedValue({ available: true, examples: new Map([["a", "text"]]) });
});

describe("what a book page shows under From your world", () => {
  it("the person's own saved examples, and whether there is an About you", async () => {
    const own = await loadOwnExamples(["a", "b"]);
    expect([own("a"), own("b")]).toEqual([{ example: "text", hasProfile: true }, { example: null, hasProfile: true }]);
    expect(loadExamples).toHaveBeenCalledWith("client", "user-1", ["a", "b"]);
    loadAbout.mockResolvedValue({ available: true, about: { role: "", businesses: "", goals: "" } });
    expect((await loadOwnExamples(["b"]))("b")).toEqual({ example: null, hasProfile: false });
  });
  it("the database file not applied: nothing is offered", async () => {
    loadAbout.mockResolvedValue({ available: false });
    expect((await loadOwnExamples(["a"]))("a")).toBeNull();
    loadAbout.mockResolvedValue({ available: true, about: { role: "", businesses: "", goals: "" } });
    loadExamples.mockResolvedValue({ available: false, examples: new Map() });
    expect((await loadOwnExamples(["a"]))("a")).toBeNull();
  });
  it("a failed read never breaks the page", async () => {
    loadExamples.mockRejectedValue(new Error("db"));
    expect((await loadOwnExamples(["a"]))("a")).toBe("failed");
  });
});
