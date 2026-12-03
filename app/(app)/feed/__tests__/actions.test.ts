// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const requireUser = vi.fn();
const getProfile = vi.fn();
const startTodaysSession = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ requireUser: (...a: unknown[]) => requireUser(...a), getProfile: (...a: unknown[]) => getProfile(...a) }));
vi.mock("@/lib/self-mastery/session/build-session", () => ({ startTodaysSession: (...a: unknown[]) => startTodaysSession(...a) }));

import { startFeedSession } from "../actions";

const supabase = { tag: "the person's own client" };

beforeEach(() => {
  vi.useRealTimers();
  requireUser.mockReset().mockResolvedValue({ supabase, userId: "user-1" });
  getProfile.mockReset().mockResolvedValue({ timezone: "Pacific/Kiritimati" });
  startTodaysSession.mockReset().mockResolvedValue({ id: "session-1", userId: "user-1" });
});

describe("startFeedSession", () => {
  it("opens today's session with the person's own client and returns its id", async () => {
    expect(await startFeedSession()).toEqual({ sessionId: "session-1" });
    expect(startTodaysSession).toHaveBeenCalledTimes(1);
    expect(startTodaysSession.mock.calls[0][0]).toBe(supabase);
  });
  it("'today' is the day in the person's stored time zone, not the server's", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T23:30:00Z")); // still the 2nd in UTC, already the 3rd at +14:00
    await startFeedSession();
    expect(startTodaysSession.mock.calls[0][1]).toBe("2026-12-03");
  });
  it("with no stored time zone it falls back to UTC", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-02T23:30:00Z"));
    getProfile.mockResolvedValue(null);
    await startFeedSession();
    expect(startTodaysSession.mock.calls[0][1]).toBe("2026-12-02");
  });
  it("a session that is not this person's is refused, not handed on", async () => {
    startTodaysSession.mockResolvedValue({ id: "session-x", userId: "someone-else" });
    await expect(startFeedSession()).rejects.toThrow(/not this person/);
  });
  it("a signed-out caller gets nothing (requireUser throws)", async () => {
    requireUser.mockRejectedValue(new Error("Not authenticated"));
    await expect(startFeedSession()).rejects.toThrow("Not authenticated");
    expect(startTodaysSession).not.toHaveBeenCalled();
  });
});
