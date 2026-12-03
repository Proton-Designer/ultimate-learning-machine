import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../dialog";

describe("DialogTitle (15e P4: a long title stays clear of the close button)", () => {
  it("keeps room for the corner X, wraps anywhere, and has a line height that lets two lines breathe", () => {
    render(
      <Dialog open>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{"Delete “" + "A very long title without any break ".repeat(4) + "”?"}</DialogTitle>
            <DialogDescription>d</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    );
    const title = screen.getByRole("heading");
    expect(title.className).toMatch(/\bpr-8\b/);
    expect(title.className).toContain("[overflow-wrap:anywhere]");
    expect(title.className).not.toMatch(/leading-none/);
    // the X really is in the corner the padding is for
    expect(screen.getByRole("button", { name: "Close" }).className).toMatch(/absolute/);
  });
});
