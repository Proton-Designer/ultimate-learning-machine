import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HouseViewProps } from "@/lib/self-mastery/palaces/house";
import { CURRENT_HOUSE } from "@/lib/self-mastery/palaces/house";
import { WalkPlayer, houseCards } from "../walk-player";
import { RecallPlayer } from "../recall-player";
import { PalacesView } from "../palaces-view";
import { HouseRoute } from "../house-route";
import { PalacePage } from "../palace-page";

const logLearnWalk = vi.fn();
const logRecallWalk = vi.fn();
const removeRoute = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({
  logLearnWalk: (...a: unknown[]) => logLearnWalk(...a),
  logRecallWalk: (...a: unknown[]) => logRecallWalk(...a),
  removeRoute: (...a: unknown[]) => removeRoute(...a),
  addStarterRoute: vi.fn(),
}));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn() }) }));
// a tiny stand-in, so these tests don't depend on the 3D scene
vi.mock("@/components/palaces/house-view", () => ({
  HouseView: ({ at, cards, onSelect, label }: HouseViewProps) => (
    <section aria-label={label} data-testid="fake-house" data-at={at}>
      <p data-testid="fake-card">{cards[at] ? `${cards[at]!.title}${cards[at]!.hidden ? " (hidden)" : ` | ${cards[at]!.lines.join(" | ")}`}` : "none"}</p>
      <p data-testid="fake-count">{cards.filter(Boolean).length}</p>
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <button key={i} type="button" onClick={() => onSelect(i)}>
          {`go ${i}`}
        </button>
      ))}
    </section>
  ),
}));

const house = CURRENT_HOUSE;
const stops = [
  { position: 1, place: "Red front door", item: "Milk", detail: "", image: "Milk pours under the door" },
  { position: 3, place: "Goldfish bowl", item: "Bread", detail: "seeded", image: "" },
  { position: 5, place: "Fifth", item: "Eggs", detail: "brown", image: "Eggs hatch" },
];
const at = () => Number(screen.getByTestId("fake-house").getAttribute("data-at"));

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  logLearnWalk.mockResolvedValue({ ok: true });
  logRecallWalk.mockResolvedValue({ ok: true, total: 3, recalled: 3, dueAt: null });
  removeRoute.mockResolvedValue({ ok: true });
});

describe("cards on the house", () => {
  it("one card per house place: the item, with its note and picture, empty ones left out; places without an item have none", () => {
    const cards = houseCards(house, stops);
    expect(cards).toHaveLength(20);
    expect(cards[0]).toEqual({ title: "Milk", lines: ["Milk pours under the door"] });
    expect(cards[1]).toBeNull();
    expect(cards[2]).toEqual({ title: "Bread", lines: ["seeded"] });
    expect(cards[4]).toEqual({ title: "Eggs", lines: ["brown", "Eggs hatch"] });
    expect(houseCards(house, [stops[0]!], true)[0]).toEqual({ title: "Milk", lines: ["Milk pours under the door"], hidden: true });
  });
});

describe("walking in 3D", () => {
  it("the house stands in for the place card, at the stop's route position", () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} house={house} />);
    expect(screen.queryByTestId("walk-stop")).toBeNull();
    expect(at()).toBe(0);
    expect(screen.getByTestId("fake-card").textContent).toBe("Milk | Milk pours under the door");
    expect(screen.getByTestId("fake-count").textContent).toBe("3");
  });

  it("a tap on the house moves only to the next or previous stop, the same as the arrow keys", async () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} house={house} />);
    fireEvent.click(screen.getByRole("button", { name: "go 4" }));
    expect(at()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "go 1" }));
    expect(at()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "go 2" }));
    expect(at()).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "go 0" }));
    expect(at()).toBe(0);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(at()).toBe(2);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(at()).toBe(4);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Finish/ }));
    });
    expect(logLearnWalk).toHaveBeenCalledWith("pal", "forward");
    fireEvent.click(screen.getByRole("button", { name: "Walk it backward" }));
    expect(at()).toBe(4);
    // backward, the next stop is the earlier place
    fireEvent.click(screen.getByRole("button", { name: "go 2" }));
    expect(at()).toBe(2);
  });

  it("without the house the plain card is shown as before", () => {
    render(<WalkPlayer palaceId="pal" title="T" stops={stops} />);
    expect(screen.queryByTestId("fake-house")).toBeNull();
    expect(screen.getByTestId("walk-stop")).toBeTruthy();
  });
});

describe("recalling in 3D", () => {
  const recall = stops.map((s, i) => ({ ...s, spotId: `s${i + 1}` }));

  it("the card is hidden until revealed; only the current place has one; taps on the house do nothing; the score is logged as before", async () => {
    render(<RecallPlayer palaceId="pal" title="T" direction="forward" stops={recall} house={house} />);
    expect(at()).toBe(0);
    expect(screen.getByTestId("fake-card").textContent).toBe("Milk (hidden)");
    expect(screen.getByTestId("fake-count").textContent).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "go 2" }));
    expect(at()).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: /Show what/ }));
    expect(screen.getByTestId("fake-card").textContent).toBe("Milk | Milk pours under the door");
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(at()).toBe(2);
    expect(screen.getByTestId("fake-card").textContent).toBe("Bread (hidden)");
    fireEvent.click(screen.getByRole("button", { name: /Show what/ }));
    fireEvent.click(screen.getByRole("button", { name: "Missed" }));
    fireEvent.click(screen.getByRole("button", { name: /Show what/ }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    });
    expect(logRecallWalk).toHaveBeenCalledWith("pal", "forward", ["s2"]);
  });

  it("backward starts at the last place", () => {
    render(<RecallPlayer palaceId="pal" title="T" direction="backward" stops={recall} house={house} />);
    expect(at()).toBe(4);
  });
});

describe("the ULM House on the palaces page", () => {
  const route = (learnedAt: string | null) => ({ available: true, routes: [{ id: "h1", name: "ULM House", kind: "house" as const, placeCount: 20, learnedAt }] });
  const none = { available: true, palaces: [] };

  it("not learned: what it is, and a link to learn it", () => {
    render(<PalacesView routes={{ available: true, routes: [] }} palaces={none} />);
    const block = screen.getByTestId("house-block");
    expect(block.textContent).toContain("ULM House");
    expect(screen.getByRole("link", { name: "Learn the house" }).getAttribute("href")).toBe("/library/palaces/house/tour");
  });

  it("learned: the date, and a link to take the tour again; the route is listed as 3D house", () => {
    render(<PalacesView routes={route("2026-12-01T10:00:00Z")} palaces={none} />);
    expect(screen.getByTestId("house-learned").textContent).toContain("1 December 2026");
    expect(screen.getByRole("link", { name: "Take the tour again" }).getAttribute("href")).toBe("/library/palaces/house/tour");
    expect(screen.getByTestId("routes-list").textContent).toContain("3D house · 20 places");
  });

  it("a house route that isn't learned yet still shows Learn the house", () => {
    render(<PalacesView routes={route(null)} palaces={none} />);
    expect(screen.getByRole("link", { name: "Learn the house" })).toBeTruthy();
  });
});

describe("a house route's page", () => {
  const info = { id: "h1", learnedAt: null, places: [{ name: "Red front door", room: "Hall" }, { name: "Coat rack", room: "Hall" }] };

  it("read only: the places, a link to the tour, no editor", () => {
    render(<HouseRoute route={info} />);
    expect(screen.getByTestId("house-route-places").querySelectorAll("li")).toHaveLength(2);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: /Save/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Learn the house" }).getAttribute("href")).toBe("/library/palaces/house/tour");
  });

  it("can still be removed; a refusal (a palace uses it) is shown in words", async () => {
    removeRoute.mockResolvedValueOnce({ ok: false, reason: "in_use", message: "A palace still uses this route. Move or remove that palace first." });
    render(<HouseRoute route={info} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove route" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Yes, remove" }));
    });
    expect(removeRoute).toHaveBeenCalledWith("h1");
    expect(screen.getByRole("alert").textContent).toContain("A palace still uses this route");
    expect(push).not.toHaveBeenCalled();
  });
});

describe("a palace on the house", () => {
  const palace = (kind: "house" | "own", sceneVersion: number | null) => ({
    id: "pal",
    routeId: "h1",
    title: "Shopping",
    source: "own" as const,
    bookId: null,
    keep: false,
    ladderStep: 0,
    dueAt: null,
    lastWalkAt: null,
    route: { id: "h1", name: "ULM House", kind, sceneVersion, learnedAt: "2026-12-01T00:00:00Z", places: [{ id: "p1", position: 1, name: "Red front door", note: "" }] },
    placed: [{ place: { id: "p1", position: 1, name: "Red front door", note: "" }, spot: { id: "s1", placeId: "p1", lessonId: null, item: "Milk", detail: "", image: "", imageBy: null } }],
    unplaced: [],
  });

  it("links to walk and recall in 3D", () => {
    render(<PalacePage palace={palace("house", 1)} />);
    expect(screen.getByTestId("walk-3d-link").getAttribute("href")).toBe("/library/palaces/pal/walk?view=3d");
    expect(screen.getByTestId("recall-3d-link").getAttribute("href")).toBe("/library/palaces/pal/walk?mode=recall&view=3d");
  });

  it("no 3D links on an own route, or on a house version that isn't known", () => {
    const { unmount } = render(<PalacePage palace={palace("own", null)} />);
    expect(screen.queryByTestId("walk-3d-link")).toBeNull();
    unmount();
    render(<PalacePage palace={palace("house", 99)} />);
    expect(screen.queryByTestId("walk-3d-link")).toBeNull();
  });
});
