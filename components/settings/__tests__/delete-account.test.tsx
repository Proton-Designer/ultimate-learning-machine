import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { Component, type ReactNode } from "react";
import { SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

const { actionMock } = vi.hoisted(() => ({ actionMock: vi.fn() }));
vi.mock("@/app/(app)/settings/account-actions", () => ({ deleteMyAccount: actionMock }));
const { sessionMock } = vi.hoisted(() => ({ sessionMock: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: sessionMock } }) }));

import { DeleteAccount } from "../delete-account";
import { RATING_PREFIX } from "@/lib/offline/ratings-rules";
import { waitingRatings } from "@/lib/offline/ratings";

beforeEach(() => {
  sessionMock.mockReset();
  sessionMock.mockResolvedValue({ data: { session: { access_token: "t" } } });
  actionMock.mockReset();
  actionMock.mockResolvedValue({});
});

describe("DeleteAccount", () => {
  it("is closed until opened, and opens from the keyboard-reachable summary", () => {
    render(<DeleteAccount />);
    const details = screen.getByTestId("delete-account") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(screen.getByText("Delete my account…").tagName).toBe("SUMMARY");
  });

  it("asks for the current password and the typed phrase, and sends only those two fields", async () => {
    render(<DeleteAccount />);
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "pw-12345678" } });
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "DELETE MY ACCOUNT" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete my account permanently" }));
    await waitFor(() => expect(actionMock).toHaveBeenCalledTimes(1));
    const sent = actionMock.mock.calls[0]![1] as FormData;
    expect([...sent.keys()].sort()).toEqual(["confirmation", "password"]);
    expect(sent.get("password")).toBe("pw-12345678");
    expect(sent.get("confirmation")).toBe("DELETE MY ACCOUNT");
  });

  it("shows the server's refusal as an alert and keeps the form for another try", async () => {
    actionMock.mockResolvedValue({ error: "That password isn't right. Nothing was deleted." });
    render(<DeleteAccount />);
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "wrong-pw-123" } });
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "DELETE MY ACCOUNT" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete my account permanently" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That password isn't right. Nothing was deleted.");
    expect(screen.getByRole("button", { name: "Delete my account permanently" })).toBeEnabled();
  });

  it("never says the account is deleted itself: success is the redirect to sign in", async () => {
    render(<DeleteAccount />);
    expect(screen.queryByText(/has been deleted/i)).not.toBeInTheDocument();
  });
});

describe("DeleteAccount when ULM does not answer (P8)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const fill = () => {
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "pw-12345678" } });
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "DELETE MY ACCOUNT" } });
  };

  it("never leaves 'Deleting…' up for ever: it says the account may NOT have been deleted yet, and the button works again", async () => {
    actionMock.mockReturnValue(new Promise(() => undefined));
    render(<DeleteAccount />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Delete my account permanently" }));
    expect(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been deleted yet/);
    expect(screen.getByRole("button", { name: "Delete my account permanently" })).toBeEnabled();
  });

  it("signed out in another tab: says so and links to sign-in", async () => {
    actionMock.mockRejectedValue(new Error("masked"));
    sessionMock.mockResolvedValue({ data: { session: null } });
    render(<DeleteAccount />);
    fill();
    fireEvent.click(screen.getByRole("button", { name: "Delete my account permanently" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/signed out/);
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});

/** Where the redirect after a deletion goes; in the app the router takes it. */
class Redirected extends Component<{ children: ReactNode }, { gone: boolean }> {
  state = { gone: false };
  static getDerivedStateFromError() {
    return { gone: true };
  }
  render() {
    return this.state.gone ? "redirected" : this.props.children;
  }
}

describe("DeleteAccount and ratings waiting in this browser", () => {
  const put = (id: string, owner: string) => localStorage.setItem(RATING_PREFIX + id, JSON.stringify({ v: 1, id, card: "c", rating: 3, at: Date.now(), elapsed: 0, owner, downloadedAt: "2026-12-01T00:00:00Z" }));
  const send = () => {
    fireEvent.change(screen.getByLabelText("Current password"), { target: { value: "pw-12345678" } });
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "DELETE MY ACCOUNT" } });
    fireEvent.click(screen.getByRole("button", { name: "Delete my account permanently" }));
  };
  beforeEach(() => {
    localStorage.clear();
    put("a", "me");
    put("b", "them");
  });

  it("says before that they are lost", () => {
    render(<DeleteAccount userId="me" />);
    expect(screen.getByText(/Ratings from offline practice that aren.t saved yet are lost too\./)).toBeInTheDocument();
  });
  it("a deletion that went through takes this person's ratings off the device, nobody else's", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    actionMock.mockRejectedValue(Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/login;307;" }));
    render(
      <Redirected>
        <DeleteAccount userId="me" />
      </Redirected>,
    );
    send();
    expect(await screen.findByText("redirected")).toBeInTheDocument();
    expect(waitingRatings("me")).toEqual([]);
    expect(waitingRatings("them")).toHaveLength(1);
    vi.restoreAllMocks();
  });
  it("a refused deletion keeps them", async () => {
    actionMock.mockResolvedValue({ error: "That password isn't right. Nothing was deleted." });
    render(<DeleteAccount userId="me" />);
    send();
    await screen.findByRole("alert");
    expect(waitingRatings("me")).toHaveLength(1);
  });
});
