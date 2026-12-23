import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReadWithClaudeButton } from "../read-with-claude-button";
import { readingPartnerPrompt } from "@/lib/self-mastery/reading-partner-prompt";

const book = { title: "Deep Work", author: "Cal Newport" };

function press(writeText: (text: string) => Promise<void>) {
  const user = userEvent.setup();
  const write = vi.spyOn(navigator.clipboard, "writeText").mockImplementation(writeText);
  render(<ReadWithClaudeButton {...book} />);
  return { user, write };
}

describe("ReadWithClaudeButton", () => {
  afterEach(() => vi.restoreAllMocks());

  it("one press copies this book's prompt and shows the steps and the way to Claude", async () => {
    const { user, write } = press(async () => {});
    await user.click(screen.getByTestId("read-with-claude"));
    expect(write).toHaveBeenCalledExactlyOnceWith(readingPartnerPrompt(book));
    expect(await screen.findByText("Prompt copied.")).toBeInTheDocument();
    expect(screen.getByText(/Attach your copy of the book/)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Open Claude" });
    // nothing about the person's book goes in the address
    expect(link).toHaveAttribute("href", "https://claude.ai/new");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.queryByLabelText("Prompt to copy")).toBeNull();
  });

  it("a refused copy is said, and the prompt is there to copy by hand; copying again can still work", async () => {
    const { user, write } = press(async () => {
      throw new Error("denied");
    });
    await user.click(screen.getByTestId("read-with-claude"));
    expect(await screen.findByLabelText("Prompt to copy")).toHaveValue(readingPartnerPrompt(book));
    expect(screen.queryByText("Prompt copied.")).toBeNull();
    write.mockResolvedValue(undefined);
    await user.click(screen.getByRole("button", { name: "Copy again" }));
    expect(await screen.findByText("Prompt copied.")).toBeInTheDocument();
  });
});

describe("readingPartnerPrompt", () => {
  it("names the book and its author", () => {
    expect(readingPartnerPrompt(book)).toContain(`I'm reading "Deep Work" by Cal Newport.`);
  });

  it.each([null, "", "  "])("leaves the author out when there is none (%j)", (author) => {
    expect(readingPartnerPrompt({ title: "Deep Work", author })).toContain(`I'm reading "Deep Work". I'll attach`);
  });

  it("keeps a title with line breaks on one line", () => {
    expect(readingPartnerPrompt({ title: "Deep\n Work", author: null })).toContain(`"Deep Work"`);
  });
});
