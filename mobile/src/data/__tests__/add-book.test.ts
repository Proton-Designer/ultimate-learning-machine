import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { addBook, attemptUuid, EMPTY_FILE_MESSAGE, GENERIC_UPLOAD_ERROR, newAttempt, UPLOAD_CUT_OFF_MESSAGE, UPLOAD_NOT_FOUND_MESSAGE } from "../add-book";

const { calls, upload, answers } = vi.hoisted(() => ({
  calls: [] as { action: string; args: unknown[] }[],
  upload: vi.fn(),
  answers: {} as Record<string, unknown>,
}));
vi.mock("@/lib/api", () => ({
  phoneAction: async (action: string, args: unknown[]) => {
    calls.push({ action, args });
    const a = answers[action];
    if (a instanceof Error) throw a;
    return a;
  },
}));
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ uploadToSignedUrl: (...a: unknown[]) => upload(...a) }) } } }));

const TEXT = "Spacing helps. ".repeat(20);
const paste = (text = TEXT) => ({ kind: "paste" as const, text });
const input = (over: Partial<{ title: string; author: string }> = {}) => ({ title: "My notes", author: "", mode: "standard" as const, source: paste(), ...over });
const actions = () => calls.map((c) => c.action);

beforeEach(() => {
  calls.length = 0;
  upload.mockReset().mockResolvedValue({ error: null });
  answers.prepareBookUpload = { ok: true, bookId: "b1", path: "u1/b1/source.txt", token: "tok", contentType: "text/plain" };
  answers.finalizeBookUpload = { ok: true, bookId: "b1" };
  answers.cancelBookUpload = undefined;
});

describe("add a book from the phone", () => {
  it("uses the web's own words", () => {
    // read as text: importing that web file would pull its type chain (the web's file readers) into the phone's typecheck
    const src = readFileSync(join(__dirname, "../../../../lib/self-mastery/upload-sources.ts"), "utf8");
    const web = (name: string) => new RegExp(`export const ${name} = "([^"]+)";`).exec(src)?.[1];
    expect([GENERIC_UPLOAD_ERROR, EMPTY_FILE_MESSAGE, UPLOAD_CUT_OFF_MESSAGE, UPLOAD_NOT_FOUND_MESSAGE]).toEqual([
      web("GENERIC_UPLOAD_ERROR"),
      web("EMPTY_FILE_MESSAGE"),
      web("UPLOAD_CUT_OFF_MESSAGE"),
      web("UPLOAD_NOT_FOUND_MESSAGE"),
    ]);
  });

  it("works with no crypto at all (the phone's engine has none)", async () => {
    vi.stubGlobal("crypto", undefined);
    try {
      expect(attemptUuid()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(await addBook(input(), newAttempt())).toEqual({ ok: true, bookId: "b1" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("pasted text: prepare as a .txt from the title, upload to the signed address, then finalize", async () => {
    const a = newAttempt();
    expect(await addBook(input(), a)).toEqual({ ok: true, bookId: "b1" });
    expect(calls[0].args.slice(0, 5)).toEqual(["My notes", "", "standard", TEXT.length, "My notes.txt"]);
    expect(calls[0].args[6]).toEqual({ from: "paste" });
    expect(upload.mock.calls[0].slice(0, 2)).toEqual(["u1/b1/source.txt", "tok"]);
    expect(calls[1]).toEqual({ action: "finalizeBookUpload", args: ["b1", "u1/b1/source.txt"] });
    expect(a).toEqual(newAttempt()); // done: nothing left to cancel
  });

  it("a link keeps where it came from", async () => {
    await addBook({ ...input(), source: { kind: "link", link: "https://x.org/a", text: TEXT, from: "article" } }, newAttempt());
    expect(calls[0].args[6]).toEqual({ from: "article", link: "https://x.org/a" });
  });

  it("too little text, or a file that is empty or too big, is refused before anything is sent or read", async () => {
    expect((await addBook({ ...input(), source: paste("short") }, newAttempt())).ok).toBe(false);
    expect(await addBook({ ...input(), source: { kind: "file", uri: "file:///x.pdf", name: "x.pdf", size: 0 } }, newAttempt())).toEqual({ ok: false, message: EMPTY_FILE_MESSAGE });
    expect((await addBook({ ...input(), source: { kind: "file", uri: "file:///x.pdf", name: "x.pdf", size: 60 * 1024 * 1024 } }, newAttempt())).ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("finalize got no answer: the retry only finishes it (never prepares again, so never a second book)", async () => {
    const a = newAttempt();
    answers.finalizeBookUpload = new Error("no answer");
    expect(await addBook(input(), a)).toEqual({ ok: false, message: UPLOAD_CUT_OFF_MESSAGE });
    answers.finalizeBookUpload = { ok: true, bookId: "b1" };
    calls.length = 0;
    expect(await addBook(input(), a)).toEqual({ ok: true, bookId: "b1" });
    expect(actions()).toEqual(["finalizeBookUpload"]);
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it("a retry of the same attempt sends the same attempt id", async () => {
    const a = newAttempt();
    answers.prepareBookUpload = new Error("no answer");
    await addBook(input(), a);
    answers.prepareBookUpload = { ok: true, bookId: "b1", path: "p", token: "t", contentType: "text/plain" };
    await addBook(input(), a);
    expect(calls[0].args[5]).toBe(calls[1].args[5]);
  });

  it("changing the title after a failed try takes the old attempt out and starts a new one", async () => {
    const a = newAttempt();
    answers.finalizeBookUpload = new Error("no answer");
    await addBook(input(), a);
    const firstId = calls[0].args[5];
    answers.finalizeBookUpload = { ok: true, bookId: "b2" };
    answers.prepareBookUpload = { ok: true, bookId: "b2", path: "u1/b2/source.txt", token: "tok", contentType: "text/plain" };
    calls.length = 0;
    await addBook(input({ title: "A better title" }), a);
    expect(actions()).toEqual(["cancelBookUpload", "prepareBookUpload", "finalizeBookUpload"]);
    expect(calls[0].args).toEqual(["b1"]);
    expect(calls[1].args[0]).toBe("A better title");
    expect(calls[1].args[5]).not.toBe(firstId);
  });

  it("a failed upload takes the unfinished book out and never finalizes", async () => {
    upload.mockResolvedValue({ error: { message: "network" } });
    expect(await addBook(input(), newAttempt())).toEqual({ ok: false, message: UPLOAD_CUT_OFF_MESSAGE });
    expect(actions()).toEqual(["prepareBookUpload", "cancelBookUpload"]);
  });

  it("'couldn't find your upload' uploads again; 'removed' starts a new book next time", async () => {
    const a = newAttempt();
    answers.finalizeBookUpload = { ok: false, message: UPLOAD_NOT_FOUND_MESSAGE };
    await addBook(input(), a);
    expect(a.uploaded).toBeNull();
    expect(a.id).not.toBeNull();
    answers.finalizeBookUpload = { ok: false, message: "That file is empty.", removed: true };
    await addBook(input(), a);
    expect(a).toEqual(newAttempt());
  });

  it("the server's refusal is shown and the attempt id stays for the retry", async () => {
    const a = newAttempt();
    answers.prepareBookUpload = { ok: false, message: "Give this book a title." };
    expect(await addBook(input(), a)).toEqual({ ok: false, message: "Give this book a title." });
    expect(a.id).not.toBeNull();
  });
});
