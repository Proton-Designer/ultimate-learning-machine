// @vitest-environment node
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { makeFakeMcpDb } from "./fake-mcp-tables";
import { AUTH_CODE_TTL_SECONDS, consumeAuthorizationCode, mintAuthorizationCode, signInCodeStillThere, withdrawExchange } from "../oauth";
import { fakeDb, type Tables } from "./fake-db";
import { tokenAllowsOperation } from "../tokens";
import { AUTH_FAILURE_LIMIT, AUTH_FAILURE_WINDOW_SECONDS } from "../auth-failure-limit";

const VERIFIER = "a-code-verifier-that-is-long-enough-0123456789-0123456789";
const CHALLENGE = createHash("sha256").update(VERIFIER).digest("base64url");
const REDIRECT = "https://app.example.com/cb";
const sha = (v: string) => createHash("sha256").update(v).digest("hex");

async function mint() {
  const db = makeFakeMcpDb({ mcp_oauth_codes: [] });
  const r = await mintAuthorizationCode(db.client, { clientId: "c1", userId: "u1", redirectUri: REDIRECT, codeChallenge: CHALLENGE, codeChallengeMethod: "S256", scopes: ["read"] });
  if (!r.ok) throw new Error(r.message);
  return { db, code: r.code };
}
const params = (code: string, over: Record<string, string> = {}) => ({ rawCode: code, clientId: "c1", redirectUri: REDIRECT, codeVerifier: VERIFIER, ...over });

describe("authorization codes, on an in-memory table", () => {
  it("a new code lives at most the short lifetime", async () => {
    const { db } = await mint();
    const seconds = (Date.parse(db.tables.mcp_oauth_codes[0].expires_at as string) - Date.now()) / 1000;
    expect(AUTH_CODE_TTL_SECONDS).toBeLessThanOrEqual(120);
    expect(seconds).toBeLessThanOrEqual(AUTH_CODE_TTL_SECONDS + 1);
    expect(seconds).toBeGreaterThan(0);
  });

  it("is stored only as a hash", async () => {
    const { db, code } = await mint();
    expect(db.tables.mcp_oauth_codes[0].code_hash).toBe(sha(code));
    expect(JSON.stringify(db.tables.mcp_oauth_codes)).not.toContain(code);
  });

  it("the first use works, the second is refused", async () => {
    const { db, code } = await mint();
    expect((await consumeAuthorizationCode(db.client, params(code))).ok).toBe(true);
    expect((await consumeAuthorizationCode(db.client, params(code))).ok).toBe(false);
  });

  it("a code already marked used is refused even when everything else matches", async () => {
    const { db, code } = await mint();
    db.tables.mcp_oauth_codes[0].used_at = new Date().toISOString();
    expect((await consumeAuthorizationCode(db.client, params(code))).ok).toBe(false);
  });

  it("an expired code is refused", async () => {
    const { db, code } = await mint();
    db.tables.mcp_oauth_codes[0].expires_at = new Date(Date.now() - 60_000).toISOString();
    expect((await consumeAuthorizationCode(db.client, params(code))).ok).toBe(false);
  });

  it.each(["https://app.example.com/cb2", "https://app.example.com/c", "https://app.example.com/cb/", "https://app.example.com/cb?x=1", "https://APP.example.com/cb", "http://app.example.com/cb"])(
    "the redirect address at the token step must equal the one at the consent step EXACTLY: %s is refused",
    async (near) => {
      const { db, code } = await mint();
      expect((await consumeAuthorizationCode(db.client, params(code, { redirectUri: near }))).ok).toBe(false);
    },
  );

  it("the exact redirect address works", async () => {
    const { db, code } = await mint();
    expect((await consumeAuthorizationCode(db.client, params(code))).ok).toBe(true);
  });
});

describe("pinned limits and scopes", () => {
  it("the failed-try limit is 30 a minute", () => {
    expect(AUTH_FAILURE_LIMIT).toBe(30);
    expect(AUTH_FAILURE_WINDOW_SECONDS).toBe(60);
  });

  it("a jobs-only token may do only the four job operations, nothing else", () => {
    for (const op of ["agent.job.read", "agent.job.claim", "agent.job.submit", "agent.job.fail"]) expect(tokenAllowsOperation(["jobs"], "read", op)).toBe(true);
    for (const op of ["self_mastery.book.read", "self_mastery.lesson.write", "agent.job.other", "agent.job"]) {
      expect(tokenAllowsOperation(["jobs"], "read", op), op).toBe(false);
      expect(tokenAllowsOperation(["jobs"], "write", op), op).toBe(false);
    }
  });

  it("read and write tokens pass for their own scope only", () => {
    expect(tokenAllowsOperation(["read"], "read", "x.y.read")).toBe(true);
    expect(tokenAllowsOperation(["read"], "write", "x.y.save")).toBe(false);
    expect(tokenAllowsOperation(["write"], "read", "x.y.read")).toBe(false);
    expect(tokenAllowsOperation(["read", "write"], "write", "x.y.save")).toBe(true);
  });
});

describe("looking again after an exchange (the person may have ended their connections meanwhile)", () => {
  it("a consumed code names its row; the row is there until it is deleted, and an unreadable row counts as gone", async () => {
    const { db, code } = await mint();
    const used = await consumeAuthorizationCode(db.client, params(code));
    if (!used.ok) throw new Error(used.message);
    expect(used.codeId).toBe(db.tables.mcp_oauth_codes[0]!.id);
    expect(await signInCodeStillThere(db.client, used.codeId)).toBe(true);
    db.failOn.add("mcp_oauth_codes:select");
    expect(await signInCodeStillThere(db.client, used.codeId)).toBe(false);
    db.failOn.clear();
    db.tables.mcp_oauth_codes.length = 0;
    expect(await signInCodeStillThere(db.client, used.codeId)).toBe(false);
  });

  it("taking a pair back revokes that token and removes its renewal key, and nothing else (not another token, not another person's)", async () => {
    const tables: Tables = {
      mcp_access_tokens: [
        { id: "t1", user_id: "u1", revoked_at: null },
        { id: "t2", user_id: "u1", revoked_at: null },
        { id: "t1", user_id: "u2", revoked_at: null },
      ],
      mcp_oauth_refresh_tokens: [
        { id: "k1", access_token_id: "t1", user_id: "u1" },
        { id: "k2", access_token_id: "t2", user_id: "u1" },
        { id: "k3", access_token_id: "t1", user_id: "u2" },
      ],
    };
    await withdrawExchange(fakeDb(tables, { userId: null, label: "service" }).client, "u1", "t1");
    expect(tables.mcp_access_tokens!.map((r) => r.revoked_at !== null)).toEqual([true, false, false]);
    expect(tables.mcp_oauth_refresh_tokens!.map((r) => r.id)).toEqual(["k2", "k3"]);
  });
});
