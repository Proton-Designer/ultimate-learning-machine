import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const save = vi.fn();
vi.mock("@/app/(app)/settings/offline-actions", () => ({ saveOfflineRatings: (o: string, r: unknown) => save(o, r), getOfflinePack: vi.fn() }));
const session = vi.fn(async () => ({ data: { session: {} as object | null } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: () => session() } }) }));
import { OfflineGuard } from "../offline-guard";
import { OfflineSync } from "../offline-sync";
import { RATING_PREFIX } from "@/lib/offline/ratings-rules";
import { waitingRatings } from "@/lib/offline/ratings";

const put = (id: string, owner: string, at = Date.now() - 60_000) => localStorage.setItem(RATING_PREFIX + id, JSON.stringify({ v: 1, id, card: `card-${id}`, rating: 3, at, elapsed: 1000, owner, downloadedAt: new Date(at - 1000).toISOString() }));
const online = (is: boolean) => vi.spyOn(navigator, "onLine", "get").mockReturnValue(is);
const saved = (_o: string, r: { id: string }[]) => Promise.resolve({ results: r.map((x) => ({ id: x.id, outcome: "saved" })), stopped: null });
const bar = () => screen.getByTestId("offline-sync");
const settleDown = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

beforeEach(() => {
  localStorage.clear();
  save.mockReset().mockImplementation(saved);
  session.mockReset().mockResolvedValue({ data: { session: {} } });
});
afterEach(() => vi.restoreAllMocks());

describe("OfflineSync", () => {
  it("shows nothing and sends nothing when nothing waits", async () => {
    render(<OfflineSync userId="me" />);
    await settleDown();
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByTestId("offline-sync")).toBeNull();
  });
  it("sends only the signed-in person's ratings, says they are saved, and leaves the others where they are", async () => {
    put("a", "me");
    put("b", "them");
    render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("1 rating from your offline practice is saved, counted on the day you practised."));
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]![0]).toBe("me");
    expect((save.mock.calls[0]![1] as { id: string }[]).map((r) => r.id)).toEqual(["a"]);
    expect(localStorage.getItem(RATING_PREFIX + "b")).not.toBeNull();
    expect(waitingRatings("me")).toEqual([]);
    expect(bar()).not.toHaveTextContent("them");
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(screen.queryByTestId("offline-sync")).toBeNull();
  });
  it("another person's ratings alone: not shown, not sent", async () => {
    put("b", "them");
    render(<OfflineSync userId="me" />);
    await settleDown();
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByTestId("offline-sync")).toBeNull();
  });
  it("the server says the session is another person's: nothing is shown and nothing is taken off", async () => {
    put("a", "me");
    save.mockResolvedValue({ results: [], stopped: "other_person" });
    render(<OfflineSync userId="me" />);
    await settleDown();
    expect(save).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("offline-sync")).toBeNull();
    expect(waitingRatings("me")).toHaveLength(1);
  });
  it("without internet nothing is sent; it is sent when the connection is back", async () => {
    put("a", "me");
    const state = online(false);
    render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("1 rating from offline practice is kept on this device and saved when you're online."));
    expect(save).not.toHaveBeenCalled();
    state.mockReturnValue(true);
    await act(async () => void window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(bar()).toHaveTextContent("is saved"));
  });
  it("a failed save keeps them, says so, and Try again sends the same ids", async () => {
    put("a", "me");
    put("b", "me");
    save.mockRejectedValueOnce(new Error("masked"));
    render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("2 ratings from offline practice couldn't be saved just now. They stay on this device."));
    expect(waitingRatings("me")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(bar()).toHaveTextContent("2 ratings from your offline practice are saved"));
    expect(save.mock.calls[1]![1]).toMatchObject([{ id: "a" }, { id: "b" }]);
  });
  it("signed out meanwhile: says so with the way to sign in", async () => {
    put("a", "me");
    save.mockRejectedValue(new Error("masked"));
    session.mockResolvedValue({ data: { session: null } });
    render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("You were signed out, so 1 rating from offline practice isn't saved. Sign in again to save it."));
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
    expect(waitingRatings("me")).toHaveLength(1);
  });
  it("before the database file is applied they stay, and it is said", async () => {
    put("a", "me");
    save.mockResolvedValue({ results: [], stopped: "not_set_up" });
    render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("1 rating from offline practice can't be saved on this server yet. It stays on this device."));
    expect(save).toHaveBeenCalledTimes(1);
    expect(waitingRatings("me")).toHaveLength(1);
  });
  it("sends 50 at a time until none are left, and stops if an answer takes none off", async () => {
    for (let i = 0; i < 120; i++) put(`r${i}`, "me", Date.now() - 100_000 + i);
    const r = render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("120 ratings from your offline practice are saved"));
    expect(save.mock.calls.map((c) => (c[1] as unknown[]).length)).toEqual([50, 50, 20]);
    r.unmount();
    save.mockReset().mockResolvedValue({ results: [], stopped: null });
    put("x", "me");
    render(<OfflineSync userId="me" />);
    await waitFor(() => expect(bar()).toHaveTextContent("couldn't be saved just now"));
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("OfflineGuard and kept ratings", () => {
  it("the sign-in page (a session that ran out) leaves ratings where they are", async () => {
    put("a", "me");
    render(<OfflineGuard userId={null} />);
    await settleDown();
    expect(waitingRatings("me")).toHaveLength(1);
  });
  it("another person signing in doesn't remove them while they can still be saved, and removes them after 30 days", async () => {
    put("a", "me");
    put("old", "me", Date.now() - 31 * 86_400_000);
    render(<OfflineGuard userId="them" />);
    await settleDown();
    expect(waitingRatings("me").map((r) => r.id)).toEqual(["a"]);
  });
});
