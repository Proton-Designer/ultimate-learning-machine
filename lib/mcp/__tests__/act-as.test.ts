// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

const verifyAccessToken = vi.fn();
const isUserActive = vi.fn();
const mintSessionJwt = vi.fn();
const buildUserScopedClient = vi.fn();
vi.mock("../tokens", () => ({ verifyAccessToken: (...a: unknown[]) => verifyAccessToken(...a) }));
vi.mock("../active-user", () => ({ isUserActive: (...a: unknown[]) => isUserActive(...a) }));
vi.mock("../session", () => ({ mintSessionJwt: (...a: unknown[]) => mintSessionJwt(...a), buildUserScopedClient: (...a: unknown[]) => buildUserScopedClient(...a) }));

const { actAsTokenOwner } = await import("../act-as");
const SERVICE = { marker: "service" } as never;

beforeEach(() => {
  for (const m of [verifyAccessToken, isUserActive, mintSessionJwt, buildUserScopedClient]) m.mockReset();
  verifyAccessToken.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes: ["read"] });
  isUserActive.mockResolvedValue(true);
  mintSessionJwt.mockResolvedValue("signed.session");
  buildUserScopedClient.mockReturnValue({ marker: "user-client" });
});

describe("actAsTokenOwner: verify, then active, then sign", () => {
  it("a good token for an active person gives a client for THAT person, signed with the token owner's id", async () => {
    const acting = await actAsTokenOwner(SERVICE, "raw", "read");
    expect(acting).toEqual({ userId: "user-1", tokenId: "tok-1", scopes: ["read"], client: { marker: "user-client" } });
    expect(verifyAccessToken).toHaveBeenCalledWith(SERVICE, "raw", "read");
    expect(mintSessionJwt).toHaveBeenCalledWith("user-1");
    expect(buildUserScopedClient).toHaveBeenCalledWith("signed.session");
  });

  it("a token that does not verify signs nothing and never asks about the person", async () => {
    verifyAccessToken.mockResolvedValue(null);
    expect(await actAsTokenOwner(SERVICE, "raw")).toBeNull();
    expect(isUserActive).not.toHaveBeenCalled();
    expect(mintSessionJwt).not.toHaveBeenCalled();
  });

  it("a deleted or banned person signs nothing", async () => {
    isUserActive.mockResolvedValue(false);
    expect(await actAsTokenOwner(SERVICE, "raw")).toBeNull();
    expect(isUserActive).toHaveBeenCalledWith(SERVICE, "user-1");
    expect(mintSessionJwt).not.toHaveBeenCalled();
    expect(buildUserScopedClient).not.toHaveBeenCalled();
  });

  it("a signer that fails (no secret) gives null, never an error that says why", async () => {
    mintSessionJwt.mockRejectedValue(new Error("The connector's session secret is not set."));
    expect(await actAsTokenOwner(SERVICE, "raw")).toBeNull();
    expect(buildUserScopedClient).not.toHaveBeenCalled();
  });

  it("every failure looks the same (null): a bad token, an inactive person and a failed signer are indistinguishable", async () => {
    verifyAccessToken.mockResolvedValueOnce(null);
    const bad = await actAsTokenOwner(SERVICE, "raw");
    isUserActive.mockResolvedValueOnce(false);
    const inactive = await actAsTokenOwner(SERVICE, "raw");
    mintSessionJwt.mockRejectedValueOnce(new Error("x"));
    const failed = await actAsTokenOwner(SERVICE, "raw");
    expect([bad, inactive, failed]).toEqual([null, null, null]);
  });
});
