import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createServiceRoleClient = vi.fn();
const dispatch = vi.fn();
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => createServiceRoleClient() }));
vi.mock("@/lib/notifications/due-card-notification", () => ({ dispatchDueCardNotifications: (...a: unknown[]) => dispatch(...a) }));

import { POST } from "../route";

const SECRET = "a-long-random-cron-secret-1234567890";
const req = (authorization?: string) => new Request("http://localhost/api/notifications/due", { method: "POST", headers: authorization === undefined ? {} : { authorization } });

describe("POST /api/notifications/due", () => {
  const saved = process.env.CRON_SECRET;
  const savedIngestion = process.env.SELF_MASTERY_INGESTION_SECRET;
  beforeEach(() => {
    createServiceRoleClient.mockReset().mockReturnValue({ tag: "service" });
    dispatch.mockReset().mockResolvedValue({ checked: 3, sent: 2, failed: 0 });
    process.env.CRON_SECRET = SECRET;
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (saved === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = saved;
    if (savedIngestion === undefined) delete process.env.SELF_MASTERY_INGESTION_SECRET;
    else process.env.SELF_MASTERY_INGESTION_SECRET = savedIngestion;
  });

  it("with the right secret it runs the dispatch with the server's own client and answers with counts only", async () => {
    const res = await POST(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, checked: 3, sent: 2, failed: 0 });
    expect(dispatch).toHaveBeenCalledWith({ tag: "service" }, expect.any(Date));
  });
  it.each([
    ["no header", undefined],
    ["a wrong secret", "Bearer nope"],
    ["the right secret without 'Bearer '", SECRET],
    ["an empty bearer", "Bearer "],
    ["a different scheme", `Basic ${SECRET}`],
  ])("refuses %s with 401 and touches nothing", async (_n, header) => {
    const res = await POST(req(header));
    expect(res.status).toBe(401);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("the book-processing secret does not open this door", async () => {
    process.env.SELF_MASTERY_INGESTION_SECRET = "the-ingestion-secret-0987654321";
    expect((await POST(req("Bearer the-ingestion-secret-0987654321"))).status).toBe(401);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("the timer secret is its own: with CRON_SECRET unset the book-processing secret is not accepted instead (503, nothing run)", async () => {
    delete process.env.CRON_SECRET;
    process.env.SELF_MASTERY_INGESTION_SECRET = "the-ingestion-secret-0987654321";
    expect((await POST(req("Bearer the-ingestion-secret-0987654321"))).status).toBe(503);
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("secret not set: refuses EVERY call with 503, even one that sends something that looks right", async () => {
    delete process.env.CRON_SECRET;
    for (const h of [undefined, "Bearer ", "Bearer undefined", `Bearer ${SECRET}`]) expect((await POST(req(h))).status).toBe(503);
    process.env.CRON_SECRET = "";
    expect((await POST(req("Bearer "))).status).toBe(503);
    expect(createServiceRoleClient).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("a failing run answers 500 with a fixed word, never the error's text", async () => {
    dispatch.mockRejectedValue(new Error("SECRET connection string leaked here"));
    const res = await POST(req(`Bearer ${SECRET}`));
    expect(res.status).toBe(500);
    const body = JSON.stringify(await res.json());
    expect(body).toBe(JSON.stringify({ ok: false, reason: "failed" }));
    expect(body).not.toContain("SECRET");
  });
  it("only POST is offered", async () => {
    const mod = await import("../route");
    expect(Object.keys(mod).filter((k) => ["GET", "PUT", "PATCH", "DELETE"].includes(k))).toEqual([]);
  });
});
