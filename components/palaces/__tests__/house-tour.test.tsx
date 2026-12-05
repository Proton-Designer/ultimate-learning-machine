import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HouseViewProps } from "@/lib/self-mastery/palaces/house";
import { CURRENT_HOUSE, placeNames } from "@/lib/self-mastery/palaces/house";
import { HouseTour } from "../house-tour";

const learnHouse = vi.fn();
vi.mock("@/app/(app)/library/palaces/palace-actions", () => ({ learnHouse: (...a: unknown[]) => learnHouse(...a) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
// a tiny stand-in, so these tests don't depend on the 3D scene
vi.mock("@/components/palaces/house-view", () => ({
  HouseView: ({ at, cards, onSelect, label }: HouseViewProps) => (
    <section aria-label={label} data-testid="fake-house" data-at={at}>
      <p data-testid="fake-card">{cards[at] ? `${cards[at]!.title} | ${cards[at]!.lines.join(" | ")}` : ""}</p>
      <button type="button" onClick={() => onSelect(at + 1)}>
        house next
      </button>
      <button type="button" onClick={() => onSelect(at - 1)}>
        house back
      </button>
      <button type="button" onClick={() => onSelect(at + 2)}>
        house jump
      </button>
    </section>
  ),
}));

const names = placeNames(CURRENT_HOUSE);
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}
const at = () => Number(screen.getByTestId("fake-house").getAttribute("data-at"));
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const asked = () => /^What comes after (.*)\?$/.exec(screen.getByRole("heading", { level: 2 }).textContent ?? "")![1]!;

/** Answers the 10 questions of one pass; `wrongAt` gets a wrong answer. */
async function answerPass(wrongAt: number | null = null) {
  for (let i = 0; i < 10; i++) {
    const place = asked();
    const answer = names[names.indexOf(place) + 1]!;
    const group = screen.getByRole("group", { name: "Choices" });
    const pick = i === wrongAt ? within(group).getAllByRole("button").find((b) => b.textContent !== answer)! : within(group).getByRole("button", { name: answer });
    fireEvent.click(pick);
    await act(async () => {
      click(i < 9 ? "Next question" : "Finish the pass");
    });
  }
}

async function walkTheTour() {
  for (let i = 0; i < names.length - 1; i++) click("Next");
  click("Start the quiz");
}

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
  learnHouse.mockResolvedValue({ ok: true });
});

describe("the house tour", () => {
  it("walks the 20 places in order; each card is the place and its room; the house moves only to the next or previous place", () => {
    render(<HouseTour routeId="h1" random={seeded(1)} />);
    expect(at()).toBe(0);
    expect(screen.getByTestId("fake-card").textContent).toBe(`${names[0]} | Hall`);
    expect(screen.getByRole("button", { name: /Back/ })).toHaveProperty("disabled", true);
    click("house jump");
    expect(at()).toBe(0);
    click("house back");
    expect(at()).toBe(0);
    click("house next");
    expect(at()).toBe(1);
    click("house back");
    expect(at()).toBe(0);
    for (let i = 0; i < 19; i++) click("Next");
    expect(at()).toBe(19);
    expect(screen.getByTestId("fake-card").textContent).toBe(`${names[19]} | Bedroom`);
    click("house next");
    expect(at()).toBe(19);
    expect(screen.getByRole("button", { name: /Start the quiz/ })).toBeTruthy();
  });

  it("two clean passes in a row: the house is marked learned once", async () => {
    render(<HouseTour routeId="h1" random={seeded(2)} />);
    await walkTheTour();
    await answerPass();
    expect(screen.getByTestId("house-streak").textContent).toContain("1 of 2");
    expect(learnHouse).not.toHaveBeenCalled();
    click("Start the next pass");
    await answerPass();
    expect(learnHouse).toHaveBeenCalledTimes(1);
    expect(learnHouse).toHaveBeenCalledWith("h1");
    expect(screen.getByTestId("house-learned").textContent).toContain("You know the house. You can now build palaces on it.");
  });

  it("a wrong answer shows the right one and starts the count again", async () => {
    render(<HouseTour routeId="h1" random={seeded(3)} />);
    await walkTheTour();
    await answerPass();
    click("Start the next pass");
    // answer the first question wrong, and read what is said
    const place = asked();
    const answer = names[names.indexOf(place) + 1]!;
    const group = screen.getByRole("group", { name: "Choices" });
    fireEvent.click(within(group).getAllByRole("button").find((b) => b.textContent !== answer)!);
    expect(screen.getByTestId("house-feedback").textContent).toContain(`After ${place} comes ${answer}.`);
    expect(screen.getByText(/clean passes in a row: 0 of 2/)).toBeTruthy();
    click("Next question");
    for (let i = 1; i < 10; i++) {
      const q = asked();
      fireEvent.click(within(screen.getByRole("group", { name: "Choices" })).getByRole("button", { name: names[names.indexOf(q) + 1]! }));
      await act(async () => {
        click(i < 9 ? "Next question" : "Finish the pass");
      });
    }
    expect(screen.getByTestId("house-streak").textContent).toContain("0 of 2");
    expect(learnHouse).not.toHaveBeenCalled();
    // two more clean passes are needed
    click("Start the next pass");
    await answerPass();
    expect(learnHouse).not.toHaveBeenCalled();
    click("Start the next pass");
    await answerPass();
    expect(learnHouse).toHaveBeenCalledTimes(1);
  });

  it("a wrong answer in the last pass still resets the count", async () => {
    render(<HouseTour routeId="h1" random={seeded(4)} />);
    await walkTheTour();
    await answerPass();
    click("Start the next pass");
    await answerPass(9);
    expect(screen.getByTestId("house-streak").textContent).toContain("0 of 2");
    expect(learnHouse).not.toHaveBeenCalled();
  });

  it("a refused save is shown in words, with a way to try again", async () => {
    learnHouse.mockResolvedValueOnce({ ok: false, message: "Your house route isn't there any more. Reload the page." });
    render(<HouseTour routeId="h1" random={seeded(5)} />);
    await walkTheTour();
    await answerPass();
    click("Start the next pass");
    await answerPass();
    expect(screen.getByRole("alert").textContent).toContain("isn't there any more");
    await act(async () => {
      click("Try saving again");
    });
    expect(learnHouse).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("house-learned")).toBeTruthy();
  });
});
