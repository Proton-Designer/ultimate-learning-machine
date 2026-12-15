import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const acts = vi.hoisted(() => Object.fromEntries(["makeGroup", "joinGroup", "leaveGroup", "changeGroupCode", "removeMember", "showMyPoints", "showMyReading", "shareBook", "stopSharingBook"].map((n) => [n, vi.fn()])));
vi.mock("@/app/(app)/library/shared/actions", () => acts);
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
import { SharedLibrary } from "../shared-library";
import { leaderboard, type Group, type GroupMember } from "@/lib/groups/rules";
import { ABOUT, CUT, FAILURE_WORDS, LEAVE, LEAVE_OWNER, NO_BOARD, NO_READING, NO_SUCH_CODE, NOT_SAVED, POINTS_FAILED, POINTS_NUDGE, READING_NUDGE } from "@/lib/groups/words";

const member = (userId: string, name: string, points: number | null = null, week: number | null = null, over: Partial<GroupMember> = {}): GroupMember => ({
  userId,
  name,
  showPoints: points !== null,
  points,
  week,
  month: week === null ? null : week * 2,
  showReading: false,
  reading: null,
  updatedAt: null,
  ...over,
});
const group = (over: Partial<Group> = {}): Group => ({
  id: "g1",
  name: "Readers",
  isOwner: true,
  members: [member("me", "Ann", 10, 1), member("b", "Bea", 5, 3), member("c", "Cy")],
  books: [
    { userId: "me", bookId: "k1", title: "Deep Work", ideas: [{ title: "Focus", claim: "Focus wins" }], sharedAt: "" },
    { userId: "b", bookId: "k2", title: "Grit", ideas: [], sharedAt: "" },
  ],
  ...over,
});
const show = (groups: Group[], over = {}) =>
  render(<SharedLibrary me="me" groups={groups} codes={{ g1: "ABCDE12345ABCDE12345" }} books={[{ id: "k3", title: "Mine" }]} pointsFailed={false} periods={{ weekDaysLeft: 5, monthResets: "Jan 1" }} {...over} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  for (const f of Object.values(acts)) f.mockReset().mockResolvedValue({ ok: true });
});

describe("leaderboard", () => {
  it("ranks only those who show points: this week, then all, then name (week by default)", () => {
    expect(leaderboard([member("1", "Z", 9, 1), member("2", "Y", 1, 5), member("3", "X"), member("4", "B", 9, 1), member("5", "A", 8, 1)]).map((m) => m.name)).toEqual(["Y", "B", "Z", "A"]);
  });
});

describe("SharedLibrary", () => {
  it("without a group: says what it is and offers only making or joining, both needing a name", () => {
    show([]);
    expect(screen.getByText(ABOUT)).toBeInTheDocument();
    expect(screen.queryByTestId("group")).toBeNull();
    expect(screen.getByRole("button", { name: "Make the group" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/name others in the group see/), { target: { value: "Ann" } });
    expect(screen.getByRole("button", { name: "Make the group" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/New group/), { target: { value: "Readers" } });
    press("Make the group");
    expect(acts.makeGroup).toHaveBeenCalledWith("Readers", "Ann");
  });
  it("a wrong code is said where it was typed and the code stays", async () => {
    acts.joinGroup.mockResolvedValue({ ok: false, why: "no_such_code" });
    show([]);
    fireEvent.change(screen.getByLabelText(/name others in the group see/), { target: { value: "Ann" } });
    fireEvent.change(screen.getByLabelText(/Code of a group/), { target: { value: "abc" } });
    press("Join");
    expect(await screen.findByText(NO_SUCH_CODE)).toBeInTheDocument();
    expect(screen.getByLabelText(/Code of a group/)).toHaveValue("abc");
  });
  it("shows the copies, who shared them, and lets only the own copy be taken back", async () => {
    show([group()]);
    expect(screen.getByText("1 idea, shared by you")).toBeInTheDocument();
    expect(screen.getByText("0 ideas, shared by Bea")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Stop sharing Grit" })).toBeNull();
    press("Stop sharing Deep Work");
    await waitFor(() => expect(acts.stopSharingBook).toHaveBeenCalledWith("g1", "k1"));
  });
  it("shares a chosen book", async () => {
    show([group()]);
    expect(screen.getByRole("button", { name: "Share with this group" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Share one of your books"), { target: { value: "k3" } });
    press("Share with this group");
    await waitFor(() => expect(acts.shareBook).toHaveBeenCalledWith("g1", "k3"));
  });
  it("the leaderboard: a podium of shown points this week, a crown on first, not up to date is said; the switch turns mine off", async () => {
    show([group()], { pointsFailed: true });
    expect(within(screen.getByTestId("podium-1")).getByText("Bea")).toBeInTheDocument();
    expect(within(screen.getByTestId("podium-1")).getByLabelText("First place")).toBeInTheDocument();
    expect(within(screen.getByTestId("podium-2")).getByText("Ann (you)")).toBeInTheDocument();
    expect(screen.queryByTestId("podium-3")).toBeNull();
    expect(screen.getByTestId("leaderboard").textContent).not.toContain("Cy");
    expect(screen.getByTestId("resets").textContent).toBe("Resets Monday · 5 days left");
    expect(screen.getByText(POINTS_FAILED)).toBeInTheDocument();
    expect(screen.queryByText(POINTS_NUDGE)).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Show my points here" }));
    await waitFor(() => expect(acts.showMyPoints).toHaveBeenCalledWith("g1", false));
  });
  it("This month ranks by the month and says when it resets", () => {
    const members = [member("me", "Ann", 10, 1, { month: 90 }), member("b", "Bea", 5, 3, { month: 4 })];
    show([group({ members })]);
    expect(within(screen.getByTestId("podium-1")).getByText("Bea")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "This month" }));
    expect(screen.getByRole("tab", { name: "This month" })).toHaveAttribute("aria-selected", "true");
    expect(within(screen.getByTestId("podium-1")).getByText("Ann (you)")).toBeInTheDocument();
    expect(within(screen.getByTestId("podium-1")).getByText("90 points")).toBeInTheDocument();
    expect(screen.getByTestId("resets").textContent).toBe("Resets Jan 1");
  });
  it("from 4th place on, a list, with my row marked", () => {
    const members = [member("a", "A", 1, 40), member("b", "B", 1, 30), member("c", "C", 1, 20), member("me", "Ann", 1, 10), member("e", "E", 1, 5)];
    show([group({ members })]);
    const rows = within(screen.getByTestId("leaderboard-rest")).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["4Ann (you)10", "5E5"]);
    expect(rows[0]).toHaveAttribute("data-me", "true");
    expect(rows[1]).not.toHaveAttribute("data-me");
  });
  it("nobody showing points: plain words, and a nudge on my switch, which is off", async () => {
    show([group({ members: [member("me", "Ann"), member("b", "Bea")] })]);
    expect(screen.getByText(NO_BOARD)).toBeInTheDocument();
    expect(screen.queryByTestId("podium")).toBeNull();
    expect(screen.getByText(POINTS_NUDGE)).toBeInTheDocument();
    const sw = screen.getByRole("switch", { name: "Show my points here" });
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    await waitFor(() => expect(acts.showMyPoints).toHaveBeenCalledWith("g1", true));
  });
  it("Reading now: each sharing member's book, a bar, % and words today; off by default with a nudge", async () => {
    const members = [
      member("me", "Ann"),
      member("b", "Bea", null, null, { showReading: true, reading: { title: "Deep Work", pct: 42, wordsToday: 3149 } }),
      member("c", "Cy", null, null, { showReading: true, reading: { title: null, pct: null, wordsToday: 0 } }),
      member("d", "Di", null, null, { showReading: false }),
    ];
    show([group({ members })]);
    const rows = within(screen.getByTestId("reading-now")).getAllByTestId("reader-row");
    expect(rows).toHaveLength(2);
    expect(rows[0]!.textContent).toContain("Deep Work");
    expect(rows[0]!.textContent).toContain("42% · 3.1k words today");
    expect(within(rows[0]!).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "42");
    expect(rows[1]!.textContent).toContain("Not reading a book in ULM yet");
    expect(within(rows[1]!).queryByRole("progressbar")).toBeNull();
    expect(screen.getByText(READING_NUDGE)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("switch", { name: "Show my reading here" }));
    await waitFor(() => expect(acts.showMyReading).toHaveBeenCalledWith("g1", true));
  });
  it("Reading now with nobody sharing says so", () => {
    show([group()]);
    expect(screen.getByText(NO_READING)).toBeInTheDocument();
  });
  it("only the owner sees the code and can remove people; removing and leaving ask first", async () => {
    const { unmount } = show([group()]);
    expect(screen.queryByTestId("group-code")).toBeNull();
    press("Invite");
    expect(screen.getByTestId("group-code").textContent).toBe("ABCDE-12345-ABCDE-12345");
    press("Remove Bea");
    expect(acts.removeMember).not.toHaveBeenCalled();
    press(/Yes, remove Bea/);
    await waitFor(() => expect(acts.removeMember).toHaveBeenCalledWith("g1", "b"));
    expect(screen.queryByRole("button", { name: "Remove Ann" })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name: "End this group" })).toBeEnabled());
    press("End this group");
    expect(screen.getByText(LEAVE_OWNER)).toBeInTheDocument();
    expect(acts.leaveGroup).not.toHaveBeenCalled();
    press("Yes, end this group");
    await waitFor(() => expect(acts.leaveGroup).toHaveBeenCalledWith("g1"));
    unmount();
    show([group({ isOwner: false })], { codes: {} });
    expect(screen.queryByTestId("group-code")).toBeNull();
    expect(screen.queryByRole("button", { name: "Invite" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Bea" })).toBeNull();
    press("Leave this group");
    expect(screen.getByText(LEAVE)).toBeInTheDocument();
  });
  it("says when there may be more shared books than are shown", () => {
    show([group()], { cut: true });
    expect(screen.getByText(CUT)).toBeInTheDocument();
  });
  it("buttons that hold a title or a name wrap and grow, also on a phone, where buttons have a fixed height", () => {
    show([group()]);
    press("Remove Bea");
    for (const name of ["Stop sharing Deep Work", /Yes, remove Bea/, "Remove Cy"]) expect(screen.getByRole("button", { name }).className.split(" ")).toEqual(expect.arrayContaining(["whitespace-normal", "h-auto", "max-sm:h-auto"]));
  });
  it("a refusal and a missing answer are said, in plain words", async () => {
    acts.changeGroupCode.mockResolvedValue({ ok: false, why: "not_allowed" });
    show([group()]);
    press("Invite");
    press("Change the code");
    expect(await screen.findByText(FAILURE_WORDS.not_allowed)).toBeInTheDocument();
    acts.changeGroupCode.mockRejectedValue(new Error("gone"));
    press("Change the code");
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
  });
});
