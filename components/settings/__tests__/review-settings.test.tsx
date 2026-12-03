import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

const { saveMock } = vi.hoisted(() => ({ saveMock: vi.fn() }));
const { sessionMock } = vi.hoisted(() => ({ sessionMock: vi.fn() }));
vi.mock("@/app/(app)/settings/review-settings-actions", () => ({ saveReviewSettings: saveMock }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: sessionMock } }) }));

import { ReviewSettings } from "../review-settings";

beforeEach(() => {
  sessionMock.mockReset();
  sessionMock.mockResolvedValue({ data: { session: { access_token: "t" } } });
  saveMock.mockReset();
  saveMock.mockResolvedValue({ ok: true });
});

describe("ReviewSettings", () => {
  it("shows the stored values", () => {
    render(<ReviewSettings initial={{ dailyNewLimit: 12, sessionTargetMinutes: 15 }} />);
    expect((screen.getByLabelText("New cards per day") as HTMLInputElement).value).toBe("12");
    expect((screen.getByLabelText("Daily session length (minutes)") as HTMLInputElement).value).toBe("15");
  });

  it("saves both numbers, and says Saved only after the server did", async () => {
    let finish: (v: { ok: true }) => void = () => {};
    saveMock.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.change(screen.getByLabelText("New cards per day"), { target: { value: "10" } });
    fireEvent.change(screen.getByLabelText("Daily session length (minutes)"), { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveMock).toHaveBeenCalledWith({ dailyNewLimit: 10, sessionTargetMinutes: 12 }));
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
    finish({ ok: true });
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("refuses an out-of-range value without calling the action", () => {
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.change(screen.getByLabelText("Daily session length (minutes)"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("status")).toHaveTextContent(/Daily session length must be/);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("an empty field is not silently saved as 0", () => {
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.change(screen.getByLabelText("New cards per day"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(saveMock).not.toHaveBeenCalled();
  });

  it("shows the server's refusal and never says Saved", async () => {
    saveMock.mockResolvedValue({ ok: false, message: "Couldn't save your settings. Try again." });
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Couldn't save your settings. Try again.")).toBeInTheDocument();
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });

  it("a request that fails outright shows a message, keeps the typed numbers and does not say Saved", async () => {
    saveMock.mockRejectedValue(new Error("network"));
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.change(screen.getByLabelText("New cards per day"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Couldn't save your settings/)).toBeInTheDocument();
    expect((screen.getByLabelText("New cards per day") as HTMLInputElement).value).toBe("9");
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
  });
});

describe("ReviewSettings when the save gets no answer (P8) or the person was signed out (P13)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends 'Saving…' with a plain error after the limit, keeps the typed numbers and lets the person try again", async () => {
    saveMock.mockReturnValue(new Promise(() => undefined));
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.change(screen.getByLabelText("New cards per day"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect(screen.queryByText("Saved.")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
    expect((screen.getByLabelText("New cards per day") as HTMLInputElement).value).toBe("9");
    // A second try is the same request again (the same numbers: safe).
    saveMock.mockResolvedValue({ ok: true });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(saveMock).toHaveBeenLastCalledWith({ dailyNewLimit: 9, sessionTargetMinutes: 8 });
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says Saved if the answer does arrive after the error was shown", async () => {
    let finish: (v: { ok: true }) => void = () => {};
    saveMock.mockReturnValue(new Promise((r) => (finish = r)));
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toBeInTheDocument();
    await act(async () => {
      finish({ ok: true });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Saved.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("after signing out in another tab, says the person was signed out and links to sign-in (not 'try again')", async () => {
    saveMock.mockRejectedValue(new Error("masked"));
    sessionMock.mockResolvedValue({ data: { session: null } });
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.change(screen.getByLabelText("New cards per day"), { target: { value: "9" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/signed out/);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/Try again/);
    const link = screen.getByRole("link", { name: "Sign in" });
    expect(link.getAttribute("href")).toMatch(/^\/login/);
    expect((screen.getByLabelText("New cards per day") as HTMLInputElement).value).toBe("9");
  });

  it("with the session still there, a failure keeps the ordinary message and no sign-in link", async () => {
    saveMock.mockRejectedValue(new Error("masked"));
    render(<ReviewSettings initial={{ dailyNewLimit: 5, sessionTargetMinutes: 8 }} />);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't save your settings. Try again.");
    expect(screen.queryByRole("link", { name: "Sign in" })).not.toBeInTheDocument();
  });
});
