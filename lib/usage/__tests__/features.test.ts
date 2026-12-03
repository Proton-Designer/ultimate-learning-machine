// @vitest-environment node
import { readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FEATURES, featureOf, isFeature } from "../features";

const ID = "33333333-3333-4333-8333-333333333333";
const root = path.resolve(__dirname, "../../../app/(app)");
function pages(dir: string, at = ""): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "__tests__" ? [] : pages(full, `${at}/${name}`);
    return name === "page.tsx" ? [at.replace(/\[[^\]]+\]/g, ID)] : [];
  });
}

describe("which feature a page is", () => {
  it("every signed-in page counts as one, except the password page", () => {
    const found = pages(root);
    expect(found.length).toBeGreaterThan(10);
    expect(found.filter((p) => featureOf(p) === null)).toEqual(["/reset-password"]);
  });
  it("every feature has a page, and no two pages share one", () => {
    const used = pages(root).map(featureOf).filter(Boolean);
    expect([...used].sort()).toEqual(Object.keys(FEATURES).sort());
  });
  it("a page that doesn't exist, or an id that isn't one, counts as nothing; a closing slash changes nothing", () => {
    expect([featureOf("/library/abc"), featureOf("/nope"), featureOf("/feed/"), featureOf("/")]).toEqual([null, null, "feed", null]);
    expect([isFeature("feed"), isFeature("toString"), isFeature(3)]).toEqual([true, false, false]);
  });
});
