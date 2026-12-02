import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ErrorState } from "../error-state";
import { NotFoundCard } from "../not-found-card";

afterEach(() => vi.restoreAllMocks());

describe("ErrorState", () => {
  it("never shows the error's own message, offers a retry and a way back to the library, and shows only the opaque reference", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const retry = vi.fn();
    const error = Object.assign(new Error("SECRET internal detail: select * from books"), { digest: "abc123" });
    render(<ErrorState error={error} retry={retry} />);
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText(/SECRET/)).not.toBeInTheDocument();
    expect(screen.getByText("Reference: abc123")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("link", { name: "Go to your library" })).toHaveAttribute("href", "/library");
  });
});

describe("NotFoundCard", () => {
  it("says the page was not found and links back to the library", () => {
    render(<NotFoundCard />);
    expect(screen.getByTestId("not-found")).toHaveTextContent("couldn't find that page");
    expect(screen.getByRole("link", { name: "Go to your library" })).toHaveAttribute("href", "/library");
  });
});
