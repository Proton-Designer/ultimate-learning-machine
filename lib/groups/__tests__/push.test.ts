// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { XP_RECALL } from "@/lib/self-mastery/xp/rule";

const loadXpRows = vi.fn();
vi.mock("@/lib/self-mastery/xp/get-xp", () => ({ loadXpRows: (...a: unknown[]) => loadXpRows(...a) }));
import { pushActivity } from "../push";

type Answer = { data: unknown; error: { code?: string; message?: string } | null };
const NOW = new Date("2026-12-16T17:00:00Z");

/** A fake client: every read of a table answers what `tables` says (a function gets the select string); every rpc is recorded. */
function fake(tables: Record<string, Answer | ((columns: string) => Answer)>, rpcAnswer: (name: string) => Answer = () => ({ data: null, error: null })) {
  const reads: { table: string; columns: string; filters: unknown[][] }[] = [];
  const rpc = vi.fn(async (name: string) => rpcAnswer(name));
  const from = (table: string) => {
    const read = { table, columns: "", filters: [] as unknown[][] };
    const chain: Record<string, unknown> = {};
    for (const op of ["eq", "in", "is", "order", "limit"]) chain[op] = (...a: unknown[]) => (read.filters.push([op, ...a]), chain);
    chain.select = (columns: string) => ((read.columns = columns), reads.push(read), chain);
    chain.then = (ok: (v: Answer) => unknown, bad: (e: unknown) => unknown) => {
      const t = tables[table];
      const answer = typeof t === "function" ? t(read.columns) : (t ?? { data: [], error: null });
      return Promise.resolve(answer).then(ok, bad);
    };
    return chain;
  };
  return { client: { from, rpc } as never, rpc, reads };
}

beforeEach(() => {
  loadXpRows.mockReset().mockResolvedValue({ recalls: [{ cardId: "a", at: "2026-12-16T10:00:00Z" }], remembered: [], applied: [], passed: [] });
});

describe("pushActivity", () => {
  it("someone shown in no group: reads nothing of their own and sends nothing", async () => {
    const { client, rpc, reads } = fake({ group_members: { data: [{ show_points: false, show_reading: false, activity_updated_at: null }], error: null } });
    expect(await pushActivity(client, "me", "UTC", 0, NOW)).toBe("off");
    expect(rpc).not.toHaveBeenCalled();
    expect(loadXpRows).not.toHaveBeenCalled();
    expect(reads.map((r) => r.table)).toEqual(["group_members"]);
  });

  it("points shown, reading not: sends points only and never reads the reader's rows", async () => {
    const { client, rpc, reads } = fake({ group_members: { data: [{ show_points: true, show_reading: false, activity_updated_at: null }], error: null } });
    expect(await pushActivity(client, "me", "UTC", 0, NOW)).toBe("pushed");
    expect(rpc).toHaveBeenCalledWith("set_group_activity", { p_points: XP_RECALL, p_points_week: XP_RECALL, p_points_month: XP_RECALL, p_reading_title: null, p_reading_pct: null, p_words_today: null });
    expect(reads.map((r) => r.table)).toEqual(["group_members"]);
  });

  it("reading shown, points not: sends the book read last that is still in the library, its %, and today's words; no points read", async () => {
    const { client, rpc, reads } = fake({
      group_members: { data: [{ show_points: false, show_reading: true, activity_updated_at: null }], error: null },
      reader_positions: { data: [{ book_id: "binned", word_index: 5 }, { book_id: "k", word_index: 250 }], error: null },
      reader_sessions: { data: [{ words_read: 1200 }, { words_read: 1900 }], error: null },
      books: { data: [{ id: "k", title: "Deep Work", reader_word_count: 1000 }], error: null },
    });
    expect(await pushActivity(client, "me", "America/New_York", 0, NOW)).toBe("pushed");
    expect(loadXpRows).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith("set_group_activity", { p_points: null, p_points_week: null, p_points_month: null, p_reading_title: "Deep Work", p_reading_pct: 25, p_words_today: 3100 });
    // only the person's own rows, and today's in their own time zone
    for (const r of reads) expect(r.filters).toContainEqual(["eq", "user_id", "me"]);
    expect(reads.find((r) => r.table === "reader_sessions")?.filters).toContainEqual(["eq", "local_date", "2026-12-16"]);
    expect(reads.find((r) => r.table === "books")?.filters).toContainEqual(["is", "deleted_at", null]);
  });

  it("no book opened yet: no title and no %, words still counted", async () => {
    const { client, rpc } = fake({
      group_members: { data: [{ show_points: false, show_reading: true, activity_updated_at: null }], error: null },
      reader_positions: { data: [], error: null },
      reader_sessions: { data: [], error: null },
    });
    await pushActivity(client, "me", "UTC", 0, NOW);
    expect(rpc).toHaveBeenCalledWith("set_group_activity", expect.objectContaining({ p_reading_title: null, p_reading_pct: null, p_words_today: 0 }));
  });

  it("skips while every shown group got numbers less than the gap ago", async () => {
    const recent = "2026-12-16T16:58:00Z";
    const { client, rpc } = fake({ group_members: { data: [{ show_points: true, show_reading: false, activity_updated_at: recent }], error: null } });
    expect(await pushActivity(client, "me", "UTC", 5 * 60_000, NOW)).toBe("skipped");
    expect(rpc).not.toHaveBeenCalled();
    const old = fake({ group_members: { data: [{ show_points: true, activity_updated_at: recent }, { show_points: true, activity_updated_at: "2026-12-16T10:00:00Z" }], error: null } });
    expect(await pushActivity(old.client, "me", "UTC", 5 * 60_000, NOW)).toBe("pushed");
  });

  it("before the database file is applied: falls back to points only, as before", async () => {
    const { client, rpc } = fake(
      { group_members: (columns) => (columns.includes("show_reading") ? { data: null, error: { code: "42703" } } : { data: [{ show_points: true }], error: null }) },
      (name) => (name === "set_group_activity" ? { data: null, error: { code: "PGRST202" } } : { data: null, error: null }),
    );
    expect(await pushActivity(client, "me", "UTC", 0, NOW)).toBe("pushed");
    expect(rpc).toHaveBeenLastCalledWith("refresh_group_points", { p_points: XP_RECALL, p_points_week: XP_RECALL });
  });

  it("a failed read or send throws (the caller decides what to say)", async () => {
    const { client } = fake({ group_members: { data: null, error: { code: "XX000" } } });
    await expect(pushActivity(client, "me", "UTC", 0, NOW)).rejects.toBeTruthy();
    const refused = fake({ group_members: { data: [{ show_points: true, show_reading: false }], error: null } }, () => ({ data: null, error: { code: "23514" } }));
    await expect(pushActivity(refused.client, "me", "UTC", 0, NOW)).rejects.toBeTruthy();
  });
});
