import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BookOpen } from "lucide-react";
import { IconChip } from "../icon-chip";

describe("IconChip", () => {
  it("tints its background and icon from the accent's CSS variable", () => {
    const { container } = render(<IconChip icon={BookOpen} accent="success" data-testid="chip" />);
    const chip = container.firstElementChild as HTMLElement;
    expect(chip.style.color).toBe("var(--accent-success)");
    expect(chip.style.backgroundColor).toContain("--accent-success");
    expect(chip.querySelector("svg")).not.toBeNull();
  });

  it("has three sizes", () => {
    const sizes = (["sm", "md", "lg"] as const).map((s) => (render(<IconChip icon={BookOpen} accent="info" size={s} />).container.firstElementChild as HTMLElement).className);
    expect(sizes[0]).toContain("size-8");
    expect(sizes[1]).toContain("size-9");
    expect(sizes[2]).toContain("size-10");
  });
});
