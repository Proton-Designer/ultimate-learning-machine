import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
const acts = vi.hoisted(() => Object.fromEntries(["makeGroup", "joinGroup", "leaveGroup", "changeGroupCode", "removeMember", "showMyPoints", "shareBook", "stopSharingBook"].map((n) => [n, vi.fn()])));
vi.mock("@/app/(app)/library/shared/actions", () => acts);
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: async () => ({ data: { session: {} } }) } }) }));
import { SharedLibrary } from "../shared-library";
import { leaderboard, type Group } from "@/lib/groups/rules";
import { ABOUT, CUT, FAILURE_WORDS, LEAVE, LEAVE_OWNER, NO_SUCH_CODE, NOT_SAVED, POINTS_FAILED } from "@/lib/groups/words";

const member = (userId: string, name: string, points: number | null = null, week: number | null = null) => ({ userId, name, showPoints: points !== null, points, week });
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
const show = (groups: Group[], over = {}) => render(<SharedLibrary me="me" groups={groups} codes={{ g1: "ABCDE12345ABCDE12345" }} books={[{ id: "k3", title: "Mine" }]} pointsFailed={false} {...over} />);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  for (const f of Object.values(acts)) f.mockReset().mockResolvedValue({ ok: true });
});

describe("leaderboard", () => {
  it("ranks only those who show points: this week, then all, then name", () => {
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
  it("the leaderboard lists only shown points; turning them off is one press; not up to date is said", async () => {
    show([group()], { pointsFailed: true });
    expect(screen.getByTestId("leaderboard").textContent).toBe("Bea: 3 in the last 7 days, 5 in allAnn (you): 1 in the last 7 days, 10 in all");
    expect(screen.getByText(POINTS_FAILED)).toBeInTheDocument();
    press("Hide my points here");
    await waitFor(() => expect(acts.showMyPoints).toHaveBeenCalledWith("g1", false));
  });
  it("only the owner sees the code and can remove people; removing and leaving ask first", async () => {
    const { unmount } = show([group()]);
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
    press("Change the code");
    expect(await screen.findByText(FAILURE_WORDS.not_allowed)).toBeInTheDocument();
    acts.changeGroupCode.mockRejectedValue(new Error("gone"));
    press("Change the code");
    expect(await screen.findByText(NOT_SAVED)).toBeInTheDocument();
  });
});
