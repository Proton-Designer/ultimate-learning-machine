import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SAVE_TIMEOUT_MS, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

// The saves of the library, the book page and the check-ins, one by one, when ULM does not answer (P8) or the person was signed out (P13).
// Each: a plain error after the limit that says it may not have been saved, what was typed stays, the screen is usable again, and a
// signed-out person gets a sign-in link instead of "try again".

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
const never = () => new Promise<never>(() => undefined);

const renameBook = vi.fn();
const deleteBook = vi.fn();
vi.mock("@/app/(app)/library/book-actions", () => ({ renameBook: (...a: unknown[]) => renameBook(...a), deleteBook: (...a: unknown[]) => deleteBook(...a) }));
const retryBookIngestion = vi.fn();
const cancelAgentBookWork = vi.fn();
vi.mock("@/app/(app)/personal/self-mastery-actions", () => ({
  retryBookIngestion: (...a: unknown[]) => retryBookIngestion(...a),
  cancelAgentBookWork: (...a: unknown[]) => cancelAgentBookWork(...a),
  fetchSourceChunkText: vi.fn(),
}));
const recordVerdict = vi.fn();
const promoteLesson = vi.fn();
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ recordVerdict: (...a: unknown[]) => recordVerdict(...a), promoteLesson: (...a: unknown[]) => promoteLesson(...a) }));
const searchMyLibrary = vi.fn();
vi.mock("@/app/(app)/library/search-actions", () => ({ searchMyLibrary: (...a: unknown[]) => searchMyLibrary(...a) }));
const submitTeachBack = vi.fn();
const getTeachableLessons = vi.fn();
vi.mock("@/app/(app)/personal/teach-back-actions", () => ({
  submitTeachBack: (...a: unknown[]) => submitTeachBack(...a),
  getTeachableLessons: (...a: unknown[]) => getTeachableLessons(...a),
  getLessonFeedbackState: async () => ({ notes: [], pending: false }),
  markLessonFeedbackSeen: async () => undefined,
}));
const getSession = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: () => getSession() } }) }));

import { RenameBookButton } from "@/components/self-mastery/rename-book-button";
import { DeleteBookButton } from "@/components/self-mastery/delete-book-button";
import { RetryBookButton } from "@/components/self-mastery/retry-book-button";
import { AgentWorkCard } from "@/components/self-mastery/agent-work-card";
import { VerdictCard } from "@/components/promotions/verdict-card";
import { PromoteLessonSheet } from "@/components/promotions/promote-lesson-sheet";
import { SemanticSearchPanel } from "@/components/self-mastery/semantic-search-panel";
import { TeachBackPanel } from "@/components/self-mastery/teach-back-panel";

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  [renameBook, deleteBook, retryBookIngestion, cancelAgentBookWork, recordVerdict, promoteLesson, searchMyLibrary, submitTeachBack, getTeachableLessons].forEach((m) => m.mockReset());
  getSession.mockReset().mockResolvedValue({ data: { session: { access_token: "t" } } });
});
afterEach(() => {
  vi.useRealTimers();
});
const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const click = async (el: HTMLElement) => {
  await act(async () => {
    fireEvent.click(el);
  });
};
const signedOutInAnotherTab = () => getSession.mockResolvedValue({ data: { session: null } });

describe("rename", () => {
  const open = async () => {
    render(<RenameBookButton bookId="b1" title="Old title" author={null} />);
    await click(screen.getByRole("button", { name: /Rename/ }));
  };
  it("no answer: error after the limit, the typed title stays, and pressing Save again works", async () => {
    renameBook.mockReturnValueOnce(never());
    await open();
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: "New title" } });
    await click(screen.getByRole("button", { name: "Save" }));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect((screen.getByLabelText(/Title/) as HTMLInputElement).value).toBe("New title");
    renameBook.mockResolvedValue({ ok: true });
    await click(screen.getByRole("button", { name: "Save" }));
    expect(renameBook).toHaveBeenCalledTimes(2);
    expect(renameBook).toHaveBeenLastCalledWith("b1", { title: "New title", author: null });
  });
  it("signed out in another tab: says so, links to sign-in", async () => {
    renameBook.mockRejectedValue(new Error("masked"));
    signedOutInAnotherTab();
    await open();
    await click(screen.getByRole("button", { name: "Save" }));
    await pass(10);
    expect(screen.getByRole("alert")).toHaveTextContent(/signed out/);
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/login/);
  });
});

describe("delete a book", () => {
  const open = async () => {
    render(<DeleteBookButton bookId="b1" title="A book" readerOnly={false} />);
    await click(screen.getByTestId("delete-book"));
  };
  it("no answer: says the book may not have been deleted, and the person can press Delete again", async () => {
    deleteBook.mockReturnValueOnce(never());
    await open();
    await click(screen.getByTestId("confirm-delete-book"));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been deleted/);
    expect(screen.getByTestId("confirm-delete-book")).toBeEnabled();
  });
  it("signed out: sign-in link", async () => {
    deleteBook.mockRejectedValue(new Error("masked"));
    signedOutInAnotherTab();
    await open();
    await click(screen.getByTestId("confirm-delete-book"));
    await pass(10);
    expect(screen.getByRole("alert")).toHaveTextContent(/signed out/);
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
});

describe("restart a failed book / cancel agent work", () => {
  it("retry: no answer ends with a message and the button is usable again", async () => {
    retryBookIngestion.mockReturnValueOnce(never());
    render(<RetryBookButton bookId="b1" title="T" errorMessage={null} />);
    await click(screen.getByTestId("retry-book"));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect(screen.getByTestId("retry-book")).toBeEnabled();
  });
  it("retry: signed out gets a link", async () => {
    retryBookIngestion.mockRejectedValue(new Error("masked"));
    signedOutInAnotherTab();
    render(<RetryBookButton bookId="b1" title="T" errorMessage={null} />);
    await click(screen.getByTestId("retry-book"));
    await pass(10);
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
  it("cancel agent work: no answer ends with a message", async () => {
    cancelAgentBookWork.mockReturnValueOnce(never());
    render(<AgentWorkCard bookId="b1" progress={{ stage: "x", stageLabel: "Reading", done: 1, total: 4, parked: true }} />);
    await click(screen.getByRole("button", { name: "Cancel" }));
    await click(screen.getByRole("button", { name: "Yes, cancel" }));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
  });
});

describe("check-ins and trying a lesson", () => {
  const promotion = { id: "33333333-3333-4333-8333-333333333333", lessonId: "l1", lessonTitle: "Spacing", acceptedText: "Review after lunch", startedLabel: "Tuesday", timesDeferred: 0, answered: 0 };
  it("a verdict that gets no answer says it may not have been saved, keeps the note and can be pressed again (a verdict is saved once, so it cannot double)", async () => {
    recordVerdict.mockReturnValueOnce(never());
    render(<VerdictCard promotion={promotion} />);
    await click(screen.getByTestId("verdict-adopted"));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByTestId("verdict-error")).toHaveTextContent(/may not have been saved|Nothing was saved/);
    recordVerdict.mockResolvedValue({ ok: true });
    await click(screen.getByTestId("verdict-adopted"));
    expect(recordVerdict).toHaveBeenCalledTimes(2);
  });
  it("a verdict for a person signed out in another tab links to sign-in", async () => {
    recordVerdict.mockRejectedValue(new Error("masked"));
    signedOutInAnotherTab();
    render(<VerdictCard promotion={promotion} />);
    await click(screen.getByTestId("verdict-adopted"));
    await pass(10);
    expect(screen.getByTestId("verdict-error")).toHaveTextContent(/signed out/);
    expect(screen.getByRole("link", { name: "Sign in" })).toBeInTheDocument();
  });
  it("trying a lesson: no answer ends with a message and the typed words stay", async () => {
    promoteLesson.mockReturnValueOnce(never());
    render(<PromoteLessonSheet lessonId="l1" lessonTitle="Spacing" actionTemplate="When lunch ends, do this" existingPromotion={null} />);
    await click(screen.getByRole("button", { name: /Try this/ }));
    await click(screen.getByTestId("promote-submit"));
    await pass(SAVE_TIMEOUT_MS + 100);
    expect(screen.getByTestId("promote-error")).toHaveTextContent(/may not have been saved/);
    expect(screen.getByTestId("promote-submit")).toBeEnabled();
    expect(screen.getByLabelText("If this happens")).toHaveValue("lunch ends");
    expect(screen.getByLabelText("I’ll")).toHaveValue("do this");
  });
});

describe("work that takes long is not cut off early", () => {
  it("a search that answers after 40 s (past the short limit) still shows its results", async () => {
    searchMyLibrary.mockImplementation(() => new Promise((res) => setTimeout(() => res({ mode: "text", hits: [] }), 40_000)));
    render(<SemanticSearchPanel />);
    fireEvent.change(screen.getByLabelText("Search your library"), { target: { value: "spacing" } });
    await click(screen.getByRole("button", { name: "Search" }));
    await pass(40_100);
    expect(screen.getByText("No matches in your library.")).toBeInTheDocument();
    expect(SLOW_SAVE_TIMEOUT_MS).toBeGreaterThan(40_000);
  });
  it("a search that never answers ends with a message", async () => {
    searchMyLibrary.mockReturnValue(never());
    render(<SemanticSearchPanel />);
    fireEvent.change(screen.getByLabelText("Search your library"), { target: { value: "spacing" } });
    await click(screen.getByRole("button", { name: "Search" }));
    await pass(SLOW_SAVE_TIMEOUT_MS + 100);
    expect(screen.getByText(/didn't answer in time/)).toBeInTheDocument();
  });
  it("an explanation to be checked that never gets an answer keeps the text and says so", async () => {
    getTeachableLessons.mockResolvedValue([{ id: "l1", title: "Spacing" }]);
    submitTeachBack.mockReturnValue(never());
    render(<TeachBackPanel books={[{ id: "b1", title: "A book" }]} />);
    await click(screen.getByRole("button", { name: "A book" }));
    await pass(10);
    await click(screen.getByRole("button", { name: "Spacing" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Spacing reviews over time beats cramming because memory decays." } });
    await click(screen.getByRole("button", { name: "Submit" }));
    await pass(SLOW_SAVE_TIMEOUT_MS + 100);
    expect(screen.getByRole("status")).toHaveTextContent(/may not have been saved/);
    expect((screen.getByRole("textbox") as HTMLTextAreaElement).value).toContain("Spacing reviews");
  });
});
