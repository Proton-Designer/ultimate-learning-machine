import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PalaceBuilder, countItems } from "../palace-builder";

const buildPalace = vi.fn();
const push = vi.fn();
const refresh = vi.fn();
const replace = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ buildPalace: (i: unknown) => buildPalace(i) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh, replace }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const routes = [{ id: "r1", name: "Body List", placeCount: 2 }];
const book = { id: "b1", title: "Unlimited Memory", ideas: [{ title: "A", tier: "core" }, { title: "B", tier: "core" }, { title: "C", tier: null }] };

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  buildPalace.mockResolvedValue({ ok: true, palaceId: "pal1" });
});

describe("the palace builder", () => {
  it("counts list items, blank lines left out", () => {
    expect(countItems("a\n\n b \r\n")).toBe(2);
  });

  it("no route with places: points to making one, no form", () => {
    render(<PalaceBuilder routes={[]} books={[]} book={null} />);
    expect(screen.getByTestId("builder-no-routes")).toBeTruthy();
    expect(screen.queryByTestId("palace-builder")).toBeNull();
  });

  it("from a book: starts with as many ideas as the route has places; sends only the book and the count", async () => {
    render(<PalaceBuilder routes={routes} books={[{ id: "b1", title: "Unlimited Memory" }]} book={book} />);
    expect(screen.getByTestId("builder-ideas").querySelectorAll("li")).toHaveLength(2);
    expect(screen.queryByTestId("builder-too-many")).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build palace" }));
    });
    expect(buildPalace).toHaveBeenCalledWith({ routeId: "r1", title: "Unlimited Memory", source: "book", bookId: "b1", count: 2, keep: false });
    expect(push).toHaveBeenCalledWith("/library/palaces/pal1");
  });

  it("an own list longer than the route: warns that the rest will wait", async () => {
    render(<PalaceBuilder routes={routes} books={[]} book={null} />);
    fireEvent.change(screen.getByLabelText("Your list, one item per line"), { target: { value: "a\nb\nc" } });
    expect(screen.getByTestId("builder-too-many").textContent).toContain("The last 1 will wait");
    fireEvent.change(screen.getByLabelText("Palace title"), { target: { value: "Shopping" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build palace" }));
    });
    expect(buildPalace).toHaveBeenCalledWith({ routeId: "r1", title: "Shopping", source: "own", list: "a\nb\nc", keep: false });
  });

  it("a refusal is shown in words and nothing moves on", async () => {
    buildPalace.mockResolvedValue({ ok: false, reason: "invalid", message: "Give the palace a title." });
    render(<PalaceBuilder routes={routes} books={[]} book={null} />);
    fireEvent.change(screen.getByLabelText("Your list, one item per line"), { target: { value: "a" } });
    fireEvent.change(screen.getByLabelText("Palace title"), { target: { value: "x" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build palace" }));
    });
    expect(screen.getByRole("alert").textContent).toBe("Give the palace a title.");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("the ULM House in the builder", () => {
  const house = { id: "h1", name: "ULM House", placeCount: 20, kind: "house" as const, learned: false };

  it("not learned: shown but can't be picked, with a link to the tour; the first other route is picked", async () => {
    render(<PalaceBuilder routes={[house, ...routes]} books={[]} book={null} />);
    const option = screen.getByRole("option", { name: /ULM House/ }) as HTMLOptionElement;
    expect(option.disabled).toBe(true);
    expect(option.textContent).toContain("learn it first");
    expect((screen.getByLabelText("Route") as HTMLSelectElement).value).toBe("r1");
    expect(screen.getByRole("link", { name: "Take the tour" }).getAttribute("href")).toBe("/library/palaces/house/tour");
    fireEvent.change(screen.getByLabelText("Your list, one item per line"), { target: { value: "a" } });
    fireEvent.change(screen.getByLabelText("Palace title"), { target: { value: "x" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Build palace" }));
    });
    expect(buildPalace).toHaveBeenCalledWith(expect.objectContaining({ routeId: "r1" }));
  });

  it("only an unlearned house: nothing can be built", () => {
    render(<PalaceBuilder routes={[house]} books={[]} book={null} />);
    fireEvent.change(screen.getByLabelText("Your list, one item per line"), { target: { value: "a" } });
    fireEvent.change(screen.getByLabelText("Palace title"), { target: { value: "x" } });
    expect(screen.getByRole("button", { name: "Build palace" })).toHaveProperty("disabled", true);
  });

  it("learned: picked like any route, no tour link", () => {
    render(<PalaceBuilder routes={[{ ...house, learned: true }]} books={[]} book={null} />);
    expect((screen.getByLabelText("Route") as HTMLSelectElement).value).toBe("h1");
    expect(screen.queryByTestId("builder-house-locked")).toBeNull();
  });
});
