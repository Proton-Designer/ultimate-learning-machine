import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const { saveMock } = vi.hoisted(() => ({ saveMock: vi.fn() }));
vi.mock("@/app/(app)/settings/review-settings-actions", () => ({ saveReviewSettings: saveMock }));

import { ReviewSettings } from "../review-settings";

beforeEach(() => {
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
