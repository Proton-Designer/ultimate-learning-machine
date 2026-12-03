import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const endOne = vi.fn();
const endAll = vi.fn();
vi.mock("@/app/(app)/settings/connection-actions", () => ({ endMyConnection: (id: string) => endOne(id), endAllMyConnections: () => endAll() }));

import { ConnectedApps, type ConnectionItem } from "../connected-apps";

const claude: ConnectionItem = { id: "id-claude", appName: "Claude", host: "claude.ai", permissions: ["Read your books, lessons, cards and review history"], createdText: "Connected 1 Dec 2026", lastUsedText: "used 3 hours ago", dormant: false };
const gpt: ConnectionItem = { id: "id-gpt", appName: "ChatGPT", host: null, permissions: ["Read your books, lessons, cards and review history", "Do AI work for ULM, such as writing answer feedback and grading teach-backs"], createdText: "Connected 2 Dec 2026", lastUsedText: "never used", dormant: false };
const initial = (c: ConnectionItem[]) => ({ ok: true as const, connections: c });

beforeEach(() => {
  endOne.mockReset();
  endAll.mockReset();
});

describe("what the screen says", () => {
  it("each connection: the app, its website, what it may do in plain words, when it was made and last used", () => {
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    const rows = screen.getAllByTestId("connection");
    expect(rows).toHaveLength(2);
    expect(within(rows[0]!).getByTestId("connection-name")).toHaveTextContent("Claude");
    expect(within(rows[0]!).getByTestId("connection-host")).toHaveTextContent("From claude.ai");
    expect(rows[0]).toHaveTextContent("Read your books, lessons, cards and review history");
    expect(within(rows[0]!).getByTestId("connection-when")).toHaveTextContent("Connected 1 Dec 2026 · used 3 hours ago");
    expect(within(rows[1]!).queryByTestId("connection-host")).toBeNull(); // an unknown website is not invented
    expect(rows[1]).toHaveTextContent("Do AI work for ULM");
    expect(within(rows[1]!).getByTestId("connection-when")).toHaveTextContent("never used");
  });
  it("an app whose access has run out but that can renew it is listed, said as 'not used for a while', and can be ended", () => {
    render(<ConnectedApps initial={initial([{ ...claude, dormant: true }, gpt])} connectorOn />);
    const rows = screen.getAllByTestId("connection");
    expect(within(rows[0]!).getByTestId("connection-dormant")).toHaveTextContent("Not used for a while");
    expect(within(rows[0]!).getByTestId("connection-dormant")).toHaveTextContent("can still renew");
    expect(within(rows[0]!).getByRole("button", { name: "End access for Claude" })).toBeEnabled();
    expect(within(rows[1]!).queryByTestId("connection-dormant")).toBeNull();
  });
  it("none connected, connector on: says so plainly, offers nothing to end", () => {
    render(<ConnectedApps initial={initial([])} connectorOn />);
    expect(screen.getByTestId("connections-none")).toHaveTextContent("No AI apps are connected to your account.");
    expect(screen.queryByTestId("connector-off")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("connector off: says so plainly (with or without old connections), and the old ones can still be ended", () => {
    const { unmount } = render(<ConnectedApps initial={initial([])} connectorOn={false} />);
    expect(screen.getByTestId("connector-off")).toHaveTextContent("switched off on this server");
    expect(screen.getByTestId("connections-none")).toBeVisible();
    unmount();
    render(<ConnectedApps initial={initial([claude])} connectorOn={false} />);
    expect(screen.getByTestId("connector-off")).toHaveTextContent("you can still end them");
    expect(screen.getByRole("button", { name: "End access for Claude" })).toBeEnabled();
  });
  it("could not load: says so, does not claim there are none", () => {
    render(<ConnectedApps initial={{ ok: false }} connectorOn />);
    expect(screen.getByTestId("connections-load-failed")).toHaveTextContent("couldn't load");
    expect(screen.queryByTestId("connections-none")).toBeNull();
  });
  it("after a password change that could not end the apps: a plain warning, not a success", () => {
    render(<ConnectedApps initial={initial([claude])} connectorOn passwordNotice />);
    const n = screen.getByTestId("connections-password-notice");
    expect(n).toHaveTextContent("password was changed, but we couldn't end your connected AI apps");
    expect(n).toHaveAttribute("role", "alert");
    expect(n.textContent).not.toMatch(/were ended|has been ended/i);
  });
  it("without that notice nothing like it is shown", () => {
    render(<ConnectedApps initial={initial([claude])} connectorOn />);
    expect(screen.queryByTestId("connections-password-notice")).toBeNull();
  });
});

describe("ending one: asks first, then does it", () => {
  it("the first press only asks; nothing is sent; 'Keep it' backs out", async () => {
    const user = userEvent.setup();
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    const ask = screen.getByRole("group", { name: "End Claude?" });
    expect(ask).toHaveTextContent("End Claude's access? It stops working at once");
    expect(endOne).not.toHaveBeenCalled();
    await user.click(within(ask).getByRole("button", { name: "Keep it" }));
    expect(screen.queryByRole("group", { name: "End Claude?" })).toBeNull();
    expect(endOne).not.toHaveBeenCalled();
    expect(screen.getAllByTestId("connection")).toHaveLength(2);
  });
  it("the second press ends exactly that connection (its id), removes it, and shows the server's words", async () => {
    const user = userEvent.setup();
    endOne.mockResolvedValue({ ok: true, ended: 1, message: "Ended. That app can no longer use your ULM account." });
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for ChatGPT" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    await waitFor(() => expect(screen.getAllByTestId("connection")).toHaveLength(1));
    expect(endOne).toHaveBeenCalledExactlyOnceWith("id-gpt");
    expect(screen.getByTestId("connection-name")).toHaveTextContent("Claude");
    expect(screen.getByTestId("connections-message")).toHaveTextContent("ChatGPT: Ended. That app can no longer use your ULM account.");
    expect(endAll).not.toHaveBeenCalled();
  });
  it("a refusal keeps the connection on the screen and says it may still be connected; nothing says 'Ended'", async () => {
    const user = userEvent.setup();
    endOne.mockResolvedValue({ ok: false, ended: 0, message: "That didn't work, so the app may still be connected. Try again." });
    render(<ConnectedApps initial={initial([claude])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    const msg = await screen.findByTestId("connections-message");
    expect(msg).toHaveAttribute("role", "alert");
    expect(msg).toHaveTextContent("may still be connected");
    expect(screen.getAllByTestId("connection")).toHaveLength(1);
    expect(msg.textContent).not.toMatch(/^Ended|Claude: Ended/);
  });
  it("ended only in part (the server says not ok): the app STAYS on the screen, so it can be pressed again, and the problem is said", async () => {
    const user = userEvent.setup();
    endOne.mockResolvedValueOnce({ ok: false, ended: 1, message: "Access was ended, but we could not remove a sign-in the app may have started, so it could connect again within two minutes. Press End again." });
    endOne.mockResolvedValueOnce({ ok: true, ended: 0, message: "That connection was already ended." });
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    expect(await screen.findByTestId("connections-message")).toHaveTextContent("Press End again");
    expect(screen.getByTestId("connections-message")).toHaveAttribute("role", "alert");
    expect(screen.getAllByTestId("connection")).toHaveLength(2);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    await waitFor(() => expect(screen.getAllByTestId("connection")).toHaveLength(1));
    expect(endOne).toHaveBeenCalledTimes(2);
  });
  it("after a password change that could not sign out the other devices, the section says so (and only then)", () => {
    const { unmount } = render(<ConnectedApps initial={initial([])} connectorOn />);
    expect(screen.queryByTestId("sessions-password-notice")).toBeNull();
    unmount();
    render(<ConnectedApps initial={initial([])} connectorOn sessionsNotice />);
    expect(screen.getByTestId("sessions-password-notice")).toBeVisible();
    expect(screen.getByTestId("sessions-password-notice")).toHaveTextContent("couldn't sign out your other devices");
    expect(screen.queryByTestId("connections-password-notice")).toBeNull();
  });
  it("a call that throws or never answers: the connection stays and the message says it may still be connected (ending is safe to repeat)", async () => {
    const user = userEvent.setup();
    endOne.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ConnectedApps initial={initial([claude])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("may still be connected"));
    expect(screen.getAllByTestId("connection")).toHaveLength(1);
    endOne.mockResolvedValue({ ok: true, ended: 1, message: "Ended." });
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    await waitFor(() => expect(screen.queryAllByTestId("connection")).toHaveLength(0));
    expect(screen.getByTestId("connections-none")).toBeVisible();
  });
  it("one that was already ended (another tab) leaves the list too, said as such", async () => {
    const user = userEvent.setup();
    endOne.mockResolvedValue({ ok: true, ended: 0, message: "That connection was already ended." });
    render(<ConnectedApps initial={initial([claude])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    expect(await screen.findByTestId("connections-message")).toHaveTextContent("already ended");
    expect(screen.queryAllByTestId("connection")).toHaveLength(0);
  });
  it("while ending, the buttons cannot be pressed twice", async () => {
    const user = userEvent.setup();
    let release!: (v: unknown) => void;
    endOne.mockReturnValue(new Promise((r) => (release = r)));
    render(<ConnectedApps initial={initial([claude])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End access for Claude" }));
    await user.click(screen.getByRole("button", { name: "Yes, end it" }));
    expect(screen.getByRole("button", { name: "Ending…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Keep it" })).toBeDisabled();
    expect(endOne).toHaveBeenCalledTimes(1);
    release({ ok: true, ended: 1, message: "Ended." });
    await waitFor(() => expect(screen.queryAllByTestId("connection")).toHaveLength(0));
  });
});

describe("ending all: asks first, then does it", () => {
  it("is offered only when there is something to end", () => {
    const { unmount } = render(<ConnectedApps initial={initial([])} connectorOn />);
    expect(screen.queryByRole("button", { name: "End all connections" })).toBeNull();
    unmount();
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    expect(screen.getByRole("button", { name: "End all connections" })).toBeVisible();
  });
  it("asks with the number, 'Keep them' backs out, 'Yes, end all' ends all and clears the list", async () => {
    const user = userEvent.setup();
    endAll.mockResolvedValue({ ok: true, ended: 2, message: "Ended all 2 connections. Those apps can no longer use your ULM account." });
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End all connections" }));
    const ask = screen.getByRole("group", { name: "End all connections?" });
    expect(ask).toHaveTextContent("End all 2 connections?");
    await user.click(within(ask).getByRole("button", { name: "Keep them" }));
    expect(endAll).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "End all connections" }));
    await user.click(screen.getByRole("button", { name: "Yes, end all" }));
    await waitFor(() => expect(screen.queryAllByTestId("connection")).toHaveLength(0));
    expect(endAll).toHaveBeenCalledTimes(1);
    expect(endOne).not.toHaveBeenCalled();
    expect(screen.getByTestId("connections-message")).toHaveTextContent("Ended all 2 connections.");
    expect(screen.getByTestId("connections-none")).toBeVisible();
  });
  it("a failure keeps every connection on the screen and says they may still be connected", async () => {
    const user = userEvent.setup();
    endAll.mockResolvedValue({ ok: false, ended: 1, message: "The apps were cut off, but we could not finish clearing their sign-in keys. Try again." });
    render(<ConnectedApps initial={initial([claude, gpt])} connectorOn />);
    await user.click(screen.getByRole("button", { name: "End all connections" }));
    await user.click(screen.getByRole("button", { name: "Yes, end all" }));
    expect(await screen.findByTestId("connections-message")).toHaveAttribute("role", "alert");
    expect(screen.getAllByTestId("connection")).toHaveLength(2);
  });
});
