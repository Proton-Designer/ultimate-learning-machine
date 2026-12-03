import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AboutYouSettings } from "../about-you";

const saveAboutYou = vi.fn();
vi.mock("@/app/(app)/settings/about-actions", () => ({ saveAboutYou: (v: unknown) => saveAboutYou(v) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const empty = { role: "", businesses: "", goals: "" };
const type = (label: string, value: string) => fireEvent.change(screen.getByRole("textbox", { name: label }), { target: { value } });
const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  saveAboutYou.mockImplementation(async (v) => ({ ok: true, about: v }));
});

describe("Settings > About you", () => {
  it("says who sees it and when it is sent; nothing to clear at first", () => {
    render(<AboutYouSettings initial={empty} />);
    expect(screen.getByTestId("about-you")).toHaveTextContent("Only you can see it. It is sent to your own AI provider only when you ask for an example");
    expect(screen.getByTestId("about-you")).toHaveTextContent("or for scenario questions on a book or a lesson. What was already written stays until you ask for it again;");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(saveAboutYou).not.toHaveBeenCalled();
  });
  it("saves what was typed, then offers Clear, which empties and says so", async () => {
    render(<AboutYouSettings initial={empty} />);
    type("Your role", "  Owner ");
    await click("Save");
    expect(saveAboutYou).toHaveBeenCalledWith({ role: "Owner", businesses: "", goals: "" });
    expect(screen.getByRole("status")).toHaveTextContent("Saved.");
    await click("Clear");
    expect(saveAboutYou).toHaveBeenLastCalledWith(empty);
    expect(screen.getByRole("status")).toHaveTextContent("Cleared.");
    expect(screen.getByRole("textbox", { name: "Your role" })).toHaveValue("");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
  it("a refusal shows its words and keeps what was typed", async () => {
    saveAboutYou.mockResolvedValue({ ok: false, message: "Couldn't save that. Try again." });
    render(<AboutYouSettings initial={empty} />);
    type("Your goals right now", "grow");
    await click("Save");
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't save that. Try again.");
    expect(screen.getByRole("textbox", { name: "Your goals right now" })).toHaveValue("grow");
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
  it("a request that fails does not say Saved or Cleared", async () => {
    saveAboutYou.mockRejectedValue(new Error("network"));
    render(<AboutYouSettings initial={{ ...empty, role: "Owner" }} />);
    await click("Clear");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("textbox", { name: "Your role" })).toHaveValue("Owner");
  });
  it("the fields hold the database's limits", () => {
    render(<AboutYouSettings initial={empty} />);
    expect(screen.getByRole("textbox", { name: "Your role" })).toHaveAttribute("maxlength", "200");
    expect(screen.getByRole("textbox", { name: "Your businesses or projects" })).toHaveAttribute("maxlength", "1000");
  });
});
