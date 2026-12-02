import { beforeEach, describe, expect, it, vi } from "vitest";

// forgetTries must remove ONLY the deleted person's own try counter. The table it works on is shared: other people's counters for the
// same limit, and other limiters' rows (the connector's, for example), live in it too. This fake table holds all of those and applies
// whatever filter the code sends, so a filter that is too wide removes the wrong rows and the test sees it.
type Row = { bucket_key: string };
let table: Row[] = [];
let failing = false;

function fakeServiceClient() {
  return {
    from(name: string) {
      if (name !== "mcp_rate_limit_buckets") throw new Error(`unexpected table ${name}`);
      return {
        delete() {
          let keep: (r: Row) => boolean = () => false; // no filter at all would remove every row
          const chain = {
            eq(column: string, value: string) {
              const prev = keep;
              keep = (r) => prev(r) || (r as Record<string, string>)[column] !== value;
              return chain;
            },
            neq(column: string, value: string) {
              const prev = keep;
              keep = (r) => prev(r) || (r as Record<string, string>)[column] === value;
              return chain;
            },
            like(column: string, pattern: string) {
              const re = new RegExp(`^${pattern.replace(/%/g, ".*")}$`);
              const prev = keep;
              keep = (r) => prev(r) || !re.test((r as Record<string, string>)[column]);
              return chain;
            },
            then(resolve: (v: { error: null }) => unknown, reject: (e: unknown) => unknown) {
              if (failing) return Promise.reject(new Error("table unreachable")).then(resolve, reject);
              table = table.filter(keep);
              return Promise.resolve({ error: null }).then(resolve);
            },
          };
          return chain;
        },
      };
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => fakeServiceClient() }));

const { accountServerOps } = await import("../delete-account-server");

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  failing = false;
  table = [
    { bucket_key: `delete-account:${A}` },
    { bucket_key: `delete-account:${B}` },
    { bucket_key: `connector:${A}` }, // another limiter's counter, even for the same person
    { bucket_key: "connector:global" },
    { bucket_key: `delete-account:${A}:extra` }, // a longer key that only STARTS like the person's own
  ];
});

describe("forgetTries", () => {
  it("removes only the deleted person's own counter", async () => {
    await accountServerOps(A).forgetTries();
    expect(table.map((r) => r.bucket_key).sort()).toEqual([`connector:${A}`, "connector:global", `delete-account:${A}:extra`, `delete-account:${B}`].sort());
  });

  it("removes only the other person's counter when it is the other person who is deleted", async () => {
    await accountServerOps(B).forgetTries();
    expect(table.map((r) => r.bucket_key)).toContain(`delete-account:${A}`);
    expect(table.map((r) => r.bucket_key)).not.toContain(`delete-account:${B}`);
    expect(table).toHaveLength(4);
  });

  it("never throws, even when the table cannot be reached (the counter row is harmless)", async () => {
    failing = true;
    await expect(accountServerOps(A).forgetTries()).resolves.toBeUndefined();
  });
});
