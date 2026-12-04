import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { BookTools } from "../book-tools";

const view = (startOpen: boolean) => (
  <BookTools about="About them." startOpen={startOpen}>
    <p>INSIDE</p>
  </BookTools>
);
const fold = () => screen.getByTestId("book-tools") as HTMLDetailsElement;
const press = (open: boolean) =>
  act(async () => {
    fold().open = open;
    fireEvent(fold(), new Event("toggle"));
  });

describe("the tools fold of a book page", () => {
  it("is closed unless asked to start open", () => {
    const first = render(view(false));
    expect(fold().open).toBe(false);
    first.unmount();
    render(view(true));
    expect(fold().open).toBe(true);
  });
  it("what the person opened or closed stays that way when the page behind it is renewed", async () => {
    const page = render(view(false));
    await press(true);
    page.rerender(view(false));
    expect(fold().open).toBe(true);
    page.unmount();
    const other = render(view(true));
    other.rerender(view(false));
    expect(fold().open).toBe(true);
    await press(false);
    other.rerender(view(true));
    expect(fold().open).toBe(false);
  });
});
