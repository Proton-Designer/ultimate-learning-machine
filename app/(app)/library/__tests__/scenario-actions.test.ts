import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), write: vi.fn(), revalidate: vi.fn() }));
vi.mock("@/lib/supabase/auth", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/self-mastery/scenarios", () => ({ writeScenarios: m.write }));
vi.mock("next/cache", () => ({ revalidatePath: m.revalidate }));

import { writeScenarioQuestions } from "../scenario-actions";

const ID = "11111111-2222-4333-8444-555555555555";
const supabase = {};

beforeEach(() => {
  vi.clearAllMocks();
  m.requireUser.mockResolvedValue({ supabase, userId: "u1" });
  m.write.mockResolvedValue({ status: "ran", written: 2, rejected: 0, left: 0, stopped: null });
});

describe("writeScenarioQuestions", () => {
  it("writes for the signed-in person (never an id from the screen) and redraws the book page", async () => {
    expect(await writeScenarioQuestions(ID)).toMatchObject({ written: 2 });
    expect(m.write).toHaveBeenCalledWith(supabase, "u1", ID);
    expect(m.revalidate).toHaveBeenCalledWith(`/library/${ID}`);
  });

  it("nothing written: no redraw", async () => {
    m.write.mockResolvedValue({ status: "nothing" });
    expect(await writeScenarioQuestions(ID)).toEqual({ status: "nothing" });
    expect(m.revalidate).not.toHaveBeenCalled();
  });

  it.each(["", "x".repeat(5000), 7 as unknown as string])("a value that is not an id writes nothing (%#)", async (bad) => {
    expect(await writeScenarioQuestions(bad)).toEqual({ status: "error" });
    expect(m.write).not.toHaveBeenCalled();
  });

  it("signed out: refused before anything", async () => {
    m.requireUser.mockRejectedValue(new Error("signed out"));
    await expect(writeScenarioQuestions(ID)).rejects.toThrow("signed out");
    expect(m.write).not.toHaveBeenCalled();
  });

  it("a failure is an answer, and the error's details are not logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    m.write.mockRejectedValue(Object.assign(new Error("secret detail"), { code: "XX000" }));
    expect(await writeScenarioQuestions(ID)).toEqual({ status: "error" });
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret detail");
    log.mockRestore();
  });
});
