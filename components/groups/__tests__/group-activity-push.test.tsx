import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const pushMyActivity = vi.hoisted(() => vi.fn());
vi.mock("@/app/(app)/library/shared/actions", () => ({ pushMyActivity }));
import { GroupActivityPush, isDue, PUSH_EVERY_MS } from "../group-activity-push";

beforeEach(() => {
  window.localStorage.clear();
  pushMyActivity.mockReset().mockResolvedValue({ ok: true, pushed: true });
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

const comeBack = () => act(() => void document.dispatchEvent(new Event("visibilitychange")));

describe("isDue", () => {
  it("is due when never sent, unreadable, in the future, or 10 minutes old", () => {
    const now = 1_000_000_000;
    expect(isDue(null, now)).toBe(true);
    expect(isDue("garbage", now)).toBe(true);
    expect(isDue(String(now + 5), now)).toBe(true);
    expect(isDue(String(now - PUSH_EVERY_MS), now)).toBe(true);
    expect(isDue(String(now - PUSH_EVERY_MS + 1), now)).toBe(false);
  });
});

describe("GroupActivityPush", () => {
  it("sends once on open, not again within 10 minutes, and again after", () => {
    const { unmount } = render(<GroupActivityPush userId="u1" />);
    expect(pushMyActivity).toHaveBeenCalledTimes(1);
    comeBack();
    unmount();
    render(<GroupActivityPush userId="u1" />); // another page, same browser
    expect(pushMyActivity).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-16T12:10:00Z"));
    comeBack();
    expect(pushMyActivity).toHaveBeenCalledTimes(2);
  });

  it("each person on a shared browser has their own clock", () => {
    render(<GroupActivityPush userId="u1" />);
    render(<GroupActivityPush userId="u2" />);
    expect(pushMyActivity).toHaveBeenCalledTimes(2);
  });

  it("a failed send is swallowed and shows nothing", async () => {
    pushMyActivity.mockRejectedValue(new Error("offline"));
    const { container } = render(<GroupActivityPush userId="u1" />);
    await act(async () => {});
    expect(container.innerHTML).toBe("");
  });
});
