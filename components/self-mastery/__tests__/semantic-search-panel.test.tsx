import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { SemanticSearchPanel } from "../semantic-search-panel";
import type { SearchLibraryResult } from "@/app/(app)/library/search-actions";

const searchMock = vi.fn(async (..._args: unknown[]): Promise<SearchLibraryResult> => ({ mode: "text", hits: [] }));
let failNext = false;
vi.mock("@/app/(app)/library/search-actions", () => ({
  searchMyLibrary: async (...args: unknown[]) => {
    if (failNext) throw new Error("network");
    return searchMock(...args);
  },
}));

const hit = { chunkId: "c1", bookId: "b1", bookTitle: "Atomic Habits", excerpt: "Habits are the compound interest of self-improvement.", pageStart: 12, pageEnd: 13, similarity: 0.9 };

beforeEach(() => {
  searchMock.mockReset();
  failNext = false;
});

async function search(text: string) {
  const user = userEvent.setup();
  render(<SemanticSearchPanel />);
  await user.type(screen.getByRole("textbox", { name: "Search your library" }), text);
  await user.click(screen.getByRole("button", { name: "Search" }));
}

describe("SemanticSearchPanel", () => {
  it("shows ranked hits with the book title and page", async () => {
    searchMock.mockResolvedValue({ mode: "semantic", hits: [hit] });
    await search("compound interest");
    expect(await screen.findByText("Atomic Habits")).toBeInTheDocument();
    expect(screen.getByText("p.12")).toBeInTheDocument();
    expect(screen.getByText(/compound interest of self-improvement/)).toBeInTheDocument();
    expect(searchMock).toHaveBeenCalledWith("compound interest");
  });

  it("a plain text result says a key would give ranked search, and links to Settings", async () => {
    searchMock.mockResolvedValue({ mode: "text", hits: [hit] });
    await search("habits");
    expect(await screen.findByText(/for ranked semantic search/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  });

  it("no matches says so", async () => {
    searchMock.mockResolvedValue({ mode: "semantic", hits: [] });
    await search("zzz");
    expect(await screen.findByText("No matches in your library.")).toBeInTheDocument();
  });

  it("an unavailable search (for example the spend limit) shows its message, not 'no matches'", async () => {
    searchMock.mockResolvedValue({ mode: "unavailable", message: "You've reached your AI budget for 2026-12." });
    await search("habits");
    expect(await screen.findByText("You've reached your AI budget for 2026-12.")).toBeInTheDocument();
    expect(screen.queryByText("No matches in your library.")).not.toBeInTheDocument();
  });

  it("a request that fails outright shows a message and keeps the typed query", async () => {
    failNext = true;
    await search("habits");
    expect(await screen.findByText(/isn't working right now/i)).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search your library" })).toHaveValue("habits");
  });

  it("an empty query does nothing", async () => {
    const user = userEvent.setup();
    render(<SemanticSearchPanel />);
    await user.click(screen.getByRole("button", { name: "Search" }));
    expect(searchMock).not.toHaveBeenCalled();
  });
});
