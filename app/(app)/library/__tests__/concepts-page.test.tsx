import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const requirePageUser = vi.fn();
const fetchConceptMap = vi.fn();
const createClient = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: () => requirePageUser() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClient() }));
vi.mock("@/lib/self-mastery/concepts/fetch-concepts", () => ({ fetchConceptMap: (...a: unknown[]) => fetchConceptMap(...a) }));
vi.mock("@/components/self-mastery/concept-map", () => ({ ConceptMapView: ({ map }: { map: { lessonCount: number } }) => <p>MAP {map.lessonCount}</p> }));

beforeEach(() => {
  vi.clearAllMocks();
  requirePageUser.mockResolvedValue({ id: "user-1" });
  createClient.mockResolvedValue("the-person-client");
  fetchConceptMap.mockResolvedValue({ lessonCount: 3 });
});

describe("the concept map page", () => {
  it("a signed-out visitor is turned away before anything is read", async () => {
    requirePageUser.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    const { default: Page } = await import("../concepts/page");
    await expect(Page()).rejects.toThrow("/login");
    expect(fetchConceptMap).not.toHaveBeenCalled();
  });
  it("reads with the person's own database session and their id from the session", async () => {
    const { default: Page } = await import("../concepts/page");
    render(await Page());
    expect(fetchConceptMap).toHaveBeenCalledWith("the-person-client", "user-1");
    expect(screen.getByText("MAP 3")).toBeInTheDocument();
  });
});
