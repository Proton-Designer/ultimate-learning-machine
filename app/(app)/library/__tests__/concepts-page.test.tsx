import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requirePageUser = vi.fn();
const fetchConceptMap = vi.fn();
const createClient = vi.fn();
const loadProgress = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: () => requirePageUser() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClient() }));
vi.mock("@/lib/self-mastery/concepts/fetch-concepts", () => ({ fetchConceptMap: (...a: unknown[]) => fetchConceptMap(...a) }));
vi.mock("@/lib/self-mastery/skill/load", () => ({ loadProgress: (...a: unknown[]) => loadProgress(...a) }));
vi.mock("@/components/self-mastery/concept-map", () => ({
  ConceptMapView: ({ map, skill, filter }: { map: { lessonCount: number }; skill: { status: string; byLesson?: Map<string, unknown> }; filter: string | null }) => (
    <p>
      MAP {map.lessonCount} {skill.status} {skill.byLesson?.size ?? "-"} {filter ?? "all"}
    </p>
  ),
}));

beforeEach(() => {
  vi.clearAllMocks();
  requirePageUser.mockResolvedValue({ id: "user-1" });
  createClient.mockResolvedValue("the-person-client");
  fetchConceptMap.mockResolvedValue({ lessonCount: 3, concepts: [{ sources: [{ lessonId: "a" }, { lessonId: "b" }] }, { sources: [{ lessonId: "c" }] }] });
  loadProgress.mockResolvedValue(new Map([["a", {}]]));
});

describe("the concept map page", () => {
  it("a signed-out visitor is turned away before anything is read", async () => {
    requirePageUser.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    const { default: Page } = await import("../concepts/page");
    await expect(Page()).rejects.toThrow("/login");
    expect(fetchConceptMap).not.toHaveBeenCalled();
    expect(loadProgress).not.toHaveBeenCalled();
  });
  it("reads the map and the progress of its lessons with the person's own database session and their id from the session", async () => {
    const { default: Page } = await import("../concepts/page");
    render(await Page());
    expect(fetchConceptMap).toHaveBeenCalledWith("the-person-client", "user-1");
    expect(loadProgress).toHaveBeenCalledWith("the-person-client", "user-1", ["a", "b", "c"], expect.any(Date));
    expect(screen.getByText("MAP 3 ok 1 all")).toBeInTheDocument();
  });
  it("takes the filter from the address, only a real step", async () => {
    const { default: Page } = await import("../concepts/page");
    const first = render(await Page({ searchParams: Promise.resolve({ step: "seen", user_id: "someone" }) }));
    expect(screen.getByText("MAP 3 ok 1 seen")).toBeInTheDocument();
    first.unmount();
    render(await Page({ searchParams: Promise.resolve({ step: "<script>" }) }));
    expect(screen.getByText("MAP 3 ok 1 all")).toBeInTheDocument();
  });
  it("progress that cannot be read: the map still shows, and is told the read failed", async () => {
    loadProgress.mockRejectedValue(new Error("db"));
    const { default: Page } = await import("../concepts/page");
    render(await Page());
    expect(screen.getByText("MAP 3 failed - all")).toBeInTheDocument();
  });
  it("a map that cannot be read is an error, never an empty map", async () => {
    fetchConceptMap.mockRejectedValue(new Error("map db"));
    const { default: Page } = await import("../concepts/page");
    await expect(Page()).rejects.toThrow("map db");
  });
});
