// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

const press = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/scenario-mine-actions", () => ({ setScenarioInMyWork: (id: string) => press(id) }));

import { NO_ANSWER, ScenarioMine, wordsFor } from "../scenario-mine";

const button = () => screen.getByRole("button", { name: "Set its scenario in my work: Space it" });
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("set its scenario in my work", () => {
  it("says what is sent and what is replaced; asks only on the press", async () => {
    press.mockResolvedValue({ status: "rewritten" });
    render(<ScenarioMine lessonId="l" lessonTitle="Space it" />);
    expect(screen.getByTestId("scenario-mine").textContent).toContain("sends this lesson and what you wrote under About you");
    expect(press).not.toHaveBeenCalled();
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(wordsFor({ status: "rewritten" })));
    expect(press).toHaveBeenCalledWith("l");
  });
  it.each(["answered", "paused", "gone", "no_profile"] as const)("%s is said", async (status) => {
    press.mockResolvedValue({ status });
    render(<ScenarioMine lessonId="l" lessonTitle="Space it" />);
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(wordsFor({ status })));
    expect(wordsFor({ status }).length).toBeGreaterThan(20);
  });
  it("no key: a way to Settings; a failure says its own words; no answer says it can't tell", async () => {
    press.mockResolvedValueOnce({ status: "no_key" }).mockResolvedValueOnce({ status: "failed", message: "own words" }).mockRejectedValueOnce(new Error("network"));
    render(<ScenarioMine lessonId="l" lessonTitle="Space it" />);
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("link", { name: "Open Settings" })).toBeTruthy());
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("own words"));
    fireEvent.click(button());
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain(NO_ANSWER));
  });
});
