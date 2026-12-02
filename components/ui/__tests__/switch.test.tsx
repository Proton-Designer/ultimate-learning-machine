import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Switch } from "../switch";

describe("Switch", () => {
  it("is a switch with a label, reachable by keyboard: Space turns it on and off, and it reports each change", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <label>
        Focus guide lines
        <Switch onCheckedChange={onChange} />
      </label>,
    );
    const sw = screen.getByRole("switch", { name: "Focus guide lines" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    await user.tab();
    expect(sw).toHaveFocus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(true);
    expect(sw).toHaveAttribute("aria-checked", "true");
    await user.keyboard(" ");
    expect(onChange).toHaveBeenLastCalledWith(false);
  });

  it("a disabled switch cannot be turned on", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Switch aria-label="x" disabled onCheckedChange={onChange} />);
    await user.click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });
});
