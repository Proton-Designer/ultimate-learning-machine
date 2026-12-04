import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SAVE_TIMEOUT_MS, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReaderImportPreview } from "@/lib/reader/types";

const push = vi.fn();
const router = { push };
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const createImport = vi.fn();
const prepare = vi.fn();
const confirm = vi.fn();
const cancel = vi.fn(async (_id: string) => ({ ok: true }));
vi.mock("@/app/(app)/personal/reader-actions", () => ({
  createReaderImport: (i: unknown) => createImport(i),
  prepareReaderDoc: (id: string) => prepare(id),
  confirmReaderImport: (id: string, e: unknown) => confirm(id, e),
  cancelReaderImport: (id: string) => cancel(id),
}));
const upload = vi.fn(async (..._a: unknown[]) => ({ data: {}, error: null as { message: string } | null }));
const getSession = vi.fn(async () => ({ data: { session: { access_token: "t" } as object | null } }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { getSession: () => getSession() }, storage: { from: () => ({ uploadToSignedUrl: upload }) } }) }));

import { ImportReaderDialog, readingTimeLabel } from "../import-reader-dialog";

const PREVIEW: ReaderImportPreview = {
  bookId: "b-1",
  title: "Deep Work",
  author: "Cal Newport",
  source: "epub",
  wordCount: 61234,
  chapters: [{ title: "Intro", firstWord: 0 }, { title: "Chapter 1", firstWord: 900 }],
  sample: "The first words of the book …",
  warnings: ["2 pages had no text and were skipped."],
};

async function openWithFile(user: ReturnType<typeof userEvent.setup>, name = "deep.epub") {
  render(<ImportReaderDialog />);
  await user.click(screen.getByTestId("import-to-read-trigger"));
  await user.upload(screen.getByTestId("import-file-input") as HTMLInputElement, new File(["PK"], name));
}

const UUID = /^[0-9a-f-]{36}$/;

describe("ImportReaderDialog", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createImport.mockReset().mockResolvedValue({ ok: true, bookId: "b-1", upload: { path: "u/b-1/source.epub", token: "t", contentType: "application/epub+zip" } });
    prepare.mockReset().mockResolvedValue({ ok: true, preview: PREVIEW });
    confirm.mockReset().mockResolvedValue({ ok: true });
    upload.mockReset().mockResolvedValue({ data: {}, error: null });
  });

  it.each([["page.html", "text/html", "text/plain"], ["notes.md", "", "text/markdown"], ["deep.epub", "", "application/epub+zip"]])("%s (the browser says '%s'): what is sent carries the server's type", async (name, browsers, named) => {
    createImport.mockResolvedValue({ ok: true, bookId: "b-1", upload: { path: "u/b-1/source", token: "t", contentType: named } });
    const user = userEvent.setup({ applyAccept: false });
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.upload(screen.getByTestId("import-file-input") as HTMLInputElement, new File(["some words"], name, { type: browsers }));
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(upload).toHaveBeenCalled());
    const body = (upload.mock.calls[0] as unknown[])[2] as File;
    expect([body.type, body.name, await body.text()]).toEqual([named, name, "some words"]);
  });

  it("file: create -> upload with the server's content type -> prepare -> preview -> start reading opens /read/<id>", async () => {
    const user = userEvent.setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByTestId("import-preview")).toBeInTheDocument();
    expect(createImport).toHaveBeenCalledWith({ kind: "file", filename: "deep.epub", fileSizeBytes: 2, attemptId: expect.stringMatching(UUID) });
    expect(upload).toHaveBeenCalledWith("u/b-1/source.epub", "t", expect.any(File), { contentType: "application/epub+zip" });
    expect(screen.getByTestId("import-stats")).toHaveTextContent("61,234 words");
    expect(screen.getByText(/2 pages had no text/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Deep Work (2016)");
    await user.click(screen.getByRole("button", { name: "Start reading" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/read/b-1"));
    expect(confirm).toHaveBeenCalledWith("b-1", { title: "Deep Work (2016)", author: "Cal Newport" });
    expect(cancel).not.toHaveBeenCalled();
  });

  it("the preview's reading time uses the person's saved speed (300 when none is saved)", async () => {
    const user = userEvent.setup();
    localStorage.clear();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByTestId("import-stats")).toHaveTextContent("about 3 h 24 min at 300 words per minute");
  });

  it("... and at 600 wpm when the reader saved 600", async () => {
    const user = userEvent.setup();
    localStorage.setItem("ulm.reader.settings", JSON.stringify({ wpm: 600 }));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByTestId("import-stats")).toHaveTextContent("about 1 h 42 min at 600 words per minute");
    localStorage.clear();
  });

  it("dropping a file on the file area picks it, with the same size check as the picker", async () => {
    const user = userEvent.setup();
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    const zone = screen.getByTestId("import-dropzone");
    const small = new File(["PK"], "dropped.epub");
    fireEvent.drop(zone, { dataTransfer: { files: [small] } });
    expect(screen.getByTestId("import-file-label")).toHaveTextContent("dropped.epub");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledWith({ kind: "file", filename: "dropped.epub", fileSizeBytes: 2, attemptId: expect.stringMatching(UUID) }));
  });

  it("an oversized dropped file is refused with the size message and not selected", async () => {
    const user = userEvent.setup();
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    const big = new File(["x"], "huge.pdf");
    Object.defineProperty(big, "size", { value: 60 * 1024 * 1024 });
    fireEvent.drop(screen.getByTestId("import-dropzone"), { dataTransfer: { files: [big] } });
    expect(screen.getByRole("alert")).toHaveTextContent(/50 MB|too large|size/i);
    expect(screen.getByTestId("import-file-label")).not.toHaveTextContent("huge.pdf");
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled(); // nothing selected, so nothing to import
  });

  it("cancel in the preview deletes the import and returns to the form", async () => {
    const user = userEvent.setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("b-1"));
    expect(await screen.findByRole("button", { name: /Import$/ })).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("a typed server failure shows its message, cleans up the row and offers Try again", async () => {
    prepare.mockResolvedValue({ ok: false, message: "This PDF has no selectable text (it looks scanned). OCR isn't supported yet.", code: "no_text" });
    const user = userEvent.setup();
    await openWithFile(user, "scan.pdf");
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("OCR isn't supported yet");
    expect(cancel).toHaveBeenCalledWith("b-1");
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
  });

  it("an upload failure cleans up and shows a retryable message", async () => {
    upload.mockResolvedValue({ data: {}, error: { message: "network down" } });
    const user = userEvent.setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("upload didn't go through");
    expect(cancel).toHaveBeenCalledWith("b-1");
    expect(prepare).not.toHaveBeenCalled();
  });

  it("paste uploads the text as a plain-text blob; link needs no upload", async () => {
    const user = userEvent.setup();
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Paste" }));
    await user.type(screen.getByLabelText("Text to read"), "Some words to read.");
    createImport.mockResolvedValueOnce({ ok: true, bookId: "b-2", upload: { path: "u/b-2/source.txt", token: "t2", contentType: "text/plain" } });
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    expect(createImport).toHaveBeenLastCalledWith({ kind: "paste", attemptId: expect.stringMatching(UUID) });
    expect(upload).toHaveBeenCalledWith("u/b-2/source.txt", "t2", expect.any(Blob), { contentType: "text/plain" });
  });

  it("link: sends the url and skips the upload step", async () => {
    createImport.mockResolvedValue({ ok: true, bookId: "b-3", upload: null });
    const user = userEvent.setup();
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Link" }));
    await user.type(screen.getByLabelText("Article link"), "https://example.com/post");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    expect(createImport).toHaveBeenCalledWith({ kind: "url", url: "https://example.com/post", attemptId: expect.stringMatching(UUID) });
    expect(upload).not.toHaveBeenCalled();
  });

  it("Import stays disabled until there is something to import (positive control)", async () => {
    const user = userEvent.setup();
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    expect(screen.getByRole("button", { name: "Import" })).toBeDisabled();
  });
});

describe("readingTimeLabel", () => {
  it("formats minutes and hours", () => {
    expect(readingTimeLabel(300)).toBe("about 1 min");
    expect(readingTimeLabel(30000)).toBe("about 1 h 40 min");
    expect(readingTimeLabel(18000)).toBe("about 1 h");
  });
});

describe("a failure keeps what was typed and says so", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createImport.mockReset().mockResolvedValue({ ok: true, bookId: "b-1", upload: { path: "u/b-1/source.txt", token: "t", contentType: "text/plain" } });
    prepare.mockReset().mockResolvedValue({ ok: true, preview: PREVIEW });
    confirm.mockReset().mockResolvedValue({ ok: true });
    upload.mockReset().mockResolvedValue({ data: {}, error: null });
  });

  it("pasted text: a refused import leaves the text in the box and the message says it is still there", async () => {
    const user = userEvent.setup();
    createImport.mockResolvedValue({ ok: false, message: "That text is too long to import." });
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Paste" }));
    await user.type(screen.getByLabelText("Text to read"), "My long article");
    await user.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("too long to import");
    expect(alert).toHaveTextContent("Your text is still here.");
    expect(screen.getByLabelText("Text to read")).toHaveValue("My long article");
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled();
  });

  it("pasted text: an import that breaks half way (the call throws) also keeps the text and says so", async () => {
    const user = userEvent.setup();
    createImport.mockRejectedValue(new Error("boom"));
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Paste" }));
    await user.type(screen.getByLabelText("Text to read"), "Half-way text");
    await user.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("didn't go through");
    expect(alert).toHaveTextContent("Your text is still here.");
    expect(screen.getByLabelText("Text to read")).toHaveValue("Half-way text");
  });

  it("link: a refused address leaves the link in the box and says so", async () => {
    const user = userEvent.setup();
    createImport.mockResolvedValue({ ok: false, message: "That link points to a private or local address, which can't be imported." });
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Link" }));
    await user.type(screen.getByLabelText("Article link"), "http://localhost/x");
    await user.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("private or local");
    expect(alert).toHaveTextContent("Your link is still here.");
    expect(screen.getByLabelText("Article link")).toHaveValue("http://localhost/x");
  });

  it("file: a failed upload keeps the chosen file and cleans up the half-made import", async () => {
    const user = userEvent.setup();
    upload.mockResolvedValue({ data: {}, error: { message: "network" } });
    await openWithFile(user, "deep.txt");
    await user.click(screen.getByRole("button", { name: "Import" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("didn't go through");
    expect(alert).toHaveTextContent("Your file is still chosen.");
    expect(screen.getByTestId("import-file-label")).toHaveTextContent("deep.txt");
    expect(cancel).toHaveBeenCalledWith("b-1");
  });

  it("the preview: a failed 'Start reading' keeps the edited title and author, says so, and does not leave the page", async () => {
    const user = userEvent.setup();
    confirm.mockResolvedValue({ ok: false, message: "We couldn't add that to your library." });
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "My own title");
    await user.click(screen.getByRole("button", { name: "Start reading" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("couldn't add that");
    expect(alert).toHaveTextContent("Your title and author are still here.");
    expect(screen.getByLabelText("Title")).toHaveValue("My own title");
    expect(push).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled(); // the import is still there to try again
  });

  it("the preview: 'Start reading' where the call itself throws keeps the preview and edits, says so, and can be retried", async () => {
    const user = userEvent.setup();
    confirm.mockRejectedValueOnce(new Error("fetch failed"));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "My own title");
    await user.click(screen.getByRole("button", { name: "Start reading" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("couldn't add that");
    expect(alert).toHaveTextContent("Your title and author are still here.");
    expect(screen.getByLabelText("Title")).toHaveValue("My own title");
    expect(screen.getByRole("button", { name: "Start reading" })).toBeEnabled(); // not stuck on "Adding to your library…"
    expect(push).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Start reading" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/read/b-1"));
  });
});

describe("ImportReaderDialog when the server gives no answer (P8, P13)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    [createImport, prepare, confirm, cancel, upload, push].forEach((m) => m.mockReset());
    getSession.mockReset().mockResolvedValue({ data: { session: { access_token: "t" } } });
    createImport.mockResolvedValue({ ok: true, bookId: "b-1", upload: { path: "u/b-1/source.epub", token: "t", contentType: "application/epub+zip" } });
    prepare.mockResolvedValue({ ok: true, preview: PREVIEW });
    confirm.mockResolvedValue({ ok: true });
    cancel.mockResolvedValue({ ok: true });
    upload.mockResolvedValue({ data: {}, error: null });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const setup = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

  it("a create that never answers ends with a plain error, keeps the chosen file, and the retry carries the same attempt id (so it cannot make a second book)", async () => {
    const user = setup();
    createImport.mockReturnValueOnce(new Promise(() => undefined));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect(screen.getByRole("alert")).toHaveTextContent("Your file is still chosen.");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(2));
    const ids = createImport.mock.calls.map((c) => (c[0] as { attemptId: string }).attemptId);
    expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids[1]).toBe(ids[0]);
  });

  it("closing after an attempt that got no answer takes the unfinished import back out, by the attempt id", async () => {
    const user = setup();
    createImport.mockReturnValueOnce(new Promise(() => undefined));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    const attempt = (createImport.mock.calls[0][0] as { attemptId: string }).attemptId;
    await user.keyboard("{Escape}");
    await waitFor(() => expect(cancel).toHaveBeenCalledWith(attempt));
  });

  it("a person signed out in another tab is told so, with a sign-in link, and the file stays chosen (P13)", async () => {
    const user = setup();
    getSession.mockResolvedValue({ data: { session: null } });
    createImport.mockRejectedValueOnce(new Error("masked"));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/signed out/));
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/login/);
    expect(screen.getByRole("alert")).toHaveTextContent("Your file is still chosen.");
  });

  it("confirming that gets no answer keeps the preview, title and author, and trying again is the same request", async () => {
    const user = setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Ready to read");
    confirm.mockReturnValueOnce(new Promise(() => undefined));
    await user.click(screen.getByRole("button", { name: /Start reading/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect(screen.getByDisplayValue("Deep Work")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Start reading/ }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/read/b-1"));
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  // 15d points 1 and 2 ------------------------------------------------------------------------------------------------------------------
  const attemptOf = (n: number) => (createImport.mock.calls[n]?.[0] as { attemptId: string } | undefined)?.attemptId;
  const hang = () => createImport.mockReturnValueOnce(new Promise(() => undefined));
  const slowTimeoutOnce = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS + 100);
    });
  };
  const timeoutOnce = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
  };

  it("after a create that got no answer, picking ANOTHER file starts a new attempt and takes the old one out", async () => {
    const user = setup();
    hang();
    await openWithFile(user, "first.epub");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await timeoutOnce();
    const old = attemptOf(0);
    await user.upload(screen.getByTestId("import-file-input") as HTMLInputElement, new File(["PK2"], "second.epub"));
    await user.click(screen.getByRole("button", { name: "Import" })); // picking a file clears the error, so the button is Import again
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(2));
    expect(attemptOf(1)).not.toBe(old);
    expect((createImport.mock.calls[1][0] as { filename: string }).filename).toBe("second.epub");
    expect(cancel).toHaveBeenCalledWith(old);
  });

  it("changing the tab or the pasted text or the link also starts a new attempt", async () => {
    const user = setup();
    hang();
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Paste" }));
    await user.type(screen.getByLabelText("Text to read"), "First text");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await timeoutOnce();
    const first = attemptOf(0);
    // same tab, other text
    await user.clear(screen.getByLabelText("Text to read"));
    await user.type(screen.getByLabelText("Text to read"), "Second text");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(2));
    expect(attemptOf(1)).not.toBe(first);
    expect(cancel).toHaveBeenCalledWith(first);
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("changing the link starts a new attempt; the same link keeps the attempt", async () => {
    const user = setup();
    createImport.mockReset();
    createImport.mockReturnValueOnce(new Promise(() => undefined));
    createImport.mockReturnValueOnce(new Promise(() => undefined));
    render(<ImportReaderDialog />);
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.click(screen.getByRole("button", { name: "Link" }));
    await user.type(screen.getByLabelText("Article link"), "https://example.com/a");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await timeoutOnce();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(2));
    expect(attemptOf(1)).toBe(attemptOf(0)); // same link: same attempt
    await timeoutOnce();
    await user.clear(screen.getByLabelText("Article link"));
    await user.type(screen.getByLabelText("Article link"), "https://example.com/b");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(3));
    expect(attemptOf(2)).not.toBe(attemptOf(1));
    expect(cancel).toHaveBeenCalledWith(attemptOf(1));
  });

  it("point 2: a 'refused' answer (the server gave up on its database before the screen did) keeps the attempt id: the book may exist", async () => {
    const user = setup();
    createImport.mockResolvedValueOnce({ ok: false, message: "Something went wrong. Try again." });
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/went wrong/));
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(2));
    expect(attemptOf(1)).toBe(attemptOf(0));
  });

  it("point 2: when preparing is refused the import is taken out; the attempt id is dropped only once that is confirmed", async () => {
    const user = setup();
    prepare.mockResolvedValueOnce({ ok: false, message: "That file couldn't be read." });
    cancel.mockReturnValueOnce(new Promise(() => undefined)); // the cancel itself gets no answer
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("b-1"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/couldn't be read/));
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(createImport).toHaveBeenCalledTimes(2));
    expect(attemptOf(1)).toBe(attemptOf(0)); // the cancel was not confirmed: same attempt, so the first book is found, not duplicated
  });
  it("15d r2 point 1: once 'Start reading' was sent and got no answer, closing the dialog never deletes the book (it may be in the library already)", async () => {
    const user = setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Ready to read");
    confirm.mockReturnValueOnce(new Promise(() => undefined));
    await user.click(screen.getByRole("button", { name: /Start reading/ }));
    await timeoutOnce();
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    await user.keyboard("{Escape}");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("15d r2 point 1: ... and neither does the preview's Cancel, nor a clear refusal followed by closing", async () => {
    const user = setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Ready to read");
    confirm.mockResolvedValueOnce({ ok: false, message: "Something went wrong. Try again." });
    await user.click(screen.getByRole("button", { name: /Start reading/ }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/went wrong/));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.keyboard("{Escape}");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("15d r2 point 1 (control): before 'Start reading' was ever sent, closing from the preview still takes the unconfirmed import out", async () => {
    const user = setup();
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByText("Ready to read");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("b-1"));
  });

  it("15d r2 point 4: preparing that gave no answer, retried: goes on with the book that is there (no second create, no second upload) and shows the preview", async () => {
    const user = setup();
    prepare.mockReturnValueOnce(new Promise(() => undefined));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await slowTimeoutOnce();
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    // by now the book is 'ready' on the server: making it again would fail every time
    createImport.mockResolvedValue({ ok: false, message: "Something went wrong. Try again." });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("import-preview")).toBeInTheDocument();
    expect(createImport).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(prepare).toHaveBeenLastCalledWith("b-1");
  });

  it("15d r2 point 4: but changing the file after that starts from nothing: a new create and a new upload", async () => {
    const user = setup();
    prepare.mockReturnValueOnce(new Promise(() => undefined));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await slowTimeoutOnce();
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    await user.upload(screen.getByTestId("import-file-input") as HTMLInputElement, new File(["PK2"], "other.epub"));
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    expect(createImport).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(attemptOf(1)).not.toBe(attemptOf(0));
  });
  it("15d r2 point 4: closing the dialog forgets the stored import: the next import (even the same file) is created and uploaded from nothing", async () => {
    const user = setup();
    prepare.mockReturnValueOnce(new Promise(() => undefined));
    await openWithFile(user);
    await user.click(screen.getByRole("button", { name: "Import" }));
    await slowTimeoutOnce();
    await waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    await user.keyboard("{Escape}"); // closing takes the unfinished import out and resets
    await waitFor(() => expect(cancel).toHaveBeenCalledWith("b-1"));
    await user.click(screen.getByTestId("import-to-read-trigger"));
    await user.upload(screen.getByTestId("import-file-input") as HTMLInputElement, new File(["PK"], "deep.epub"));
    await user.click(screen.getByRole("button", { name: "Import" }));
    await screen.findByTestId("import-preview");
    expect(createImport).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledTimes(2);
  });
});
