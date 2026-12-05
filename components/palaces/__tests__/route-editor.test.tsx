import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RouteEditor, splitPlaces } from "../route-editor";

const saveRoute = vi.fn();
const removeRoute = vi.fn();
const push = vi.fn();
const refresh = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ saveRoute: (i: unknown) => saveRoute(i), removeRoute: (id: string) => removeRoute(id) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const click = async (name: RegExp | string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};
const placeNames = () => screen.getAllByRole("textbox", { name: /^Place \d+$/ }).map((el) => (el as HTMLInputElement).value);
const typePlace = (text: string) => {
  const box = screen.getByRole("textbox", { name: "New place" });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.keyDown(box, { key: "Enter" });
};
let online = true;

beforeEach(() => {
  vi.clearAllMocks();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  saveRoute.mockResolvedValue({ ok: true, routeId: "r1" });
  removeRoute.mockResolvedValue({ ok: true });
});

describe("splitting pasted places", () => {
  it("one per line, blanks and spaces left out", () => {
    expect(splitPlaces(" Fridge \r\n\nStove\n  ")).toEqual(["Fridge", "Stove"]);
  });
});

describe("the route editor", () => {
  it("a new route: name it, add places one by one or pasted, save, and go back to the palaces", async () => {
    render(<RouteEditor />);
    expect(screen.getByRole("button", { name: "Save route" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Route name"), { target: { value: "Kitchen" } });
    typePlace("Washing machine");
    fireEvent.change(screen.getByRole("textbox", { name: "New place" }), { target: { value: "Fridge\nStove" } });
    expect(placeNames()).toEqual(["Washing machine", "Fridge", "Stove"]);
    await click("Save route");
    expect(saveRoute).toHaveBeenCalledWith({ routeId: undefined, name: "Kitchen", places: [{ id: undefined, name: "Washing machine" }, { id: undefined, name: "Fridge" }, { id: undefined, name: "Stove" }] });
    expect(push).toHaveBeenCalledWith("/library/palaces");
  });

  it("an existing route: places move up and down and can be removed; kept places keep their ids", async () => {
    render(<RouteEditor route={{ id: "r1", name: "Kitchen", places: [{ id: "p1", name: "Washer" }, { id: "p2", name: "Fridge" }, { id: "p3", name: "Stove" }] }} />);
    await click("Move place 3 up");
    expect(placeNames()).toEqual(["Washer", "Stove", "Fridge"]);
    expect(screen.getByRole("button", { name: "Move place 1 up" })).toBeDisabled();
    await click("Remove place 1");
    await click("Save route");
    expect(saveRoute).toHaveBeenCalledWith({ routeId: "r1", name: "Kitchen", places: [{ id: "p3", name: "Stove" }, { id: "p2", name: "Fridge" }] });
  });

  it("a refusal from the server is shown and nothing moves on", async () => {
    saveRoute.mockResolvedValue({ ok: false, reason: "not_set_up", message: "Memory palaces aren't set up on this server yet. Nothing was saved." });
    render(<RouteEditor route={{ id: "r1", name: "Kitchen", places: [{ id: "p1", name: "Fridge" }] }} />);
    await click("Save route");
    expect(screen.getByRole("alert")).toHaveTextContent("aren't set up");
    expect(push).not.toHaveBeenCalled();
  });

  it("removing asks first; a route a palace still uses says so", async () => {
    removeRoute.mockResolvedValue({ ok: false, reason: "in_use", message: "A palace still uses this route. Move or remove that palace first." });
    render(<RouteEditor route={{ id: "r1", name: "Kitchen", places: [{ id: "p1", name: "Fridge" }] }} />);
    await click("Remove route");
    expect(removeRoute).not.toHaveBeenCalled();
    await click("Yes, remove");
    expect(removeRoute).toHaveBeenCalledWith("r1");
    expect(screen.getByRole("alert")).toHaveTextContent("A palace still uses this route");
    expect(push).not.toHaveBeenCalled();
  });

  it("offline: saving waits, with words", () => {
    online = false;
    render(<RouteEditor route={{ id: "r1", name: "Kitchen", places: [{ id: "p1", name: "Fridge" }] }} />);
    expect(screen.getByRole("button", { name: "Save route" })).toBeDisabled();
    expect(screen.getByText(/You're offline/)).toBeInTheDocument();
  });
});
