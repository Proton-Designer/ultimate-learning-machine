import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const saveBookGoal = vi.fn();
vi.mock("@/app/(app)/library/[bookId]/goal-actions", () => ({ saveBookGoal: (...a: unknown[]) => saveBookGoal(...a) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
import { BookGoal, GOAL_FAILED, GOAL_HINT, GOAL_HINT_SET } from "../book-goal";
import { GoalPoints, GOAL_POINTS_FAILED, GOAL_POINTS_NONE } from "../goal-points";

beforeEach(() => saveBookGoal.mockReset());
const xp = (total: number, week: number) => ({ total, week, recall: total, freeRecall: 0, applied: 0, tests: 0 });

describe("BookGoal", () => {
  it("closed, it looks like a fold: the arrow of a summary and a line saying what is inside", () => {
    const { container, unmount } = render(<BookGoal bookId="b1" goal={null} known={[]} />);
    const summary = container.querySelector("summary")!;
    expect(summary).toHaveTextContent(`Goal for this book${GOAL_HINT}`);
    // a flex or grid summary loses the arrow the browser draws
    expect(summary.className).not.toMatch(/(^|\s)(flex|grid|inline-flex|list-none)(\s|$)/);
    unmount();
    expect(render(<BookGoal bookId="b1" goal="Calm" known={[]} />).container.querySelector("summary")).toHaveTextContent(`Goal: Calm${GOAL_HINT_SET}`);
  });
  it("saves what was typed and shows what was kept; offers the goals of other books", async () => {
    saveBookGoal.mockResolvedValue({ ok: true, goal: "Charisma" });
    const { container } = render(<BookGoal bookId="b1" goal={null} known={["Calm"]} />);
    expect(container.querySelector("datalist option")).toHaveValue("Calm");
    fireEvent.change(screen.getByLabelText("Goal"), { target: { value: " Charisma " } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Goal: Charisma")).toBeInTheDocument();
    expect(saveBookGoal).toHaveBeenCalledWith("b1", " Charisma ");
  });
  it("removing sends an empty text", async () => {
    saveBookGoal.mockResolvedValue({ ok: true, goal: null });
    render(<BookGoal bookId="b1" goal="Calm" known={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove the goal" }));
    expect(await screen.findByText("Goal for this book")).toBeInTheDocument();
    expect(saveBookGoal).toHaveBeenCalledWith("b1", "");
  });
  it("not saved: said, and the old goal stays", async () => {
    saveBookGoal.mockResolvedValue({ ok: false });
    render(<BookGoal bookId="b1" goal="Calm" known={[]} />);
    fireEvent.change(screen.getByLabelText("Goal"), { target: { value: "Other" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText(/Couldn't save the goal|try again/i)).toBeInTheDocument());
    expect(screen.getByText("Goal: Calm")).toBeInTheDocument();
  });
  it("a goal that couldn't be read is said, never shown as none", () => {
    render(<BookGoal bookId="b1" goal="failed" known={[]} />);
    expect(screen.getByText(GOAL_FAILED)).toBeInTheDocument();
  });
});

describe("GoalPoints", () => {
  it("points per goal; none yet; couldn't be read; not set up: nothing", () => {
    const r = render(<GoalPoints goals={[{ goal: "Calm", xp: xp(1250, 60), books: 2 }]} />);
    expect(screen.getByText("1,250 points, 60 in the last 7 days, 2 books")).toBeInTheDocument();
    r.rerender(<GoalPoints goals={[]} />);
    expect(screen.getByText(GOAL_POINTS_NONE)).toBeInTheDocument();
    r.rerender(<GoalPoints goals="failed" />);
    expect(screen.getByText(GOAL_POINTS_FAILED)).toBeInTheDocument();
    r.rerender(<GoalPoints goals={null} />);
    expect(screen.queryByTestId("goal-points")).not.toBeInTheDocument();
  });
});
