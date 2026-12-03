import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FAILED_WORDS } from "@/components/self-mastery/weak-spots-view";

const load = vi.fn();
const getProfile = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: async () => ({ id: "u1" }), getProfile: () => getProfile() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => "the-client" }));
vi.mock("@/lib/self-mastery/weak-spots/store", () => ({ loadWeakSpots: (...a: unknown[]) => load(...a) }));
vi.mock("@/components/shell/page-header", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/self-mastery/drill-button", () => ({ DrillButton: ({ count }: { count: number }) => <button>Drill these ({count})</button> }));

const open = async () => render(await (await import("../review/weak-spots/page")).default());

beforeEach(() => {
  load.mockReset().mockResolvedValue([]);
  getProfile.mockReset().mockResolvedValue({ timezone: "America/Chicago" });
});

describe("the weak spots page", () => {
  it("reads the signed-in person's own, with their days in their time zone", async () => {
    await open();
    expect(load).toHaveBeenCalledExactlyOnceWith("the-client", "u1", "America/Chicago");
    expect(screen.getByTestId("weak-none")).toBeVisible();
  });

  it("no profile time zone: UTC", async () => {
    getProfile.mockResolvedValue(null);
    await open();
    expect(load).toHaveBeenCalledWith("the-client", "u1", "UTC");
  });

  it.each([
    ["the answers", () => load.mockRejectedValue(new Error("x"))],
    ["the time zone", () => getProfile.mockRejectedValue(new Error("x"))],
  ])("a failed read of %s is said as a failure, never as 'no weak spots'", async (_n, fail) => {
    fail();
    await open();
    expect(screen.getByRole("alert")).toHaveTextContent(FAILED_WORDS);
    expect(screen.queryByTestId("weak-none")).toBeNull();
  });
});
