import { describe, expect, it } from "vitest";
import { readMcpAuth } from "../auth-info";

const CLIENT = { __fake: "the person's client" };

describe("readMcpAuth", () => {
  it("extracts userId/tokenId/client/scopes from a well-formed AuthInfo", () => {
    const result = readMcpAuth({ scopes: ["read", "write"], extra: { userId: "u1", tokenId: "t1", client: CLIENT } });
    expect(result).toEqual({ userId: "u1", tokenId: "t1", client: CLIENT, scopes: ["read", "write"] });
  });

  it("returns null when authInfo is undefined", () => {
    expect(readMcpAuth(undefined)).toBeNull();
  });

  it("returns null when extra is missing", () => {
    expect(readMcpAuth({ scopes: ["read"] })).toBeNull();
  });

  it("returns null when extra is missing userId, tokenId or the person's client", () => {
    expect(readMcpAuth({ scopes: ["read"], extra: { userId: "u1", client: CLIENT } })).toBeNull();
    expect(readMcpAuth({ scopes: ["read"], extra: { tokenId: "t1", client: CLIENT } })).toBeNull();
    expect(readMcpAuth({ scopes: ["read"], extra: { userId: "u1", tokenId: "t1" } })).toBeNull();
    expect(readMcpAuth({ scopes: ["read"], extra: { userId: "u1", tokenId: "t1", client: null } })).toBeNull();
    expect(readMcpAuth({ scopes: ["read"], extra: { userId: "u1", tokenId: "t1", client: "a string" } })).toBeNull();
  });

  it("filters out any scope that isn't a real McpScope, defensively (kill_list is not one)", () => {
    const result = readMcpAuth({ scopes: ["read", "admin", "kill_list", "write"], extra: { userId: "u1", tokenId: "t1", client: CLIENT } });
    expect(result?.scopes).toEqual(["read", "write"]);
  });
});
