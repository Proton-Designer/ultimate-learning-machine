import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_DOC } from "@/lib/reader/__fixtures__/sample-doc";
import { DEFAULT_READER_SETTINGS } from "@/lib/reader/types";
import { resetBodyPinForTests } from "@/lib/client/use-body-pin";

const prepare = vi.fn();
const updateSettings = vi.fn(async (_patch: unknown) => true);
const refresh = vi.fn();
const sessionSubmit = vi.fn();
vi.mock("@/app/(app)/personal/reader-actions", () => ({
  prepareReaderDoc: (id: string) => prepare(id),
  getReadingStats: async () => ({ ok: false, message: "n/a" }),
  createHighlight: async () => ({ ok: false, message: "n/a" }),
  deleteHighlight: async () => ({ ok: true }),
}));
vi.mock("@/lib/reader/unload-beacon", async (orig) => {
  const actual = await orig<typeof import("@/lib/reader/unload-beacon")>();
  return {
    ...actual,
    createSettingsSender: () => actual.createSettingsSender((p) => updateSettings(p)),
    createSessionSender: (_send: unknown, onStored?: () => void) => {
      const real = actual.createSessionSender(async () => true, onStored);
      return { ...real, submit: (p?: Parameters<typeof real.submit>[0]) => (sessionSubmit(p), real.submit(p)) };
    },
  };
});
const router = { refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const loadDoc = vi.fn();
vi.mock("@/lib/reader/doc-cache", async (orig) => ({ ...(await orig<typeof import("@/lib/reader/doc-cache")>()), loadReaderDoc: (a: unknown) => loadDoc(a), indexedDbDocCache: () => null }));

import { ReaderLoader, type ReaderLoaderProps } from "../reader-loader";
// Book mode's font comes from next/font, which only exists in a Next build.
vi.mock("next/font/google", () => ({ Literata: () => ({ className: "", style: { fontFamily: "Literata" } }) }));
// These tests drive the Fast (RSVP) view; a book never opened now starts in Book view, so each test starts in Fast.
const startInFast = (bookId = "b1") => localStorage.setItem(`ulm.reader.mode.${bookId}`, JSON.stringify("rsvp"));

const base: ReaderLoaderProps = {
  bookId: "11111111-1111-4111-8111-111111111111",
  backHref: "/library",
  title: "My Book",
  status: "ready",
  docUrl: "https://signed/doc",
  docVersion: 1,
  position: null,
  settings: DEFAULT_READER_SETTINGS,
};

describe("ReaderLoader", () => {
  beforeEach(() => {
    prepare.mockReset();
    loadDoc.mockReset();
    refresh.mockReset();
    sessionSubmit.mockReset();
    resetBodyPinForTests();
    localStorage.clear();
    startInFast(base.bookId);
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  });

  it("opens a ready book from its stored document and resumes at the server position", async () => {
    loadDoc.mockResolvedValue({ ok: true, doc: SAMPLE_DOC, fromCache: false });
    render(<ReaderLoader {...base} position={{ wordIndex: 40, clientUpdatedAt: new Date(5000).toISOString() }} />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    expect(loadDoc).toHaveBeenCalledWith(expect.objectContaining({ bookId: base.bookId, docUrl: base.docUrl }));
    expect(screen.getByTestId("reader-progress")).not.toHaveTextContent("0%");
  });

  it("retries unsent reading stretches when the connection comes back ('online'), and stops listening on unmount", async () => {
    loadDoc.mockResolvedValue({ ok: true, doc: SAMPLE_DOC, fromCache: false });
    const { unmount } = render(<ReaderLoader {...base} />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    expect(sessionSubmit).toHaveBeenCalledTimes(1); // the mount drain of stretches a closed tab left in storage
    expect(sessionSubmit).toHaveBeenCalledWith(undefined);
    act(() => void window.dispatchEvent(new Event("online")));
    expect(sessionSubmit).toHaveBeenCalledTimes(2); // positive control: the event adds one more drain
    const calls = sessionSubmit.mock.calls.length;
    unmount();
    window.dispatchEvent(new Event("online"));
    expect(sessionSubmit).toHaveBeenCalledTimes(calls);
  });

  it("shows the book's current name, not the title frozen in the stored document (a renamed book)", async () => {
    loadDoc.mockResolvedValue({ ok: true, doc: { ...SAMPLE_DOC, title: "Old frozen title" }, fromCache: true });
    const { rerender } = render(<ReaderLoader {...base} title="Renamed" />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Renamed");
    expect(screen.queryByText("Old frozen title")).toBeNull(); // positive control: the frozen title really was different
    rerender(<ReaderLoader {...base} title="Renamed again" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Renamed again");
  });

  it("builds a never-opened book first (\"Preparing for reading…\") and refreshes when ready", async () => {
    let finish!: (v: unknown) => void;
    prepare.mockReturnValue(new Promise((r) => (finish = r)));
    render(<ReaderLoader {...base} status="none" docUrl={null} />);
    expect(await screen.findByText("Preparing for reading…")).toBeInTheDocument();
    expect(prepare).toHaveBeenCalledWith(base.bookId);
    await act(async () => finish({ ok: true, preview: {} }));
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the typed message with Try again when preparing fails, and retries", async () => {
    prepare.mockResolvedValueOnce({ ok: false, message: "This PDF has no selectable text (scanned). OCR isn't supported yet." });
    render(<ReaderLoader {...base} status="none" docUrl={null} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("OCR isn't supported yet");
    prepare.mockResolvedValueOnce({ ok: true, preview: {} });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("does not re-run a failed import by itself", async () => {
    render(<ReaderLoader {...base} status="failed" docUrl={null} />);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("reports a document download failure with a way back", async () => {
    loadDoc.mockResolvedValue({ ok: false, message: "The book couldn't be downloaded. Check your connection and try again." });
    render(<ReaderLoader {...base} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be downloaded");
    expect(screen.getByRole("link", { name: "Back to library" })).toHaveAttribute("href", "/library");
  });

  it("Try again after a failed load of a ready book also asks the server for a fresh document URL", async () => {
    loadDoc.mockResolvedValueOnce({ ok: false, message: "That link expired." });
    render(<ReaderLoader {...base} />);
    const retry = await screen.findByRole("button", { name: "Try again" });
    loadDoc.mockResolvedValue({ ok: true, doc: SAMPLE_DOC, fromCache: false });
    fireEvent.click(retry);
    expect(refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
  });

  it("the server call to prepare a book throws (connection lost): says so and 'Try again' works", async () => {
    prepare.mockRejectedValueOnce(new Error("fetch failed"));
    render(<ReaderLoader {...base} status="none" docUrl={null} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be opened");
    expect(screen.queryByText("Preparing for reading…")).toBeNull();
    prepare.mockResolvedValueOnce({ ok: true, preview: {} });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("opening the stored document throws: says so and 'Try again' opens the book", async () => {
    loadDoc.mockRejectedValueOnce(new Error("indexeddb exploded"));
    render(<ReaderLoader {...base} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn't be opened");
    expect(screen.getByRole("link", { name: "Back to library" })).toHaveAttribute("href", "/library");
    loadDoc.mockResolvedValue({ ok: true, doc: SAMPLE_DOC, fromCache: false });
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
  });

  it("sends a setting changed inside the debounce window when the page is hidden, once", async () => {
    updateSettings.mockClear();
    loadDoc.mockResolvedValue({ ok: true, doc: SAMPLE_DOC, fromCache: false });
    render(<ReaderLoader {...base} />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Faster" }));
    expect(updateSettings).not.toHaveBeenCalled();
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledWith({ wpm: 325 });
    await act(async () => void (await Promise.resolve()));
    act(() => void window.dispatchEvent(new Event("pagehide")));
    expect(updateSettings).toHaveBeenCalledTimes(1); // positive control: nothing pending, nothing re-sent
  });

  it("sends pending settings when the reader unmounts", async () => {
    updateSettings.mockClear();
    loadDoc.mockResolvedValue({ ok: true, doc: SAMPLE_DOC, fromCache: false });
    const { unmount } = render(<ReaderLoader {...base} />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Slower" }));
    unmount();
    expect(updateSettings).toHaveBeenCalledWith({ wpm: 275 });
  });
});

describe("ReaderLoader: late answers never show under another book", () => {
  const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const docOf = (title: string) => ({ ...SAMPLE_DOC, title });
  beforeEach(() => {
    prepare.mockReset();
    loadDoc.mockReset();
    resetBodyPinForTests();
    localStorage.clear();
    startInFast(base.bookId);
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  });

  it("book A's document arriving after book B was opened is dropped", async () => {
    let resolveA: (v: unknown) => void = () => {};
    loadDoc.mockImplementation((a: { bookId: string }) => (a.bookId === A ? new Promise((r) => (resolveA = r)) : Promise.resolve({ ok: true, doc: docOf("Book B text"), fromCache: false })));
    const { rerender } = render(<ReaderLoader {...base} bookId={A} title="Book A" />);
    rerender(<ReaderLoader {...base} bookId={B} title="Book B" />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    await act(async () => resolveA({ ok: true, doc: docOf("Book A text"), fromCache: false })); // A answers late
    expect(screen.getByTestId("reader-root")).toBeInTheDocument();
    expect(document.body.textContent).toContain("Book B");
    expect(document.body.textContent).not.toContain("Book A");
  });

  it("while book B is still opening, book A's finished page is not shown under it", async () => {
    loadDoc.mockImplementation((a: { bookId: string }) => (a.bookId === A ? Promise.resolve({ ok: true, doc: docOf("Book A text"), fromCache: false }) : new Promise(() => {})));
    const { rerender } = render(<ReaderLoader {...base} bookId={A} title="Book A" />);
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    rerender(<ReaderLoader {...base} bookId={B} title="Book B" />);
    expect(screen.queryByTestId("reader-root")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Opening");
    expect(document.body.textContent).not.toContain("Book A");
  });

  it("a book still being prepared: its late 'ready' does not refresh the page for the next book", async () => {
    let finishA: (v: unknown) => void = () => {};
    prepare.mockImplementation((id: string) => (id === A ? new Promise((r) => (finishA = r)) : Promise.resolve({ ok: false, message: "B failed" })));
    const { rerender } = render(<ReaderLoader {...base} bookId={A} status="none" docUrl={null} title="Book A" />);
    rerender(<ReaderLoader {...base} bookId={B} status="none" docUrl={null} title="Book B" />);
    await screen.findByText("B failed");
    refresh.mockClear();
    await act(async () => finishA({ ok: true, preview: {} }));
    expect(refresh).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("B failed");
  });

  it("a book A call that throws after book B was opened does not put a failure under book B", async () => {
    let failA: (e: unknown) => void = () => {};
    prepare.mockImplementation((id: string) => (id === A ? new Promise((_r, rej) => (failA = rej)) : new Promise(() => {})));
    const { rerender } = render(<ReaderLoader {...base} bookId={A} status="none" docUrl={null} title="Book A" />);
    rerender(<ReaderLoader {...base} bookId={B} status="none" docUrl={null} title="Book B" />);
    await act(async () => failA(new Error("offline")));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Preparing");
  });

  it("the same book got ready while an earlier prepare call was still out: that call failing late does not cover the open book", async () => {
    let failFirst: (e: unknown) => void = () => {};
    prepare.mockImplementation(() => new Promise((_r, rej) => (failFirst = rej)));
    loadDoc.mockResolvedValue({ ok: true, doc: docOf("Book A text"), fromCache: false });
    const { rerender } = render(<ReaderLoader {...base} bookId={A} status="none" docUrl={null} title="Book A" />);
    rerender(<ReaderLoader {...base} bookId={A} status="ready" docUrl="https://signed/doc" title="Book A" />); // the page refreshed: now ready
    await waitFor(() => expect(screen.getByTestId("reader-root")).toBeInTheDocument());
    await act(async () => failFirst(new Error("offline")));
    expect(screen.getByTestId("reader-root")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
