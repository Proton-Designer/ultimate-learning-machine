import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DraftPictures } from "../draft-pictures";

const draftPictures = vi.fn();
const refresh = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ draftPictures: (id: string) => draftPictures(id) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const press = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: /Draft pictures/ }));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
});

describe("drafting pictures", () => {
  it("nothing to draft: no button", () => {
    render(<DraftPictures palaceId="pal" empty={0} />);
    expect(screen.queryByTestId("draft-pictures")).toBeNull();
  });

  it("says what is sent before the press; after it, how many were drafted and how many are left", async () => {
    draftPictures.mockResolvedValue({ status: "drafted", count: 25, left: 5 });
    render(<DraftPictures palaceId="pal" empty={30} />);
    expect(screen.getByTestId("draft-pictures").textContent).toContain("the first 25");
    await press();
    expect(draftPictures).toHaveBeenCalledWith("pal");
    expect(screen.getByRole("status").textContent).toContain("25 pictures drafted. 5 still without one");
    expect(refresh).toHaveBeenCalled();
  });

  it("no key: says so with a link to Settings, nothing refreshed", async () => {
    draftPictures.mockResolvedValue({ status: "blocked", blocker: "no_key" });
    render(<DraftPictures palaceId="pal" empty={2} />);
    await press();
    expect(screen.getByRole("alert").textContent).toContain("your own AI key");
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    expect(refresh).not.toHaveBeenCalled();
  });
});
