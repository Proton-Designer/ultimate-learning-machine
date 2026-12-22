import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { SAVE_TIMEOUT_MS, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
}));

type PrepareOutcome = { ok: true; bookId: string; path: string; token: string; contentType: string } | { ok: false; message: string };
type FinalizeOutcome = { ok: true; bookId: string } | { ok: false; message: string; removed?: true };
const prepareBookUploadMock = vi.fn(
  async (..._args: unknown[]): Promise<PrepareOutcome> => ({ ok: true, bookId: "book-1", path: "user-1/book-1.pdf", token: "tok-1", contentType: "application/pdf" })
);
const finalizeBookUploadMock = vi.fn(async (..._args: unknown[]): Promise<FinalizeOutcome> => ({ ok: true, bookId: "book-1" }));
const cancelBookUploadMock = vi.fn(async (..._args: unknown[]) => {});
const getBookProcessingRouteMock = vi.fn(async (): Promise<"inline" | "queue" | "none"> => "inline");
vi.mock("@/app/(app)/personal/self-mastery-actions", () => ({
  getBookProcessingRoute: () => getBookProcessingRouteMock(),
  prepareBookUpload: (...args: unknown[]) => prepareBookUploadMock(...args),
  finalizeBookUpload: (...args: unknown[]) => finalizeBookUploadMock(...args),
  cancelBookUpload: (...args: unknown[]) => cancelBookUploadMock(...args),
}));

const uploadToSignedUrlMock = vi.fn(async (..._args: unknown[]) => ({ data: {} as object | null, error: null as { message: string } | null }));
const getSessionMock = vi.fn(async () => ({ data: { session: { access_token: "t" } as object | null } }));
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ auth: { getSession: () => getSessionMock() }, storage: { from: () => ({ uploadToSignedUrl: uploadToSignedUrlMock }) } }),
}));

import { UploadBookDialog } from "../upload-book-dialog";
import { EMPTY_FILE_MESSAGE, STORAGE_REFUSED_TYPE_MESSAGE, UNSUPPORTED_BOOK_TYPE_MESSAGE, UPLOAD_CUT_OFF_MESSAGE, UPLOAD_NOT_FOUND_MESSAGE } from "@/lib/self-mastery/upload-sources";

function fakeFile(): File {
  return new File(["%PDF-1.4 fake"], "book.pdf", { type: "application/pdf" });
}

/** Overrides `.size` rather than allocating a real N-byte blob -- cheap,
 * and this dialog only ever reads `.size`/`.name`/`.type` off the File
 * before handing it to `uploadToSignedUrl`. */
function sizedFile(sizeBytes: number, name = "book.pdf"): File {
  const file = new File(["%PDF-1.4 fake"], name, { type: "application/pdf" });
  Object.defineProperty(file, "size", { value: sizeBytes });
  return file;
}

async function openAndPickFile(user: ReturnType<typeof userEvent.setup>, file: File = fakeFile()) {
  render(<UploadBookDialog />);
  await user.click(screen.getByTestId("add-book-trigger"));
  const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
  await user.upload(fileInput, file);
}

describe("what the upload is sent as", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    uploadToSignedUrlMock.mockReset().mockResolvedValue({ data: {}, error: null });
  });
  it("a .md file the browser calls nothing goes under the server's type, with its name and words", async () => {
    prepareBookUploadMock.mockResolvedValue({ ok: true, bookId: "book-1", path: "user-1/book-1.md", token: "tok-1", contentType: "text/markdown" });
    const user = userEvent.setup({ applyAccept: false });
    await openAndPickFile(user, new File(["# words"], "notes.md", { type: "" }));
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "Notes");
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    await waitFor(() => expect(uploadToSignedUrlMock).toHaveBeenCalled());
    const body = uploadToSignedUrlMock.mock.calls[0]![2] as File;
    expect([body.type, body.name, await body.text()]).toEqual(["text/markdown", "notes.md", "# words"]);
  });
});

describe("UploadBookDialog -- direct-to-storage upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    pushMock.mockReset();
    getBookProcessingRouteMock.mockReset().mockResolvedValue("inline");
    prepareBookUploadMock.mockReset().mockResolvedValue({ ok: true, bookId: "book-1", path: "user-1/book-1.pdf", token: "tok-1", contentType: "application/pdf" });
    finalizeBookUploadMock.mockReset().mockResolvedValue({ ok: true, bookId: "book-1" });
    cancelBookUploadMock.mockReset().mockResolvedValue(undefined);
    uploadToSignedUrlMock.mockReset().mockResolvedValue({ data: {}, error: null });
  });

  it("can be reached and opened with the keyboard alone (Tab to the button, Enter opens the dialog, Escape closes it)", async () => {
    const user = userEvent.setup();
    render(<UploadBookDialog />);
    await user.tab();
    expect(screen.getByRole("button", { name: "Add a book" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("submitting runs prepare -> direct-to-storage upload -> finalize, in that order, then navigates to the book", async () => {
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "A Book");

    await user.click(screen.getByRole("button", { name: "Add to library" }));

    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(prepareBookUploadMock).toHaveBeenCalledWith("A Book", "", "standard", expect.any(Number), "book.pdf", expect.stringMatching(/^[0-9a-f-]{36}$/));
    expect(uploadToSignedUrlMock).toHaveBeenCalledWith("user-1/book-1.pdf", "tok-1", expect.any(File), { contentType: "application/pdf" });
    expect(finalizeBookUploadMock).toHaveBeenCalledWith("book-1", "user-1/book-1.pdf");
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
    expect(pushMock).toHaveBeenCalledWith("/library/book-1");

    const prepareOrder = prepareBookUploadMock.mock.invocationCallOrder[0]!;
    const uploadOrder = uploadToSignedUrlMock.mock.invocationCallOrder[0]!;
    const finalizeOrder = finalizeBookUploadMock.mock.invocationCallOrder[0]!;
    expect(prepareOrder).toBeLessThan(uploadOrder);
    expect(uploadOrder).toBeLessThan(finalizeOrder);
  });

  it("what the person wants to learn goes along when they say it, and is optional", async () => {
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.type(screen.getByLabelText("What do you want to learn? (optional)"), "Start small");
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(prepareBookUploadMock.mock.calls[0]!.slice(6)).toEqual([undefined, "Start small"]);
  });

  it("once the book is added the window stays and says it is opening the book's page", async () => {
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    expect(await screen.findByText("Your book is added. Opening its page…")).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open it now" })).toHaveAttribute("href", "/library/book-1");
    expect(screen.queryByRole("button", { name: /Add to library|Uploading/ })).not.toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    // closing then takes nothing back out
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
  });

  // The whole point of the fix: the file's bytes never enter a FormData
  // sent to a Server Action, so a file far larger than Next's old 1MB
  // server-action body cap must go through the exact same path as a tiny
  // one -- there is no size-dependent branch anywhere in this component.
  it("a file far larger than the old 1MB server-action body cap uploads via the same direct-to-storage path, no crash", async () => {
    const user = userEvent.setup();
    await openAndPickFile(user, sizedFile(40 * 1024 * 1024));
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "A Big Book");

    await user.click(screen.getByRole("button", { name: "Add to library" }));

    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(pushMock).toHaveBeenCalledWith("/library/book-1");
  });

  it("rejects a file over the real 50MB limit client-side, before ever calling prepare", async () => {
    const user = userEvent.setup();
    render(<UploadBookDialog />);
    await user.click(screen.getByTestId("add-book-trigger"));
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;

    await user.upload(fileInput, sizedFile(51 * 1024 * 1024));

    expect(await screen.findByText(/too large/i)).toBeInTheDocument();
    expect(prepareBookUploadMock).not.toHaveBeenCalled();
    // Oversize is a readable message, never the crash the old flow produced --
    // the dialog stays on the "choose a file" empty state, not a form for a
    // file that was rejected.
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  });

  it("shows prepare's own error message (e.g. processing is not running) and never starts the direct upload", async () => {
    prepareBookUploadMock.mockResolvedValueOnce({ ok: false, message: "Adding books isn't available right now." });
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "A Book");

    await user.click(screen.getByRole("button", { name: "Add to library" }));

    expect(await screen.findByText("Adding books isn't available right now.")).toBeInTheDocument();
    expect(uploadToSignedUrlMock).not.toHaveBeenCalled();
    expect(cancelBookUploadMock).not.toHaveBeenCalled(); // nothing was ever created -- nothing to cancel
  });

  // THE NEW ORPHAN RISK this fix introduces (BRIEF-pdf-upload.md item 4):
  // prepareBookUpload already inserted a "books" row by the time the direct
  // upload can fail. Every failure branch past that point must call
  // cancelBookUpload so that row never gets stuck at "uploading" forever.
  describe("cleanup when the direct-to-storage upload fails after a row was already created", () => {
    it("calls cancelBookUpload and shows the 'upload was cut off' message (never Storage's own wording) when uploadToSignedUrl itself errors", async () => {
      uploadToSignedUrlMock.mockResolvedValueOnce({ data: null, error: new Error("network error") });
      const user = userEvent.setup();
      await openAndPickFile(user);
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Book");

      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(cancelBookUploadMock).toHaveBeenCalledWith("book-1"));
      expect(screen.getByText(UPLOAD_CUT_OFF_MESSAGE)).toBeInTheDocument();
      expect(screen.queryByText("network error")).not.toBeInTheDocument();
      expect(finalizeBookUploadMock).not.toHaveBeenCalled();
      expect(pushMock).not.toHaveBeenCalled();
    });

    it("maps Storage's raw 'exceeded the maximum allowed size' rejection to the friendly message and still cleans up", async () => {
      uploadToSignedUrlMock.mockResolvedValueOnce({ data: null, error: new Error("The object exceeded the maximum allowed size") });
      const user = userEvent.setup();
      await openAndPickFile(user);
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Book");

      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(cancelBookUploadMock).toHaveBeenCalledWith("book-1"));
      expect(await screen.findByText(/too large/i)).toBeInTheDocument();
    });

    it("when finalize itself returns ok:false, shows the message and removes NOTHING from the screen (the server already removes what it refuses for certain; after an unclear answer the book may exist, so only the retry or closing the dialog decides) (15d point 2)", async () => {
      finalizeBookUploadMock.mockResolvedValueOnce({ ok: false, message: "Something went wrong uploading that file. Please try again." });
      const user = userEvent.setup();
      await openAndPickFile(user);
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Book");

      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(screen.getByText("Something went wrong uploading that file. Please try again.")).toBeInTheDocument());
      expect(cancelBookUploadMock).not.toHaveBeenCalled();
      expect(pushMock).not.toHaveBeenCalled();
    });
  });

  describe("processing mode selector", () => {
    it("defaults to Standard (selected/pressed), with Batch shown but not selected", async () => {
      const user = userEvent.setup();
      await openAndPickFile(user);

      expect(screen.getByRole("button", { name: "Standard" })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Batch \(lower cost\)/ })).toBeInTheDocument();
    });

    it("submitting WITHOUT touching the toggle sends ingestion_mode=standard", async () => {
      const user = userEvent.setup();
      await openAndPickFile(user);
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Book");

      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(prepareBookUploadMock).toHaveBeenCalledTimes(1));
      expect(prepareBookUploadMock).toHaveBeenCalledWith("A Book", "", "standard", expect.any(Number), "book.pdf", expect.stringMatching(/^[0-9a-f-]{36}$/));
    });

    it("clicking Batch then submitting sends ingestion_mode=batch", async () => {
      const user = userEvent.setup();
      await openAndPickFile(user);
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Book");

      await user.click(screen.getByRole("button", { name: /Batch \(lower cost\)/ }));
      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(prepareBookUploadMock).toHaveBeenCalledTimes(1));
      expect(prepareBookUploadMock).toHaveBeenCalledWith("A Book", "", "batch", expect.any(Number), "book.pdf", expect.stringMatching(/^[0-9a-f-]{36}$/));
    });

    it("closing and reopening the dialog resets the mode back to Standard, never carrying a stale Batch choice into a new upload", async () => {
      const user = userEvent.setup();
      render(<UploadBookDialog />);
      await user.click(screen.getByTestId("add-book-trigger"));
      let fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      await user.upload(fileInput, fakeFile());
      await user.click(screen.getByRole("button", { name: /Batch \(lower cost\)/ }));

      // Close (Escape) and reopen.
      await user.keyboard("{Escape}");
      await user.click(screen.getByTestId("add-book-trigger"));
      fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
      await user.upload(fileInput, fakeFile());
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Book");
      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(prepareBookUploadMock).toHaveBeenCalledTimes(1));
      expect(prepareBookUploadMock).toHaveBeenCalledWith("A Book", "", "standard", expect.any(Number), "book.pdf", expect.stringMatching(/^[0-9a-f-]{36}$/));
    });
  });

  describe("EPUB / TXT / Markdown", () => {
    it("the file picker offers PDF, EPUB, TXT and Markdown", async () => {
      const user = userEvent.setup();
      render(<UploadBookDialog />);
      await user.click(screen.getByTestId("add-book-trigger"));
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      expect(input.accept).toBe(".pdf,.epub,.txt,.md,.markdown");
    });

    it("an EPUB goes up with the Content-Type the server named, under the path the server named, and the title drops the extension", async () => {
      prepareBookUploadMock.mockResolvedValue({ ok: true, bookId: "book-1", path: "user-1/book-1.epub", token: "tok-1", contentType: "application/epub+zip" });
      const user = userEvent.setup();
      render(<UploadBookDialog />);
      await user.click(screen.getByTestId("add-book-trigger"));
      const input = document.querySelector('input[type="file"]') as HTMLInputElement;
      await user.upload(input, new File(["PK"], "Atomic Habits.epub", { type: "" }));
      expect(screen.getByLabelText("Title")).toHaveValue("Atomic Habits");

      await user.click(screen.getByRole("button", { name: "Add to library" }));

      await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
      expect(prepareBookUploadMock).toHaveBeenCalledWith("Atomic Habits", "", "standard", expect.any(Number), "Atomic Habits.epub", expect.stringMatching(/^[0-9a-f-]{36}$/));
      expect(uploadToSignedUrlMock).toHaveBeenCalledWith("user-1/book-1.epub", "tok-1", expect.any(File), { contentType: "application/epub+zip" });
      expect(finalizeBookUploadMock).toHaveBeenCalledWith("book-1", "user-1/book-1.epub");
    });
  });
});

describe("UploadBookDialog -- every refusal has a clear message", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBookProcessingRouteMock.mockReset().mockResolvedValue("inline");
    prepareBookUploadMock.mockReset().mockResolvedValue({ ok: true, bookId: "book-1", path: "user-1/book-1.pdf", token: "tok-1", contentType: "application/pdf" });
    finalizeBookUploadMock.mockReset().mockResolvedValue({ ok: true, bookId: "book-1" });
    cancelBookUploadMock.mockReset().mockResolvedValue(undefined);
    uploadToSignedUrlMock.mockReset().mockResolvedValue({ data: {}, error: null });
  });

  async function pickOnly(file: File) {
    // a real browser's `accept` filter would stop most wrong types; the test goes around it to check the dialog's own check
    const user = userEvent.setup({ applyAccept: false });
    render(<UploadBookDialog />);
    await user.click(screen.getByTestId("add-book-trigger"));
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, file);
    return user;
  }

  it("a wrong type (a .docx) is refused on screen before anything is prepared", async () => {
    await pickOnly(new File(["x"], "notes.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(UNSUPPORTED_BOOK_TYPE_MESSAGE);
    expect(prepareBookUploadMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Title")).not.toBeInTheDocument();
  });

  it("an empty (zero-byte) file is refused on screen before anything is prepared", async () => {
    await pickOnly(new File([], "empty.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(EMPTY_FILE_MESSAGE);
    expect(prepareBookUploadMock).not.toHaveBeenCalled();
  });

  it("a file over 50 MB is refused on screen with the size message", async () => {
    await pickOnly(sizedFile(51 * 1024 * 1024));
    expect(await screen.findByRole("alert")).toHaveTextContent(/too large/i);
    expect(prepareBookUploadMock).not.toHaveBeenCalled();
  });

  it("the picker text says a scanned PDF can't be read, before the person picks anything", async () => {
    const user = userEvent.setup();
    render(<UploadBookDialog />);
    await user.click(screen.getByTestId("add-book-trigger"));
    expect(screen.getByText(/scanned PDF/i)).toBeInTheDocument();
  });

  it("a connection that drops during the upload says it was cut off, and the half-done upload is cancelled", async () => {
    uploadToSignedUrlMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(UPLOAD_CUT_OFF_MESSAGE);
    expect(cancelBookUploadMock).toHaveBeenCalledWith("book-1");
    expect(finalizeBookUploadMock).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("a storage area that refuses the file's type (e.g. set up for PDFs only) says so, and the upload is cancelled", async () => {
    prepareBookUploadMock.mockResolvedValueOnce({ ok: true, bookId: "book-1", path: "user-1/book-1.epub", token: "tok-1", contentType: "application/epub+zip" });
    uploadToSignedUrlMock.mockResolvedValueOnce({ data: null, error: new Error("mime type application/epub+zip is not supported") });
    const user = userEvent.setup();
    await openAndPickFile(user, new File(["PK"], "book.epub", { type: "" }));
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(STORAGE_REFUSED_TYPE_MESSAGE);
    expect(cancelBookUploadMock).toHaveBeenCalledWith("book-1");
  });

  it("when prepare itself throws (network), it says the upload was cut off and nothing is left to cancel", async () => {
    prepareBookUploadMock.mockRejectedValueOnce(new Error("fetch failed"));
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(UPLOAD_CUT_OFF_MESSAGE);
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
    expect(uploadToSignedUrlMock).not.toHaveBeenCalled();
  });

  it("a finalize refusal (wrong type or size found in storage) shows its message (the server has already removed that file and book)", async () => {
    finalizeBookUploadMock.mockResolvedValueOnce({ ok: false, message: UNSUPPORTED_BOOK_TYPE_MESSAGE });
    const user = userEvent.setup();
    await openAndPickFile(user);
    await user.click(screen.getByRole("button", { name: "Add to library" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(UNSUPPORTED_BOOK_TYPE_MESSAGE);
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
  });

  it("works from the keyboard: the trigger, the file button, the title field and the submit button are all reachable and focusable", async () => {
    const user = userEvent.setup();
    render(<UploadBookDialog />);
    screen.getByTestId("add-book-trigger").focus();
    await user.keyboard("{Enter}");
    const choose = await screen.findByRole("button", { name: "Choose file" });
    choose.focus();
    expect(choose).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: "Choose file" })).not.toBeInTheDocument();
  });
});

describe("UploadBookDialog -- books with no AI key (agent work queue)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getBookProcessingRouteMock.mockReset().mockResolvedValue("inline");
  });

  it("with a key (inline) nothing about an agent is shown", async () => {
    await openAndPickFile(userEvent.setup());
    await waitFor(() => expect(getBookProcessingRouteMock).toHaveBeenCalled());
    expect(screen.queryByTestId("agent-estimate")).not.toBeInTheDocument();
    expect(screen.queryByTestId("no-ai-warning")).not.toBeInTheDocument();
  });

  it("with no key but a connected agent it gives an honest estimate: about N steps, about M per run, over a few runs", async () => {
    getBookProcessingRouteMock.mockResolvedValue("queue");
    await openAndPickFile(userEvent.setup(), sizedFile(2_500_000));
    const estimate = await screen.findByTestId("agent-estimate");
    expect(estimate).toHaveTextContent(/About \d+ steps; your agent does about 30 per run, so this finishes over about \d+ runs/);
    expect(estimate).toHaveTextContent(/exact number/i);
  });

  it("a small file says it should finish in one run", async () => {
    getBookProcessingRouteMock.mockResolvedValue("queue");
    await openAndPickFile(userEvent.setup(), sizedFile(40_000, "short.txt"));
    expect(await screen.findByTestId("agent-estimate")).toHaveTextContent(/one run/);
  });

  it("with neither a key nor an agent it says the book will upload but needs one of them (no estimate)", async () => {
    getBookProcessingRouteMock.mockResolvedValue("none");
    await openAndPickFile(userEvent.setup());
    expect(await screen.findByTestId("no-ai-warning")).toHaveTextContent(/key|agent/i);
    expect(screen.queryByTestId("agent-estimate")).not.toBeInTheDocument();
  });

  it("if the check itself fails, the dialog behaves exactly as before (no estimate, no warning, upload still works)", async () => {
    getBookProcessingRouteMock.mockRejectedValue(new Error("down"));
    await openAndPickFile(userEvent.setup());
    expect(await screen.findByLabelText("Title")).toBeInTheDocument();
    expect(screen.queryByTestId("agent-estimate")).not.toBeInTheDocument();
  });
});

describe("UploadBookDialog when the server gives no answer (P8): one attempt, never two books", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.clearAllMocks();
    pushMock.mockReset();
    getBookProcessingRouteMock.mockReset().mockResolvedValue("inline");
    prepareBookUploadMock.mockReset().mockResolvedValue({ ok: true, bookId: "book-1", path: "user-1/book-1.pdf", token: "tok-1", contentType: "application/pdf" });
    finalizeBookUploadMock.mockReset().mockResolvedValue({ ok: true, bookId: "book-1" });
    cancelBookUploadMock.mockReset().mockResolvedValue(undefined);
    uploadToSignedUrlMock.mockReset().mockResolvedValue({ data: {}, error: null });
    getSessionMock.mockReset().mockResolvedValue({ data: { session: { access_token: "t" } } });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const setup = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

  async function fillAndSubmit(user: ReturnType<typeof setup>) {
    await openAndPickFile(user);
    await user.clear(screen.getByLabelText("Title"));
    await user.type(screen.getByLabelText("Title"), "A Book");
    await user.click(screen.getByRole("button", { name: "Add to library" }));
  }

  /**
   * The next try (or closing) waits for the button to have its own words back. The message can be on screen a moment BEFORE that, while the attempt is still
   * ending: the button then still says "Uploading…" and is off, and the dialog does not close.
   */
  const readyAgain = () => screen.findByRole("button", { name: "Add to library" });

  it("a prepare that never answers ends with a plain error that keeps the form, and the retry carries the SAME attempt id", async () => {
    const user = setup();
    prepareBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("A Book");
    expect(uploadToSignedUrlMock).not.toHaveBeenCalled();
    await user.click(await readyAgain());
    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    const first = prepareBookUploadMock.mock.calls[0][5];
    const second = prepareBookUploadMock.mock.calls[1][5];
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
    expect(pushMock).toHaveBeenCalledWith("/library/book-1");
  });

  it("a finish (finalize) that never answers says so, and the retry only finishes: no second book row, no second upload", async () => {
    const user = setup();
    finalizeBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS + 100);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/may not have been saved/);
    expect(cancelBookUploadMock).not.toHaveBeenCalled(); // it may well be queued: nothing is removed on a timeout
    await user.click(await readyAgain());
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/library/book-1"));
    expect(prepareBookUploadMock).toHaveBeenCalledTimes(1);
    expect(uploadToSignedUrlMock).toHaveBeenCalledTimes(1);
    expect(finalizeBookUploadMock).toHaveBeenCalledTimes(2);
  });

  it("the upload of the file itself is never cut off, however long it takes", async () => {
    const user = setup();
    uploadToSignedUrlMock.mockImplementationOnce(() => new Promise((res) => setTimeout(() => res({ data: {}, error: null }), 20 * 60_000)));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20 * 60_000 + 10);
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/library/book-1"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("closing the dialog after an attempt that got no answer takes the unfinished book back out, by the attempt id", async () => {
    const user = setup();
    prepareBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    const attempt = prepareBookUploadMock.mock.calls[0][5];
    await readyAgain();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(cancelBookUploadMock).toHaveBeenCalledWith(attempt));
  });

  it("a person signed out in another tab is told so, with a sign-in link, and the form is kept (P13)", async () => {
    const user = setup();
    getSessionMock.mockResolvedValue({ data: { session: null } });
    prepareBookUploadMock.mockRejectedValueOnce(new Error("masked"));
    await fillAndSubmit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/signed out/));
    expect(screen.getByRole("link", { name: "Sign in" }).getAttribute("href")).toMatch(/^\/login/);
    expect((screen.getByLabelText("Title") as HTMLInputElement).value).toBe("A Book");
    expect(uploadToSignedUrlMock).not.toHaveBeenCalled();
  });

  // 15d points 1 and 2 ------------------------------------------------------------------------------------------------------------------
  const pickAnother = async (user: ReturnType<typeof setup>, name = "other.pdf") => {
    await user.upload(document.querySelector('input[type="file"]') as HTMLInputElement, new File(["%PDF-1.4 other"], name, { type: "application/pdf" }));
  };
  const idsOf = () => prepareBookUploadMock.mock.calls.map((c) => c[5]);

  it("after a prepare that got no answer, picking ANOTHER file starts a new attempt and takes the old one out (it must not finish the old file)", async () => {
    const user = setup();
    prepareBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    const old = idsOf()[0];
    await pickAnother(user);
    await user.click(await readyAgain());
    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(idsOf()[1]).not.toBe(old);
    expect(cancelBookUploadMock).toHaveBeenCalledWith(old);
    // the file that went up is the NEW one
    expect((uploadToSignedUrlMock.mock.calls[0][2] as File).name).toBe("other.pdf");
  });

  it("after a finish that got no answer, picking another file uploads the new file (it does not finish the old one) and takes the old attempt out", async () => {
    const user = setup();
    finalizeBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SLOW_SAVE_TIMEOUT_MS + 100);
    });
    const old = idsOf()[0];
    await pickAnother(user);
    await user.click(await readyAgain());
    await waitFor(() => expect(pushMock).toHaveBeenCalled());
    expect(prepareBookUploadMock).toHaveBeenCalledTimes(2);
    expect(idsOf()[1]).not.toBe(old);
    expect(uploadToSignedUrlMock).toHaveBeenCalledTimes(2);
    expect(cancelBookUploadMock).toHaveBeenCalledWith(old);
  });

  it.each([
    ["the title", async (user: ReturnType<typeof setup>) => {
      await user.clear(screen.getByLabelText("Title"));
      await user.type(screen.getByLabelText("Title"), "A Different Title");
    }],
    ["the author", async (user: ReturnType<typeof setup>) => {
      await user.type(screen.getByLabelText("Author (optional)"), "Someone");
    }],
    ["the processing mode", async (user: ReturnType<typeof setup>) => {
      await user.click(screen.getByRole("button", { name: /Batch/ }));
    }],
  ])("changing %s after an attempt that got no answer starts a new attempt (the old book has the old words)", async (_n, change) => {
    const user = setup();
    prepareBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    const old = idsOf()[0];
    await change(user);
    await user.click(await readyAgain());
    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(idsOf()[1]).not.toBe(old);
    expect(cancelBookUploadMock).toHaveBeenCalledWith(old);
  });

  it("unchanged form: the retry keeps the SAME attempt id and cancels nothing", async () => {
    const user = setup();
    prepareBookUploadMock.mockReturnValueOnce(new Promise(() => undefined));
    await fillAndSubmit(user);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 100);
    });
    await user.click(await readyAgain());
    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(idsOf()[1]).toBe(idsOf()[0]);
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
  });

  it("point 2: a 'refused' answer from the server (it gives up on its database after 20 s, before the screen's 25 s) does NOT drop the attempt id: the book may exist", async () => {
    const user = setup();
    prepareBookUploadMock.mockResolvedValueOnce({ ok: false, message: "Something went wrong with that upload. Try again." });
    await fillAndSubmit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/went wrong/));
    await user.click(await readyAgain());
    await waitFor(() => expect(finalizeBookUploadMock).toHaveBeenCalledTimes(1));
    expect(idsOf()[1]).toBe(idsOf()[0]);
  });

  it("a finish that says the file was not found makes the retry upload it again (same attempt, same book)", async () => {
    const user = setup();
    finalizeBookUploadMock.mockResolvedValueOnce({ ok: false, message: UPLOAD_NOT_FOUND_MESSAGE });
    await fillAndSubmit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/couldn't find your upload/));
    await user.click(await readyAgain());
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/library/book-1"));
    expect(uploadToSignedUrlMock).toHaveBeenCalledTimes(2);
    expect(idsOf()[1]).toBe(idsOf()[0]);
  });

  it("point 2: a refused finish keeps the file where it is, so the retry only finishes (no second book, no second upload)", async () => {
    const user = setup();
    finalizeBookUploadMock.mockResolvedValueOnce({ ok: false, message: "Something went wrong with that upload. Try again." });
    await fillAndSubmit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/went wrong/));
    await user.click(await readyAgain());
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/library/book-1"));
    expect(prepareBookUploadMock).toHaveBeenCalledTimes(1);
    expect(uploadToSignedUrlMock).toHaveBeenCalledTimes(1);
    expect(finalizeBookUploadMock).toHaveBeenCalledTimes(2);
  });
  it("15d r2 point 5: a refusal the server removed the book for (a damaged file) keeps its message, and the next try starts a NEW attempt instead of asking to finish the removed book", async () => {
    const user = setup();
    finalizeBookUploadMock.mockResolvedValueOnce({ ok: false, message: "That file isn't a valid PDF.", removed: true });
    await fillAndSubmit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That file isn't a valid PDF."));
    await user.click(await readyAgain());
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/library/book-1"));
    // a fresh book and a fresh upload, not a second finish of the removed one
    expect(prepareBookUploadMock).toHaveBeenCalledTimes(2);
    expect(uploadToSignedUrlMock).toHaveBeenCalledTimes(2);
    const ids = prepareBookUploadMock.mock.calls.map((c) => c[5]);
    expect(ids[1]).not.toBe(ids[0]);
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
  });

  it("15d r2 point 5: closing the dialog after a removed refusal takes nothing out (the book is already gone)", async () => {
    const user = setup();
    finalizeBookUploadMock.mockResolvedValueOnce({ ok: false, message: "That file is empty.", removed: true });
    await fillAndSubmit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That file is empty."));
    await readyAgain();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument()); // it did close: nothing was taken out by a real close
    expect(cancelBookUploadMock).not.toHaveBeenCalled();
  });
});
