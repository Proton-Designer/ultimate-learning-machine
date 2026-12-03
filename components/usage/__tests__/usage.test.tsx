import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
let path = "/feed";
vi.mock("next/navigation", () => ({ usePathname: () => path }));
import { CountOpens } from "../count-opens";
import { OPENED_ABOUT, OpenedTable } from "../opened-table";

afterEach(() => vi.unstubAllGlobals());

describe("counting opened pages", () => {
  it("one quiet note per page arrived at; a failure says nothing", () => {
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);
    path = "/feed";
    const { rerender, container } = render(<CountOpens />);
    rerender(<CountOpens />);
    path = "/reset-password";
    rerender(<CountOpens />);
    path = "/settings";
    rerender(<CountOpens />);
    expect(fetch.mock.calls.map((c) => [c[0], c[1].body, c[1].keepalive])).toEqual([
      ["/api/usage/open", '{"feature":"feed"}', true],
      ["/api/usage/open", '{"feature":"settings"}', true],
    ]);
    expect(container.textContent).toBe("");
  });
});

describe("the table in Settings", () => {
  it("shows feature, times and days", () => {
    render(<OpenedTable opened={{ status: "ok", rows: [{ feature: "feed", label: "Feed", opens: 5, days: 2, last: "2026-12-02" }] }} />);
    expect(screen.getByText(OPENED_ABOUT)).toBeInTheDocument();
    expect(screen.getByRole("row", { name: "Feed 5 2" })).toBeInTheDocument();
  });
  it("nothing counted, not set up and not loaded are each said", () => {
    const { rerender } = render(<OpenedTable opened={{ status: "ok", rows: [] }} />);
    expect(screen.getByText("Nothing counted yet.")).toBeInTheDocument();
    rerender(<OpenedTable opened={{ status: "not_set_up" }} />);
    expect(screen.getByText(/isn't set up/)).toBeInTheDocument();
    rerender(<OpenedTable opened={{ status: "failed" }} />);
    expect(screen.getByText(/couldn't be loaded/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing counted yet.")).toBeNull();
  });
});
