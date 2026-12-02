/**
 * The reader's server part on a local throwaway database, as TWO different people (A and B).
 *
 * Real: the Postgres schema (migration), PostgREST, row-level security, the `reader_save_position` function and the reader's own
 * server code (`lib/reader/server/core.ts`) called with each person's own database client. Faked: nothing the reader's data path needs
 * (no Storage, no AI, no outside request).
 * Run it with scripts/test-ingestion-timer.sh (the same containers as the upload and timer test).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { startFakes, signJwt, type Fakes } from "./fake-services";
import type { Db } from "@/lib/reader/server/core";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const CONTAINER = process.env.ULM_IT_DB_CONTAINER ?? "ulm-it-db";
const REST_PORT = Number(process.env.ULM_IT_REST_PORT ?? 54592);
const JWT_SECRET = process.env.ULM_IT_JWT_SECRET ?? "";
const A = "aaaaaaaa-1111-0000-0000-00000000000a";
const B = "bbbbbbbb-1111-0000-0000-00000000000b";
const BOOK_A = "aaaaaaaa-2222-4000-8000-00000000000a";
const BOOK_B = "bbbbbbbb-2222-4000-8000-00000000000b";
const NOW = new Date("2026-12-02T12:00:00.000Z");
const at = (secondsFromNow: number) => new Date(NOW.getTime() + secondsFromNow * 1000).toISOString();

function psql(query: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-c", query], { encoding: "utf8" }).trim();
}

let fakes: Fakes;
let dbA: Db;
let dbB: Db;
let core: typeof import("@/lib/reader/server/core");

function clientFor(userId: string): Db {
  return createClient(fakes.url, "anon-key-not-checked", {
    global: { headers: { Authorization: `Bearer ${signJwt(JWT_SECRET, { sub: userId, role: "authenticated" })}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  }) as unknown as Db;
}
const raw = (db: Db) => db as unknown as SupabaseClient;

const storedPosition = (user: string, book: string) =>
  psql(`select word_index || '@' || to_char(client_updated_at at time zone 'utc', 'HH24:MI:SS') from public.reader_positions where user_id = '${user}' and book_id = '${book}'`);

beforeAll(async () => {
  expect(JWT_SECRET, "run this through scripts/test-ingestion-timer.sh").not.toBe("");
  fakes = await startFakes(REST_PORT);
  core = await import("@/lib/reader/server/core");
  // start from nothing for these two people, so the file can be run again against the same database
  psql(`delete from auth.users where id in ('${A}', '${B}')`);
  psql(`insert into auth.users (id, aud, role, email) values ('${A}', 'authenticated', 'authenticated', 'ra@example.test'), ('${B}', 'authenticated', 'authenticated', 'rb@example.test')`);
  // a book row takes its owner from the database caller, so each one is inserted "as" its owner
  for (const [id, owner, title] of [[BOOK_A, A, "A''s book"], [BOOK_B, B, "B''s book"]]) {
    psql(
      `begin; select set_config('request.jwt.claims', '{"sub":"${owner}","role":"authenticated"}', true); ` +
        `insert into public.books (id, user_id, title, status, stage, reader_status, reader_word_count, ingestion_mode) values ('${id}', '${owner}', '${title}', 'ready', 'done', 'ready', 10000, 'reader'); commit;`,
    );
  }
  dbA = clientFor(A);
  dbB = clientFor(B);
});

afterAll(async () => {
  await fakes?.stop();
});

describe("reading position: the newest save wins, a late or repeated one never moves it back", () => {
  const save = (db: Db, user: string, book: string, wordIndex: number, secondsFromNow: number) =>
    core.saveReaderPositionCore(db, user, { bookId: book, wordIndex, wpm: 300, clientUpdatedAt: at(secondsFromNow) }, NOW);

  it("a first save is stored", async () => {
    expect(await save(dbA, A, BOOK_A, 100, -60)).toEqual({ ok: true, wordIndex: 100 });
    expect(storedPosition(A, BOOK_A)).toBe("100@11:59:00");
  });

  it("a late save (older client time) does not move the position back, and tells the caller where it really is", async () => {
    expect(await save(dbA, A, BOOK_A, 40, -300)).toEqual({ ok: true, wordIndex: 100 });
    expect(storedPosition(A, BOOK_A)).toBe("100@11:59:00");
  });

  it("the same save sent again (a retry) changes nothing; the same time with another word is not accepted either", async () => {
    expect(await save(dbA, A, BOOK_A, 100, -60)).toEqual({ ok: true, wordIndex: 100 });
    expect(await save(dbA, A, BOOK_A, 777, -60)).toEqual({ ok: true, wordIndex: 100 });
    expect(storedPosition(A, BOOK_A)).toBe("100@11:59:00");
  });

  it("a newer save moves it forward", async () => {
    expect(await save(dbA, A, BOOK_A, 250, -30)).toEqual({ ok: true, wordIndex: 250 });
    expect(storedPosition(A, BOOK_A)).toBe("250@11:59:30");
  });

  it("two devices: the phone read on to word 900; the laptop (offline, older time) reconnects later and cannot overwrite it", async () => {
    expect(await save(dbA, A, BOOK_A, 900, -10)).toEqual({ ok: true, wordIndex: 900 }); // phone
    expect(await save(dbA, A, BOOK_A, 400, -20)).toEqual({ ok: true, wordIndex: 900 }); // laptop, older, arrives after
    expect(storedPosition(A, BOOK_A)).toBe("900@11:59:50");
    // but a later deliberate action on the laptop (the person jumped back) does win: the newest time is the truth
    expect(await save(dbA, A, BOOK_A, 400, 0)).toEqual({ ok: true, wordIndex: 400 });
    expect(storedPosition(A, BOOK_A)).toBe("400@12:00:00");
  });

  it("two saves at the same moment from two devices end on one of them, never a mix, and a third older one changes nothing", async () => {
    await Promise.all([save(dbA, A, BOOK_A, 1000, 30), save(clientFor(A), A, BOOK_A, 2000, 31)]);
    expect(["1000@12:00:30", "2000@12:00:31"]).toContain(storedPosition(A, BOOK_A));
    expect(storedPosition(A, BOOK_A)).toBe("2000@12:00:31"); // the later client time always wins, whichever arrives first
    await save(dbA, A, BOOK_A, 5, 29);
    expect(storedPosition(A, BOOK_A)).toBe("2000@12:00:31");
  });

  it("a client time more than five minutes in the future is refused (a wrong clock cannot pin the position)", async () => {
    const r = await save(dbA, A, BOOK_A, 5000, 6 * 60);
    expect(r.ok).toBe(false);
    expect(storedPosition(A, BOOK_A)).toBe("2000@12:00:31");
  });

  it("another person cannot save a position into A's book, and A's position is untouched", async () => {
    const r = await save(dbB, B, BOOK_A, 1, 100);
    expect(r).toMatchObject({ ok: false, message: "That book wasn't found." });
    expect(storedPosition(B, BOOK_A)).toBe("");
    // B calling the database function directly for A's book: the composite key to the book refuses it
    const direct = await raw(dbB).rpc("reader_save_position", { p_book_id: BOOK_A, p_word_index: 1, p_wpm: 300, p_client_updated_at: at(100) });
    expect(direct.error).not.toBeNull();
    expect(storedPosition(B, BOOK_A)).toBe("");
    expect(storedPosition(A, BOOK_A)).toBe("2000@12:00:31");
  });

  it("B cannot read, change or delete A's position row either (row security)", async () => {
    expect((await raw(dbB).from("reader_positions").select("*").eq("book_id", BOOK_A)).data).toEqual([]);
    await raw(dbB).from("reader_positions").update({ word_index: 0 }).eq("book_id", BOOK_A);
    await raw(dbB).from("reader_positions").delete().eq("book_id", BOOK_A);
    expect(storedPosition(A, BOOK_A)).toBe("2000@12:00:31");
  });
});

describe("highlights belong to one person", () => {
  let highlightId = "";

  it("A makes a highlight and sees it", async () => {
    const r = await core.createHighlightCore(dbA, A, { bookId: BOOK_A, startWord: 10, endWord: 20, text: "a passage A marked", note: "A's note" });
    expect(r.ok).toBe(true);
    if (r.ok) highlightId = r.highlight.id;
    const list = await core.listHighlightsCore(dbA, A, BOOK_A);
    expect(list.ok && list.highlights.map((h) => h.text)).toEqual(["a passage A marked"]);
  });

  it("B sees none of it: not in the book list, not in the all-books list, not by a direct query", async () => {
    const forBook = await core.listHighlightsCore(dbB, B, BOOK_A);
    expect(forBook.ok && forBook.highlights).toEqual([]);
    const all = await core.listHighlightsCore(dbB, B, null);
    expect(all.ok && all.highlights).toEqual([]);
    expect((await raw(dbB).from("reader_highlights").select("*").eq("id", highlightId)).data).toEqual([]);
  });

  it("B cannot highlight in A's book, delete A's highlight, or change it", async () => {
    const make = await core.createHighlightCore(dbB, B, { bookId: BOOK_A, startWord: 1, endWord: 2, text: "intruder" });
    expect(make).toMatchObject({ ok: false, message: "That book wasn't found." });
    await core.deleteHighlightCore(dbB, B, highlightId);
    await raw(dbB).from("reader_highlights").delete().eq("id", highlightId);
    await raw(dbB).from("reader_highlights").update({ note: "defaced" }).eq("id", highlightId);
    expect(psql(`select note from public.reader_highlights where id = '${highlightId}'`)).toBe("A's note");
    expect(psql(`select count(*) from public.reader_highlights where user_id = '${B}'`)).toBe("0");
  });

  it("B cannot write a row in A's name (row security refuses it), nor a row for A's book in their own name", async () => {
    const asA = await raw(dbB).from("reader_highlights").insert({ user_id: A, book_id: BOOK_A, start_word: 1, end_word: 2, text: "forged" });
    expect(asA.error).not.toBeNull();
    const ownNameOtherBook = await raw(dbB).from("reader_highlights").insert({ user_id: B, book_id: BOOK_A, start_word: 1, end_word: 2, text: "forged" });
    expect(ownNameOtherBook.error).not.toBeNull();
    expect(psql(`select count(*) from public.reader_highlights where text = 'forged'`)).toBe("0");
  });

  it("A can delete their own", async () => {
    expect(await core.deleteHighlightCore(dbA, A, highlightId)).toEqual({ ok: true });
    expect(psql(`select count(*) from public.reader_highlights where id = '${highlightId}'`)).toBe("0");
  });

  it("highlights of a hidden book are not listed (they come back with the book)", async () => {
    const made = await core.createHighlightCore(dbA, A, { bookId: BOOK_A, startWord: 30, endWord: 31, text: "kept while hidden" });
    expect(made.ok).toBe(true);
    psql(`update public.books set deleted_at = now() where id = '${BOOK_A}'`);
    const all = await core.listHighlightsCore(dbA, A, null);
    expect(all.ok && all.highlights).toEqual([]);
    // a hidden book cannot be opened in the reader, or prepared for it, by its owner either
    expect(await core.getReaderBootstrapCore(dbA, A, BOOK_A)).toMatchObject({ ok: false, message: "That book wasn't found." });
    expect(await core.prepareReaderDocCore(dbA, A, BOOK_A)).toMatchObject({ ok: false });
    psql(`update public.books set deleted_at = null where id = '${BOOK_A}'`);
    expect((await core.getReaderBootstrapCore(dbA, A, BOOK_A)).ok).toBe(true);
    const back = await core.listHighlightsCore(dbA, A, null);
    expect(back.ok && back.highlights.map((h) => h.text)).toEqual(["kept while hidden"]);
  });
});

describe("reading sessions and statistics belong to one person", () => {
  const stretch = { bookId: BOOK_A, startedAt: at(-3600), endedAt: at(-3000), wordsRead: 1500, mode: "page", avgWpm: 250 };

  it("A records a stretch (and a repeat of it is not counted twice)", async () => {
    expect(await core.recordReaderSessionCore(dbA, A, "UTC", stretch, NOW)).toEqual({ ok: true, recorded: true });
    expect(await core.recordReaderSessionCore(dbA, A, "UTC", stretch, NOW)).toEqual({ ok: true, recorded: false });
    expect(psql(`select count(*) from public.reader_sessions where user_id = '${A}'`)).toBe("1");
  });

  it("B cannot record a stretch for A's book, and B's statistics do not include A's reading", async () => {
    expect(await core.recordReaderSessionCore(dbB, B, "UTC", stretch, NOW)).toMatchObject({ ok: false, message: "That book wasn't found." });
    const stats = await core.getReadingStatsCore(dbB, B, "UTC", NOW);
    expect(stats.ok).toBe(true);
    if (stats.ok) expect(JSON.stringify(stats.stats)).not.toContain("1500");
    expect((await raw(dbB).from("reader_sessions").select("*")).data).toEqual([]);
    const mine = await core.getReadingStatsCore(dbA, A, "UTC", NOW);
    expect(mine.ok && JSON.stringify(mine.stats)).toContain("1500");
  });

  it("B cannot write, change or delete rows in A's name or on A's book", async () => {
    const forged = { user_id: A, book_id: BOOK_A, local_date: "2026-12-02", started_at: at(-100), ended_at: at(-50), words_read: 99999, mode: "page" };
    expect((await raw(dbB).from("reader_sessions").insert(forged)).error).not.toBeNull();
    expect((await raw(dbB).from("reader_sessions").insert({ ...forged, user_id: B })).error).not.toBeNull();
    await raw(dbB).from("reader_sessions").update({ words_read: 1 }).eq("user_id", A);
    await raw(dbB).from("reader_sessions").delete().eq("user_id", A);
    expect(psql(`select words_read from public.reader_sessions where user_id = '${A}'`)).toBe("1500");
    expect(psql(`select count(*) from public.reader_sessions where words_read = 99999`)).toBe("0");
  });
});

describe("reader settings belong to one person", () => {
  it("A changes theirs; B still has the defaults and B's change does not touch A's", async () => {
    const a = await core.updateReaderSettingsCore(dbA, A, { wpm: 450, theme: "sepia", voiceUri: "voice-a" });
    expect(a.ok && a.settings).toMatchObject({ wpm: 450, theme: "sepia", voiceUri: "voice-a" });
    const bBefore = await core.loadReaderSettings(dbB, B);
    expect(bBefore).toMatchObject({ wpm: 300, theme: "dark", voiceUri: null });
    const b = await core.updateReaderSettingsCore(dbB, B, { wpm: 600 });
    expect(b.ok && b.settings.wpm).toBe(600);
    const aAfter = await core.loadReaderSettings(dbA, A);
    expect(aAfter).toMatchObject({ wpm: 450, theme: "sepia", voiceUri: "voice-a" });
  });

  it("B cannot read or change A's settings row directly", async () => {
    expect((await raw(dbB).from("user_settings").select("reader_wpm").eq("user_id", A)).data).toEqual([]);
    await raw(dbB).from("user_settings").update({ reader_wpm: 100 }).eq("user_id", A);
    expect(psql(`select reader_wpm from public.user_settings where user_id = '${A}'`)).toBe("450");
    expect((await raw(dbB).from("user_settings").insert({ user_id: A, reader_wpm: 100 })).error).not.toBeNull();
  });
});

describe("every input has a limit (checked in the real database too)", () => {
  it("a highlight longer than 4000 characters is cut to 4000, a note to 2000, never refused by the database", async () => {
    const r = await core.createHighlightCore(dbA, A, { bookId: BOOK_A, startWord: 50, endWord: 51, text: "x".repeat(9000), note: "n".repeat(5000) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.highlight.text.length).toBe(4000);
      expect(r.highlight.note?.length).toBe(2000);
    }
  });

  it("a position past the end of the numbers, a negative one, or a non-number is refused before it reaches the database", async () => {
    for (const wordIndex of [20_000_001, -1, 1.5, "7", null, Number.NaN]) {
      const r = await core.saveReaderPositionCore(dbA, A, { bookId: BOOK_A, wordIndex, wpm: 300, clientUpdatedAt: at(0) }, NOW);
      expect(r.ok).toBe(false);
    }
  });

  it("a highlight outside the book, or ending before it starts, is refused", async () => {
    expect((await core.createHighlightCore(dbA, A, { bookId: BOOK_A, startWord: 9990, endWord: 10000, text: "past the end" })).ok).toBe(false);
    expect((await core.createHighlightCore(dbA, A, { bookId: BOOK_A, startWord: 20, endWord: 10, text: "backwards" })).ok).toBe(false);
  });

  it("a stretch with too many words, too long a span, or a bad mode is refused; a settings voice longer than 500 characters is refused", async () => {
    const base = { bookId: BOOK_A, startedAt: at(-600), endedAt: at(-300), wordsRead: 100, mode: "page", avgWpm: 200 };
    expect((await core.recordReaderSessionCore(dbA, A, "UTC", { ...base, wordsRead: 50_001 }, NOW)).ok).toBe(false);
    expect((await core.recordReaderSessionCore(dbA, A, "UTC", { ...base, startedAt: at(-3 * 86_400) }, NOW)).ok).toBe(false);
    expect((await core.recordReaderSessionCore(dbA, A, "UTC", { ...base, mode: "telepathy" }, NOW)).ok).toBe(false);
    expect((await core.updateReaderSettingsCore(dbA, A, { voiceUri: "v".repeat(501) })).ok).toBe(false);
    expect((await core.updateReaderSettingsCore(dbA, A, { wpm: 5000 })).ok).toBe(false);
  });
});
