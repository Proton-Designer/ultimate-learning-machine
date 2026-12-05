import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CURRENT_HOUSE, type HouseCard, type HouseViewProps } from "@/lib/self-mastery/palaces/house";

// jsdom must never load three.js: next/dynamic is replaced by a stub that renders a marker with the props it got.
const sceneProps = vi.fn();
vi.mock("next/dynamic", () => ({
  default: () =>
    function SceneStub(props: HouseViewProps) {
      sceneProps(props);
      return <div data-testid="scene-stub" data-at={props.at} />;
    },
}));
vi.mock("../house/scene", () => {
  throw new Error("the real scene must not load in tests");
});

const house = CURRENT_HOUSE;
const cards: (HouseCard | null)[] = house.places.map((_, i) => ({ title: `Item ${i + 1}`, lines: [`Picture ${i + 1}`] }));

async function load(webgl: boolean) {
  vi.resetModules();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => (webgl ? {} : null)) as never);
  return (await import("../house-view")).HouseView;
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.restoreAllMocks());

describe("HouseView without WebGL", () => {
  it("shows the floor plan, no toggle and no scene", async () => {
    const HouseView = await load(false);
    render(<HouseView house={house} at={2} cards={cards} onSelect={() => {}} label="ULM House" />);
    expect(screen.getByTestId("floor-plan")).toBeTruthy();
    expect(screen.queryByTestId("scene-stub")).toBeNull();
    expect(screen.queryByRole("button", { name: "3D" })).toBeNull();
  });

  it("shows the card of the current place: name, room, title and lines, in a polite live region", async () => {
    const HouseView = await load(false);
    render(<HouseView house={house} at={2} cards={cards} onSelect={() => {}} label="ULM House" />);
    const card = screen.getByTestId("house-card");
    expect(card.getAttribute("aria-live")).toBe("polite");
    expect(card.textContent).toContain(house.places[2]!.name);
    expect(card.textContent).toContain("Hall");
    expect(card.textContent).toContain("place 3 of 20");
    expect(card.textContent).toContain("Item 3");
    expect(card.textContent).toContain("Picture 3");
  });

  it("a hidden card shows only '?', never its title or lines", async () => {
    const HouseView = await load(false);
    const secret = [...cards];
    secret[4] = { title: "Secret title", lines: ["Secret line"], hidden: true };
    render(<HouseView house={house} at={4} cards={secret} onSelect={() => {}} label="ULM House" />);
    const card = screen.getByTestId("house-card");
    expect(screen.getByTestId("house-card-title").textContent).toBe("?");
    expect(card.textContent).not.toContain("Secret");
    expect(document.body.textContent).not.toContain("Secret");
  });

  it("taps on the plan's next place call onSelect", async () => {
    const HouseView = await load(false);
    const onSelect = vi.fn();
    render(<HouseView house={house} at={2} cards={cards} onSelect={onSelect} label="ULM House" />);
    fireEvent.click(screen.getByRole("button", { name: /^On to place 4/ }));
    expect(onSelect).toHaveBeenCalledWith(3);
  });

  it("binds no global keys", async () => {
    const HouseView = await load(false);
    const onSelect = vi.fn();
    const add = vi.spyOn(window, "addEventListener");
    const addDoc = vi.spyOn(document, "addEventListener");
    render(<HouseView house={house} at={2} cards={cards} onSelect={onSelect} label="ULM House" />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    expect(onSelect).not.toHaveBeenCalled();
    const keyListeners = [...add.mock.calls, ...addDoc.mock.calls].filter(([type]) => String(type).startsWith("key"));
    expect(keyListeners).toEqual([]);
  });
});

describe("HouseView with WebGL", () => {
  it("shows the 3D scene with the same props, and a toggle to the floor plan and back", async () => {
    const HouseView = await load(true);
    const onSelect = vi.fn();
    render(<HouseView house={house} at={5} cards={cards} onSelect={onSelect} label="ULM House" />);
    expect(screen.getByTestId("scene-stub").getAttribute("data-at")).toBe("5");
    expect(sceneProps).toHaveBeenLastCalledWith(expect.objectContaining({ house, at: 5, cards, onSelect, label: "ULM House" }));
    expect(screen.queryByTestId("floor-plan")).toBeNull();
    expect(screen.getByRole("button", { name: "3D" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Floor plan" }));
    expect(screen.getByTestId("floor-plan")).toBeTruthy();
    expect(screen.queryByTestId("scene-stub")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "3D" }));
    expect(screen.getByTestId("scene-stub")).toBeTruthy();
  });

  it("keeps the card outside the canvas", async () => {
    const HouseView = await load(true);
    render(<HouseView house={house} at={5} cards={cards} onSelect={() => {}} label="ULM House" />);
    const card = screen.getByTestId("house-card");
    expect(screen.getByTestId("house-3d").contains(card)).toBe(false);
    expect(card.textContent).toContain("Item 6");
  });
});
