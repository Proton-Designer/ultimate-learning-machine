import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const saveAiSettings = vi.fn(async (_input: unknown) => ({ ok: true as const }));
const saveReminderTime = vi.fn(async (_time: unknown) => ({ ok: true as const }));
vi.mock("@/app/(app)/settings/ai-settings-actions", () => ({ saveAiSettings: (i: unknown) => saveAiSettings(i), saveReminderTime: (t: unknown) => saveReminderTime(t) }));

import { AiSettings } from "../ai-settings";
import { ReminderTime } from "../reminder-time";

const models = { deepseek: { label: "DeepSeek", cheap: "d-1", capable: "d-2" }, anthropic: { label: "Claude", cheap: "a-1", capable: "a-2" }, openai: { label: "OpenAI", cheap: "o-1", capable: "o-2" }, google: { label: "Gemini", cheap: "g-1", capable: "g-2" }, moonshot: { label: "Kimi", cheap: "k-1", capable: "k-2" }, xai: { label: "Grok", cheap: "x-1", capable: "x-2" } } as never;

describe("AiSettings", () => {
  it("lists only connected providers and saves cap, provider and tier", async () => {
    render(<AiSettings initial={{ capUsd: 10, provider: "openai", modelTier: "cheap", connected: ["anthropic", "openai"], models, preferenceUnreadable: false }} />);
    const select = screen.getByLabelText("AI provider") as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual(["Claude", "OpenAI"]);
    fireEvent.change(screen.getByLabelText("Monthly AI cap in US dollars"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("radio", { name: /Best/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(saveAiSettings).toHaveBeenCalledWith({ capUsd: 20, provider: "openai", modelTier: "capable" });
  });
  it("says what's wrong before calling the server", () => {
    saveAiSettings.mockClear();
    render(<AiSettings initial={{ capUsd: 10, provider: "openai", modelTier: "cheap", connected: ["openai"], models, preferenceUnreadable: false }} />);
    fireEvent.change(screen.getByLabelText("Monthly AI cap in US dollars"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByRole("status")).toHaveTextContent(/between/);
    expect(saveAiSettings).not.toHaveBeenCalled();
  });
  it("asks for a key when none is connected", () => {
    render(<AiSettings initial={{ capUsd: 10, provider: "deepseek", modelTier: "cheap", connected: [], models, preferenceUnreadable: false }} />);
    expect(screen.getByTestId("ai-settings-no-keys")).toBeInTheDocument();
    expect(screen.queryByLabelText("AI provider")).toBeNull();
  });
});

describe("ReminderTime", () => {
  it("saves the chosen time", async () => {
    render(<ReminderTime initial="19:00" />);
    fireEvent.change(screen.getByLabelText("Reminder time"), { target: { value: "07:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save time" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect(saveReminderTime).toHaveBeenCalledWith("07:30");
  });
});
