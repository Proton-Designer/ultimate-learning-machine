import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { readerDocPath as webDocPath } from "../../../lib/reader/server/paths";
import { readerDocPath } from "./reader";

describe("phone reader", () => {
  it("reads the same stored document the web writes", () => {
    expect(readerDocPath("u1", "b1")).toBe(webDocPath("u1", "b1"));
  });
});
