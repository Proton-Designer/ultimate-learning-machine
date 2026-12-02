import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ErrorState } from "../error-state";
import { NotFoundCard } from "../not-found-card";
import { UNAVAILABLE_DIGEST } from "@/lib/supabase/availability";
import AppError from "@/app/(app)/error";
import RootError from "@/app/error";
import RootNotFound from "@/app/not-found";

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

describe("ErrorState when the service cannot be reached (P9)", () => {
  const down = () => Object.assign(new Error("An error occurred in the Server Components render."), { digest: UNAVAILABLE_DIGEST });

  it("says ULM can't be reached right now, offers Try again, and does not blame the person or show a reference", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const retry = vi.fn();
    render(<ErrorState error={down()} retry={retry} />);
    expect(screen.getByRole("alert")).toHaveTextContent("ULM can't be reached right now");
    expect(screen.queryByText(/Something went wrong/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Reference:/)).not.toBeInTheDocument();
    expect(screen.queryByText(/sign in|signed out/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Go to your library" })).not.toBeInTheDocument(); // the library would fail the same way
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("an ordinary error still reads 'Something went wrong'", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<ErrorState error={Object.assign(new Error("x"), { digest: "abc" })} retry={() => undefined} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong");
    expect(screen.getByRole("alert")).not.toHaveTextContent("can't be reached");
  });

  it("both error screens (inside the app shell and above it) use it", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const Screen of [AppError, RootError]) {
      const { unmount } = render(<Screen error={down()} reset={() => undefined} />);
      expect(screen.getByRole("alert")).toHaveTextContent("ULM can't be reached right now");
      unmount();
    }
  });
});

describe("the not-found page for any wrong address (P12)", () => {
  it("is the same friendly card, with a way home", () => {
    render(<RootNotFound />);
    expect(screen.getByTestId("not-found")).toHaveTextContent("couldn't find that page");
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
