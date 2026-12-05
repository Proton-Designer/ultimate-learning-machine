import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PalaceEditor } from "../palace-editor";

const actions = { moveItem: vi.fn(), saveItem: vi.fn(), removeItem: vi.fn(), addItems: vi.fn(), removePalace: vi.fn() };
const push = vi.fn();
const refresh = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({
  moveItem: (...a: unknown[]) => actions.moveItem(...a),
  saveItem: (...a: unknown[]) => actions.saveItem(...a),
  removeItem: (...a: unknown[]) => actions.removeItem(...a),
  addItems: (...a: unknown[]) => actions.addItems(...a),
  removePalace: (...a: unknown[]) => actions.removePalace(...a),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));

const spot = (id: string, placeId: string | null, item: string) => ({ id, placeId, lessonId: null, item, detail: "", image: "", imageBy: null });
const places = [
  { id: "p1", position: 1, name: "Feet", spot: spot("s1", "p1", "Milk") },
  { id: "p2", position: 2, name: "Knees", spot: spot("s2", "p2", "Bread") },
  { id: "p3", position: 3, name: "Thighs", spot: null },
];

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  for (const f of Object.values(actions)) f.mockResolvedValue({ ok: true });
});

describe("the palace editor", () => {
  it("shows each place with its item, and free places as free", () => {
    render(<PalaceEditor palaceId="pal" places={places} unplaced={[spot("s3", null, "Eggs")]} />);
    expect(screen.getByTestId("palace-places").textContent).toContain("Milk");
    expect(screen.getByTestId("palace-places").textContent).toContain("Free");
    expect(screen.getByTestId("palace-unplaced").textContent).toContain("Eggs");
  });

  it("moving an item onto a taken place offers the swap and sends it", async () => {
    render(<PalaceEditor palaceId="pal" places={places} unplaced={[]} />);
    const select = screen.getByRole("combobox", { name: "Move “Milk” to another place" });
    expect(select.textContent).toContain("swap with “Bread”");
    await act(async () => {
      fireEvent.change(select, { target: { value: "p2" } });
    });
    expect(actions.moveItem).toHaveBeenCalledWith("pal", "s1", "p2");
    expect(refresh).toHaveBeenCalled();
  });

  it("a picture is saved with the item; a refusal is shown in words", async () => {
    render(<PalaceEditor palaceId="pal" places={places} unplaced={[]} />);
    fireEvent.click(screen.getAllByRole("button", { name: "Edit" })[0]!);
    fireEvent.change(screen.getByLabelText("Picture: the item at its place"), { target: { value: "Milk pours over my feet" } });
    actions.saveItem.mockResolvedValueOnce({ ok: false, message: "This item isn't there any more. Reload the page." });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
    });
    expect(actions.saveItem).toHaveBeenCalledWith("pal", "s1", { item: "Milk", detail: "", image: "Milk pours over my feet" });
    expect(screen.getByRole("alert").textContent).toContain("Reload");
  });

  it("removing the palace needs a second press", async () => {
    render(<PalaceEditor palaceId="pal" places={places} unplaced={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove palace" }));
    expect(actions.removePalace).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    });
    expect(actions.removePalace).toHaveBeenCalledWith("pal");
    expect(push).toHaveBeenCalledWith("/library/palaces");
  });
});
