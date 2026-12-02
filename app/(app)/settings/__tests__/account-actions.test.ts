import { beforeEach, describe, expect, it, vi } from "vitest";

// The action decides WHO is deleted from the session alone. Everything it hands on is recorded here.
let signedIn: { id: string; email: string | null } | null = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.test" };
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: async () => signedIn }));
const signOutMock = vi.fn(async (..._a: unknown[]) => ({ error: null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { signOut: signOutMock } }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`);
  },
}));
const opsIds: string[] = [];
const opsMock = {
  consumeTry: vi.fn(async () => ({ allowed: true as const })),
  listFiles: vi.fn(async () => ["11111111-1111-4111-8111-111111111111/a.pdf"]),
  purge: vi.fn(async () => {}),
  isGone: vi.fn(async () => true),
  removeFiles: vi.fn(async () => ({ remaining: 0 })),
  forgetTries: vi.fn(async () => {}),
};
vi.mock("@/lib/account/delete-account-server", () => ({
  accountServerOps: (id: string) => {
    opsIds.push(id);
    return opsMock;
  },
}));
const verifyMock = vi.fn(async (..._a: unknown[]) => true);
vi.mock("@/lib/account/verify-password", () => ({ verifyCurrentPassword: (...a: unknown[]) => verifyMock(...a) }));

const { deleteMyAccount } = await import("../account-actions");

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};
const GOOD = { password: "correct horse battery", confirmation: "DELETE MY ACCOUNT" };

beforeEach(() => {
  signedIn = { id: "11111111-1111-4111-8111-111111111111", email: "a@example.test" };
  opsIds.length = 0;
  verifyMock.mockReset().mockResolvedValue(true);
  signOutMock.mockClear();
  for (const m of Object.values(opsMock)) m.mockClear();
});

describe("deleteMyAccount", () => {
  it("a signed-out caller is sent to sign in and nothing is touched", async () => {
    signedIn = null;
    await expect(deleteMyAccount({}, form(GOOD))).rejects.toThrow("NEXT_REDIRECT /login");
    expect(opsIds).toEqual([]);
    expect(verifyMock).not.toHaveBeenCalled();
  });

  it("THE ID COMES ONLY FROM THE SESSION: a user id (or anything else) in the form changes nothing", async () => {
    const other = "22222222-2222-4222-8222-222222222222";
    await expect(deleteMyAccount({}, form({ ...GOOD, userId: other, user_id: other, id: other, email: "b@example.test" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(opsIds).toEqual(["11111111-1111-4111-8111-111111111111"]);
    expect(verifyMock).toHaveBeenCalledWith("a@example.test", GOOD.password, "11111111-1111-4111-8111-111111111111");
  });

  it("the password is checked for the signed-in person's own email and id, never a typed one", async () => {
    await expect(deleteMyAccount({}, form({ ...GOOD, email: "someone-else@example.test" }))).rejects.toThrow("NEXT_REDIRECT");
    expect(verifyMock.mock.calls[0]![0]).toBe("a@example.test");
  });

  it("a wrong password returns a message, deletes nothing, and the person stays signed in", async () => {
    verifyMock.mockResolvedValue(false);
    const r = await deleteMyAccount({}, form(GOOD));
    expect(r.error).toMatch(/password isn't right/);
    expect(opsMock.purge).not.toHaveBeenCalled();
    expect(signOutMock).not.toHaveBeenCalledWith({ scope: "local" });
  });

  it("a failed purge returns a message and does not sign this device out", async () => {
    opsMock.purge.mockRejectedValueOnce(new Error("boom"));
    opsMock.isGone.mockResolvedValueOnce(false);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const r = await deleteMyAccount({}, form(GOOD));
    expect(r.error).toMatch(/couldn't delete your account\. Nothing was deleted/);
    expect(opsMock.removeFiles).not.toHaveBeenCalled();
    expect(signOutMock).not.toHaveBeenCalledWith({ scope: "local" });
  });

  it("success: the purge gets the listed files, nothing is signed out before it, this device is signed out after, and the person is sent to sign in with the notice", async () => {
    await expect(deleteMyAccount({}, form(GOOD))).rejects.toThrow("NEXT_REDIRECT /login?deleted=1");
    expect(opsMock.purge).toHaveBeenCalledTimes(1);
    expect(opsMock.purge).toHaveBeenCalledWith(["11111111-1111-4111-8111-111111111111/a.pdf"]);
    expect(signOutMock).toHaveBeenCalledTimes(1);
    expect(signOutMock).toHaveBeenCalledWith({ scope: "local" });
  });

  it("a missing form value is the same as a wrong one: refused, nothing touched", async () => {
    const r = await deleteMyAccount({}, form({}));
    expect(r.error).toBeTruthy();
    expect(opsMock.consumeTry).not.toHaveBeenCalled();
  });
});
