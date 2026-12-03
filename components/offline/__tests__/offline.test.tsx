import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const b = { offlineSupported: vi.fn(), readPack: vi.fn(), savePack: vi.fn(), removePack: vi.fn(), keepOnlyOwn: vi.fn() };
vi.mock("@/lib/offline/browser", () => ({ offlineSupported: () => b.offlineSupported(), readPack: () => b.readPack(), savePack: (p: unknown) => b.savePack(p), removePack: () => b.removePack(), keepOnlyOwn: (u: string) => b.keepOnlyOwn(u) }));
const getOfflinePack = vi.fn();
vi.mock("@/app/(app)/settings/offline-actions", () => ({ getOfflinePack: () => getOfflinePack() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
import { OfflineGuard } from "../offline-guard";
import { OFFLINE_CANNOT, OFFLINE_LIMITS, OfflineSettings } from "../offline-settings";

const pack = { owner: "me", madeAt: "2026-12-03T00:00:00Z", ideas: [1, 2], stories: [1], cards: [1, 2, 3] };
beforeEach(() => {
  b.offlineSupported.mockReset().mockReturnValue(true);
  b.readPack.mockReset().mockResolvedValue(null);
  b.savePack.mockReset().mockResolvedValue(undefined);
  b.removePack.mockReset().mockResolvedValue(true);
  b.keepOnlyOwn.mockReset();
  getOfflinePack.mockReset().mockResolvedValue(pack);
});

describe("OfflineGuard", () => {
  it("signed in: keeps only the person's own; signed out: removes all", () => {
    render(<OfflineGuard userId="me" />);
    expect(b.keepOnlyOwn).toHaveBeenCalledWith("me");
    expect(b.removePack).not.toHaveBeenCalled();
    render(<OfflineGuard userId={null} />);
    expect(b.removePack).toHaveBeenCalledTimes(1);
  });
});

describe("OfflineSettings", () => {
  it("downloads only on a press, then says what is kept; remove takes it away", async () => {
    render(<OfflineSettings userId="me" />);
    expect(screen.getByText(OFFLINE_LIMITS)).toBeInTheDocument();
    expect(getOfflinePack).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(await screen.findByTestId("offline-kept")).toHaveTextContent("Kept now: 2 ideas, 1 stories, 0 podcast parts, 3 cards");
    expect(b.savePack).toHaveBeenCalledWith(pack);
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(screen.queryByTestId("offline-kept")).not.toBeInTheDocument());
  });
  it("a download or a save that fails is said, and nothing is called kept", async () => {
    b.savePack.mockRejectedValueOnce(new Error("full"));
    render(<OfflineSettings userId="me" />);
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(await screen.findByText(/Couldn't download it|try again/i)).toBeInTheDocument();
    expect(screen.queryByTestId("offline-kept")).not.toBeInTheDocument();
  });
  it("another person's is not shown as this one's; a browser that can't is said", async () => {
    b.readPack.mockResolvedValue({ ...pack, owner: "someone else" });
    const r = render(<OfflineSettings userId="me" />);
    await act(async () => {});
    expect(screen.queryByTestId("offline-kept")).not.toBeInTheDocument();
    r.unmount();
    b.offlineSupported.mockReturnValue(false);
    render(<OfflineSettings userId="me" />);
    expect(screen.getByText(OFFLINE_CANNOT)).toBeInTheDocument();
  });
});
