import { beforeEach, describe, expect, it, vi } from "vitest";

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { addBook, attemptUuid, EMPTY_FILE_MESSAGE, GENERIC_UPLOAD_ERROR, UPLOAD_CUT_OFF_MESSAGE } from "../add-book";

const { calls, upload, answers } = vi.hoisted(() => ({
  calls: [] as { action: string; args: unknown[] }[],
  upload: vi.fn(),
  answers: {} as Record<string, unknown>,
}));
vi.mock("@/lib/api", () => ({
  api: async (_path: string, body: { action: string; args: unknown[] }) => {
    calls.push(body);
    const a = answers[body.action];
    return a instanceof Error ? { ok: false, error: a.message } : { ok: true, data: { ok: true, result: a } };
  },
}));
vi.mock("@/lib/supabase", () => ({ supabase: { storage: { from: () => ({ uploadToSignedUrl: (...a: unknown[]) => upload(...a) }) } } }));

const TEXT = "Spacing helps. ".repeat(20);
const ID = "11111111-1111-4111-8111-111111111111";

beforeEach(() => {
  calls.length = 0;
  upload.mockReset().mockResolvedValue({ error: null });
  answers.prepareBookUpload = { ok: true, bookId: "b1", path: "u1/b1/source.txt", token: "tok", contentType: "text/plain" };
  answers.finalizeBookUpload = { ok: true, bookId: "b1" };
});

describe("add a book from the phone", () => {
  it("uses the web's own words", () => {
    // read as text: importing that web file would pull its type chain (the web's file readers) into the phone's typecheck
    const src = readFileSync(join(__dirname, "../../../../lib/self-mastery/upload-sources.ts"), "utf8");
    const web = (name: string) => new RegExp(`export const ${name} = "([^"]+)";`).exec(src)?.[1];
    expect([GENERIC_UPLOAD_ERROR, EMPTY_FILE_MESSAGE, UPLOAD_CUT_OFF_MESSAGE]).toEqual([web("GENERIC_UPLOAD_ERROR"), web("EMPTY_FILE_MESSAGE"), web("UPLOAD_CUT_OFF_MESSAGE")]);
  });

  it("pasted text: prepare as a .txt from the title, upload to the signed address, then finalize", async () => {
    const r = await addBook({ title: "My notes", author: "", mode: "standard", source: { kind: "paste", text: TEXT }, attemptId: ID });
    expect(r).toEqual({ ok: true, bookId: "b1" });
    expect(calls[0]).toEqual({ action: "prepareBookUpload", args: ["My notes", "", "standard", TEXT.length, "My notes.txt", ID, { from: "paste" }] });
    expect(upload.mock.calls[0].slice(0, 2)).toEqual(["u1/b1/source.txt", "tok"]);
    expect(calls[1]).toEqual({ action: "finalizeBookUpload", args: ["b1", "u1/b1/source.txt"] });
  });

  it("a link keeps where it came from", async () => {
    await addBook({ title: "Article", author: "A", mode: "standard", source: { kind: "link", link: "https://x.org/a", text: TEXT, from: "article" }, attemptId: ID });
    expect(calls[0].args[6]).toEqual({ from: "article", link: "https://x.org/a" });
  });

  it("too little text is refused before anything is sent", async () => {
    const r = await addBook({ title: "T", author: "", mode: "standard", source: { kind: "paste", text: "short" }, attemptId: ID });
    expect(r.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("the server's refusal is shown; a failed upload never finalizes", async () => {
    answers.prepareBookUpload = { ok: false, message: "Give this book a title." };
    expect(await addBook({ title: "T", author: "", mode: "standard", source: { kind: "paste", text: TEXT }, attemptId: ID })).toEqual({ ok: false, message: "Give this book a title." });
    answers.prepareBookUpload = { ok: true, bookId: "b1", path: "p", token: "t", contentType: "text/plain" };
    upload.mockResolvedValue({ error: { message: "network" } });
    calls.length = 0;
    expect(await addBook({ title: "T", author: "", mode: "standard", source: { kind: "paste", text: TEXT }, attemptId: ID })).toEqual({ ok: false, message: UPLOAD_CUT_OFF_MESSAGE });
    expect(calls.map((c) => c.action)).toEqual(["prepareBookUpload"]);
  });

  it("attempt ids are version-4 UUIDs", () => {
    expect(attemptUuid(() => new Uint8Array(16).fill(255))).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
