import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PageSkeleton } from "../page-skeleton";

describe("PageSkeleton", () => {
  it("announces itself as loading and shows the asked number of placeholder cards", () => {
    const { container } = render(<PageSkeleton rows={4} />);
    const root = screen.getByLabelText("Loading");
    expect(root).toHaveAttribute("aria-busy", "true");
    expect(container.querySelectorAll("[data-slot='skeleton'], .animate-pulse").length).toBeGreaterThanOrEqual(5);
  });
});
