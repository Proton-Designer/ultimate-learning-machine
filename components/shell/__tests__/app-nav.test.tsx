import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

let pathname = "/library";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

import { AppNav, NAV_ITEMS, activeHref, isActive } from "../app-nav";

describe("isActive", () => {
  it("matches the path itself and anything under it, never a lookalike", () => {
    expect(isActive("/library", "/library")).toBe(true);
    expect(isActive("/library/abc", "/library")).toBe(true);
    expect(isActive("/libraryx", "/library")).toBe(false);
    expect(isActive("/review", "/library")).toBe(false);
  });
});

describe("activeHref", () => {
  it("picks the longest matching item, so the shared library is Friends and not also Library", () => {
    expect(activeHref("/library/shared")).toBe("/library/shared");
    expect(activeHref("/library/shared/abc")).toBe("/library/shared");
    expect(activeHref("/library/abc")).toBe("/library");
    expect(activeHref("/settings")).toBe("/settings");
    expect(activeHref("/elsewhere")).toBeNull();
  });
});

describe("AppNav", () => {
  it("has Library, Review, Feed, Friends and Me in both the top and the bottom bar, each a real link", () => {
    pathname = "/review";
    render(
      <>
        <AppNav placement="top" />
        <AppNav placement="bottom" />
      </>,
    );
    for (const name of ["Main", "Main (mobile)"]) {
      const nav = screen.getByRole("navigation", { name });
      const links = within(nav).getAllByRole("link");
      expect(links.map((l) => l.textContent)).toEqual(NAV_ITEMS.map((i) => i.label));
      expect(links.map((l) => l.getAttribute("href"))).toEqual(["/library", "/review", "/feed", "/library/shared", "/settings"]);
    }
  });

  it("marks exactly the current page for screen readers", () => {
    pathname = "/library/0b1e8f6e-0000-4000-8000-000000000000";
    render(<AppNav placement="top" />);
    const current = screen.getAllByRole("link").filter((l) => l.getAttribute("aria-current") === "page");
    expect(current.map((l) => l.textContent)).toEqual(["Library"]);
  });

  it("marks nothing on a page that is not in the nav", () => {
    pathname = "/somewhere-else";
    render(<AppNav placement="bottom" />);
    expect(screen.getAllByRole("link").some((l) => l.hasAttribute("aria-current"))).toBe(false);
  });

  it("shows the phone bar only on small screens and the top bar only from sm up (by class)", () => {
    pathname = "/library";
    const { container } = render(
      <>
        <AppNav placement="top" />
        <AppNav placement="bottom" />
      </>,
    );
    const [top, bottom] = Array.from(container.querySelectorAll("nav"));
    expect(top!.className).toContain("hidden");
    expect(top!.className).toContain("sm:flex");
    expect(bottom!.className).toContain("sm:hidden");
    expect(bottom!.className).toContain("fixed");
  });
});
