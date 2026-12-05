import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

const requirePageUser = vi.fn();
const getDueSummary = vi.fn();
const notFound = vi.fn(() => {
  throw new Error("NEXT_NOT_FOUND");
});
const redirect = vi.fn((to: string) => {
  throw new Error(`NEXT_REDIRECT:${to}`);
});
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: () => requirePageUser(), getAuthedUser: vi.fn(), getProfile: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => notFound(), redirect: (to: string) => redirect(to), useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/review" }));
vi.mock("@/app/(app)/personal/self-mastery-session-actions", () => ({ getDueSummary: () => getDueSummary() }));
const getApiKeyStatuses = vi.fn();
const getReviewSettings = vi.fn();
const getNotificationState = vi.fn();
const getAboutYou = vi.fn();
vi.mock("@/app/(app)/settings/about-actions", () => ({ getAboutYou: () => getAboutYou(), saveAboutYou: vi.fn() }));
vi.mock("@/app/(app)/settings/api-key-actions", () => ({ getApiKeyStatuses: () => getApiKeyStatuses(), saveApiKey: vi.fn(), removeApiKey: vi.fn(), testStoredKey: vi.fn() }));
vi.mock("@/app/(app)/settings/notification-actions", () => ({ getNotificationState: () => getNotificationState(), savePushSubscription: vi.fn(), removePushSubscription: vi.fn() }));
vi.mock("@/app/(app)/settings/review-settings-actions", () => ({ getReviewSettings: () => getReviewSettings(), saveReviewSettings: vi.fn() }));
const getMyConnections = vi.fn();
vi.mock("@/app/(app)/settings/connection-actions", () => ({ getMyConnections: () => getMyConnections(), endMyConnection: vi.fn(), endAllMyConnections: vi.fn() }));
const getCalibration = vi.fn();
vi.mock("@/lib/self-mastery/get-calibration", () => ({ getCalibration: () => getCalibration() }));
const getSureMisses = vi.fn();
vi.mock("@/lib/self-mastery/get-sure-misses", () => ({ getSureMisses: () => getSureMisses() }));
vi.mock("@/components/self-mastery/session/retrieval-session-overlay", () => ({ RetrievalSessionOverlay: () => null }));
vi.mock("@/components/self-mastery/self-mastery-library", () => ({ SelfMasteryLibrary: () => <p>LIBRARY</p> }));
vi.mock("@/components/self-mastery/book-detail-view", () => ({ BookDetailView: ({ bookId, libraryHref }: { bookId: string; libraryHref: string }) => <p>BOOK {bookId} {libraryHref}</p> }));

const getDueCheckIns = vi.fn();
vi.mock("@/lib/promotions/read", () => ({ getDueCheckIns: () => getDueCheckIns() }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ promoteLesson: vi.fn(), recordVerdict: vi.fn() }));

const BOOK = "0b1e8f6e-0000-4000-8000-000000000000";
const summary = { dueCount: 3, newCount: 0, sessionDueCount: 3, sessionNewCount: 0, newAllowanceSpent: false, estimatedMinutes: 2, hasBooks: true };

beforeEach(() => {
  for (const m of [requirePageUser, getDueSummary, notFound, redirect, getApiKeyStatuses, getReviewSettings, getNotificationState, getCalibration, getSureMisses, getDueCheckIns]) m.mockClear();
  getDueCheckIns.mockResolvedValue([]);
  getCalibration.mockResolvedValue({ status: "insufficient_data", sampleSize: 2, minimumRequired: 20 });
  getSureMisses.mockResolvedValue({ shown: [], total: 0 });
  requirePageUser.mockResolvedValue({ id: "u1", email: "reader@example.com" });
  getApiKeyStatuses.mockResolvedValue([]);
  getReviewSettings.mockResolvedValue({ dailyNewLimit: 5, sessionTargetMinutes: 8 });
  getNotificationState.mockResolvedValue({ configured: false, publicKey: null, deviceCount: 0 });
  getAboutYou.mockResolvedValue({ available: true, about: { role: "", businesses: "", goals: "" } });
});

describe("every private page checks the session first and acts on the result", () => {
  it("a signed-out visitor never gets a page: each one rejects from requirePageUser", async () => {
    requirePageUser.mockRejectedValue(new Error("NEXT_REDIRECT:/login"));
    const { default: Library } = await import("../library/page");
    const { default: Book } = await import("../library/[bookId]/page");
    const { default: Review } = await import("../review/page");
    const { default: Settings } = await import("../settings/page");
    const { default: Home } = await import("../home/page");
    await expect(Library()).rejects.toThrow("/login");
    await expect(Book({ params: Promise.resolve({ bookId: BOOK }) })).rejects.toThrow("/login");
    await expect(Review()).rejects.toThrow("/login");
    await expect(Settings()).rejects.toThrow("/login");
    await expect(Home()).rejects.toThrow("/login");
    expect(getDueSummary).not.toHaveBeenCalled();
    expect(getApiKeyStatuses).not.toHaveBeenCalled();
    expect(getReviewSettings).not.toHaveBeenCalled();
    expect(getNotificationState).not.toHaveBeenCalled();
    expect(getDueCheckIns).not.toHaveBeenCalled();
    // imports five pages cold: under a full parallel run on a slow machine that takes longer than the default 5 s
  }, 20_000);
});

describe("pages", () => {
  it("home goes straight to the library", async () => {
    const { default: Home } = await import("../home/page");
    await expect(Home()).rejects.toThrow("NEXT_REDIRECT:/library");
  });

  it("the library page renders the library", async () => {
    const { default: Library } = await import("../library/page");
    render(await Library());
    expect(screen.getByText("LIBRARY")).toBeInTheDocument();
  });

  it("a book page opens a uuid and 404s anything else, before touching the database", async () => {
    const { default: Book } = await import("../library/[bookId]/page");
    render(await Book({ params: Promise.resolve({ bookId: BOOK }) }));
    expect(screen.getByText(`BOOK ${BOOK} /library`)).toBeInTheDocument();
    await expect(Book({ params: Promise.resolve({ bookId: "not-a-uuid" }) })).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(Book({ params: Promise.resolve({ bookId: `${BOOK}' or 1=1` }) })).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("review shows the start card when there are books", async () => {
    getDueSummary.mockResolvedValue(summary);
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(screen.getByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
    expect(screen.getByText("3 cards due, ~2 min")).toBeInTheDocument();
    expect(screen.queryByTestId("review-empty")).not.toBeInTheDocument();
  });

  it("review with an empty library says there is nothing to review and points to the library", async () => {
    getDueSummary.mockResolvedValue({ ...summary, hasBooks: false, dueCount: 0, sessionDueCount: 0 });
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(screen.getByTestId("review-empty")).toHaveTextContent("Nothing to review yet");
    expect(screen.getByRole("link", { name: "Go to your library" })).toHaveAttribute("href", "/library");
  });

  it("review shows each due check-in once; nothing when none; and says when they cannot be read", async () => {
    getDueSummary.mockResolvedValue(summary);
    const { default: Review } = await import("../review/page");
    const none = render(await Review());
    expect(screen.queryByTestId("verdict-due-list")).not.toBeInTheDocument();
    expect(screen.queryByTestId("check-ins-failed")).not.toBeInTheDocument();
    none.unmount();
    getDueCheckIns.mockResolvedValue([{ id: "p1", lessonId: "l1", lessonTitle: "Spacing", acceptedText: "If lunch ends, I'll walk.", startedLabel: "Tuesday, December 1", timesDeferred: 0, answered: 0 }]);
    const due = render(await Review());
    expect(screen.getAllByTestId("verdict-card")).toHaveLength(1);
    expect(screen.getByTestId("verdict-card")).toHaveTextContent("If lunch ends, I'll walk.");
    due.unmount();
    getDueCheckIns.mockRejectedValue(new Error("down"));
    render(await Review());
    expect(screen.getByTestId("check-ins-failed")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
  });

  it("review shows how sure the person was when there are books, and still works if that cannot be read", async () => {
    getDueSummary.mockResolvedValue(summary);
    const { default: Review } = await import("../review/page");
    const first = render(await Review());
    expect(screen.getByTestId("calibration-card")).toBeInTheDocument();
    first.unmount();
    getCalibration.mockRejectedValue(new Error("db down"));
    const second = render(await Review());
    expect(screen.getByTestId("calibration-card")).toHaveTextContent("couldn't be loaded just now");
    expect(screen.getByTestId("sure-misses")).toHaveTextContent("None right now");
    expect(screen.getByText(/3 cards due/)).toBeInTheDocument();
    second.unmount();
    getCalibration.mockResolvedValue({ status: "insufficient_data", sampleSize: 2, minimumRequired: 20 });
    getSureMisses.mockRejectedValue(new Error("db down"));
    render(await Review());
    expect(screen.getByTestId("sure-misses")).toHaveTextContent("The ideas you were sure of and missed couldn't be loaded just now.");
    expect(screen.getByTestId("sure-misses")).not.toHaveTextContent("None right now");
    expect(screen.getByText(/3 cards due/)).toBeInTheDocument();
  });

  it("review shows no calibration card for an empty library", async () => {
    getDueSummary.mockResolvedValue({ ...summary, hasBooks: false });
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(getCalibration).not.toHaveBeenCalled();
    expect(getSureMisses).not.toHaveBeenCalled();
    expect(screen.queryByTestId("calibration-card")).not.toBeInTheDocument();
  });

  it("review also copes with no summary at all", async () => {
    getDueSummary.mockResolvedValue(null);
    const { default: Review } = await import("../review/page");
    render(await Review());
    expect(screen.getByTestId("review-empty")).toBeInTheDocument();
  });

  it("settings shows whose account it is, the review options and the AI keys, each from the signed-in person's own data", async () => {
    getApiKeyStatuses.mockResolvedValue([{ provider: "deepseek", last4: "9876", label: null, addedAt: "2026-12-01T00:00:00Z" }]);
    getReviewSettings.mockResolvedValue({ dailyNewLimit: 12, sessionTargetMinutes: 15 });
    getMyConnections.mockResolvedValue({ ok: true, connections: [] });
    const { default: Settings } = await import("../settings/page");
    render(await Settings());
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeInTheDocument();
    expect(screen.getByText("reader@example.com")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Review" })).toBeInTheDocument();
    expect((screen.getByLabelText("New cards per day") as HTMLInputElement).value).toBe("12");
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.getByTestId("notifications-not-set-up")).toHaveTextContent("aren't set up"); // the default state in this test: no push keys
    expect(screen.getByRole("heading", { name: "AI keys" })).toBeInTheDocument();
    expect(screen.getByText(/connected · ····9876/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/lifeos|life os|self-mastery/i);
  });

  it("settings has an About you section with the person's own words; not offered without the database file; a failed read is said", async () => {
    getAboutYou.mockResolvedValue({ available: true, about: { role: "Owner", businesses: "", goals: "" } });
    const { default: Settings } = await import("../settings/page");
    const first = render(await Settings());
    expect(screen.getByRole("heading", { name: "About you" })).toBeInTheDocument();
    expect(screen.getByLabelText("Your role")).toHaveValue("Owner");
    expect(document.querySelector("section#about-you")).not.toBeNull(); // the address the lesson's link points to
    first.unmount();
    getAboutYou.mockResolvedValue({ available: false });
    const second = render(await Settings());
    expect(screen.queryByRole("heading", { name: "About you" })).toBeNull();
    second.unmount();
    getAboutYou.mockResolvedValue({ available: "unknown" });
    render(await Settings());
    expect(screen.getByRole("heading", { name: "About you" })).toBeInTheDocument();
    expect(screen.getByText(/Couldn't load this just now/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Your role")).toBeNull();
  });

  it("settings has a Connected AI apps section: the person's connections with their words, from the person's own data", async () => {
    getMyConnections.mockResolvedValue({ ok: true, connections: [{ id: "c1", appName: "Claude", host: "claude.ai", permissions: ["Read your books, lessons, cards and review history"], createdAt: "2026-12-01T10:00:00Z", lastUsedAt: null, dormant: true }] });
    const { default: Settings } = await import("../settings/page");
    render(await Settings());
    expect(screen.getByRole("heading", { name: "Connected AI apps" })).toBeInTheDocument();
    expect(screen.getByTestId("connection-name")).toHaveTextContent("Claude");
    expect(screen.getByTestId("connection-host")).toHaveTextContent("From claude.ai");
    expect(screen.getByTestId("connection-when")).toHaveTextContent("Connected 1 Dec 2026 · never used");
    expect(screen.getByTestId("connection-dormant")).toBeInTheDocument();
    expect(screen.getByTestId("connector-off")).toBeInTheDocument(); // no connector settings in this test: off
    expect(screen.queryByTestId("connections-password-notice")).toBeNull();
    expect(document.querySelector("section#connected-apps")).not.toBeNull(); // the address the password-change warning points to
  });

  it("settings: a connections list that cannot be read says so (never 'no connections'); a failed end-all after a password change shows the warning", async () => {
    getMyConnections.mockResolvedValue({ ok: false });
    const { default: Settings } = await import("../settings/page");
    render(await Settings({ searchParams: Promise.resolve({ connections: "failed" }) }));
    expect(screen.getByTestId("connections-load-failed")).toBeInTheDocument();
    expect(screen.queryByTestId("connections-none")).toBeNull();
    expect(screen.getByTestId("connections-password-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("sessions-password-notice")).toBeNull();
  });

  it("settings: a password change that could not sign out the other devices shows that warning", async () => {
    getMyConnections.mockResolvedValue({ ok: true, connections: [] });
    const { default: Settings } = await import("../settings/page");
    render(await Settings({ searchParams: Promise.resolve({ sessions: "failed" }) }));
    expect(screen.getByTestId("sessions-password-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("connections-password-notice")).toBeNull();
  });

  it("settings: no connections is said plainly, and a rejected read does not break the page", async () => {
    getMyConnections.mockResolvedValue({ ok: true, connections: [] });
    const { default: Settings } = await import("../settings/page");
    const first = render(await Settings());
    expect(screen.getByTestId("connections-none")).toBeInTheDocument();
    first.unmount();
    getMyConnections.mockRejectedValue(new Error("down"));
    render(await Settings());
    expect(screen.getByTestId("connections-load-failed")).toBeInTheDocument();
  });

  it("settings still renders with no key stored: every provider is offered, none connected", async () => {
    getMyConnections.mockResolvedValue({ ok: true, connections: [] });
    const { default: Settings } = await import("../settings/page");
    render(await Settings());
    expect(screen.getAllByText("not connected").length).toBeGreaterThan(0);
    expect(screen.queryByText(/connected ·/)).not.toBeInTheDocument();
  });
});
