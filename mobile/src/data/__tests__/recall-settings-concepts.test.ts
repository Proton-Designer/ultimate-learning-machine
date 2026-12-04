import { describe, expect, it } from "vitest";

import { loadConceptMap } from "../concepts";
import { MAX_WRITTEN_CHARS, finishRecall, markIdea, newRecallId } from "../recall";
import { loadKeyStatuses, saveAboutYou, saveReviewSettings } from "../settings";
import { fakeClient } from "./fake-client";

describe("write what you remember", () => {
  it("makes an id the database takes", () => {
    expect(newRecallId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newRecallId(() => 0)).toBe("00000000-0000-4000-8000-000000000000");
    expect(newRecallId(() => 0.9999)).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });
  it("nothing written or too much is refused and nothing is sent; what is saved is what was written", async () => {
    const { client, calls } = fakeClient({}, { rpc: { save_recall: () => ({ data: "saved" }) } });
    expect(await finishRecall(client, "b", "r", "  \n ")).toBe("empty");
    expect(await finishRecall(client, "b", "r", "x".repeat(MAX_WRITTEN_CHARS + 1))).toBe("too_long");
    expect(calls).toHaveLength(0);
    expect(await finishRecall(client, "b", "r", "one\r\ntwo")).toBe("saved");
    expect(calls[0]).toMatchObject({ table: "save_recall", value: { p_id: "r", p_book_id: "b", p_written: "one\ntwo" } });
  });
  it("a save that fails is told, and a mark that changed no row is not claimed", async () => {
    expect(await finishRecall(fakeClient({}, { fail: ["save_recall"] }).client, "b", "r", "x")).toBe("failed");
    expect(await markIdea(fakeClient({ book_recall_ideas: [] }).client, "me", "r", "l", "missed")).toBe(false);
    expect(await markIdea(fakeClient({ book_recall_ideas: [{ user_id: "me", recall_id: "r", lesson_id: "l", mark: null }] }).client, "me", "r", "l", "missed")).toBe(true);
  });
});

describe("settings", () => {
  it("values outside the limits are refused before anything is written", async () => {
    const { client, calls } = fakeClient();
    expect(await saveReviewSettings(client, "me", { dailyNewLimit: 51, sessionTargetMinutes: 12 })).toMatchObject({ ok: false });
    expect(await saveAboutYou(client, "me", { role: "x".repeat(201), businesses: "", goals: "" })).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });
  it("only the last four characters of a key are ever asked for; a failed read is not 'no keys'", async () => {
    const { client, calls } = fakeClient({ user_api_keys: [{ user_id: "me", provider: "deepseek", key_last4: "1234" }] });
    const found = (await loadKeyStatuses(client, "me"))!;
    expect(found.find((k) => k.id === "deepseek")).toMatchObject({ label: "DeepSeek", last4: "1234" });
    expect(found.filter((k) => k.last4 === null).length).toBe(found.length - 1);
    expect(calls[0]!.columns).toBe("provider, key_last4");
    expect(await loadKeyStatuses(fakeClient({}, { fail: ["user_api_keys"] }).client, "me")).toBeNull();
  });
});

describe("the concept map", () => {
  it("still shows when the progress can't be read, and says that", async () => {
    const lesson = { id: "l", user_id: "me", book_id: "b", status: "active", rank: 1, title: "Save first", core_claim: "c", mechanism: "m", provenance_quote: "q", page_ref: 1 };
    const { client } = fakeClient({ books: [{ id: "b", user_id: "me", title: "B", status: "ready" }], lessons: [lesson] }, { fail: ["cards"] });
    const { map, skill } = await loadConceptMap(client, "me");
    expect(map.concepts.map((c) => c.name)).toEqual(["Save first"]);
    expect(skill).toEqual({ status: "failed" });
  });
});
