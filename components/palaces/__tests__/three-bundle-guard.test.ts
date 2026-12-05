import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * three.js is big. It may only be imported under components/palaces/house/, and that folder's scene may only be reached through next/dynamic from
 * components/palaces/house-view.tsx, so no other page's bundle carries it. Test files are skipped: they never ship.
 */
const root = path.resolve(__dirname, "../../..");
const SCAN = ["app", "components", "lib"];
const HOUSE_DIR = "components/palaces/house/";

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "__tests__" ? [] : files(full);
    return /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name) ? [full] : [];
  });
}

const rel = (file: string) => path.relative(root, file).split(path.sep).join("/");
const sources = SCAN.flatMap((d) => files(path.join(root, d))).map((file) => ({ file: rel(file), text: readFileSync(file, "utf8") }));

/** Every module specifier a file imports: static, side-effect, re-export, dynamic import() and require(). */
function specifiers(text: string): { spec: string; dynamic: boolean }[] {
  const found: { spec: string; dynamic: boolean }[] = [];
  for (const m of text.matchAll(/(?:^|[\s;])(?:import|export)\b[^'"`;]*?\bfrom\s*["']([^"']+)["']/g)) found.push({ spec: m[1]!, dynamic: false });
  for (const m of text.matchAll(/(?:^|[\s;])import\s*["']([^"']+)["']/g)) found.push({ spec: m[1]!, dynamic: false });
  for (const m of text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g)) found.push({ spec: m[1]!, dynamic: true });
  for (const m of text.matchAll(/\brequire\s*\(\s*["']([^"']+)["']\s*\)/g)) found.push({ spec: m[1]!, dynamic: false });
  return found;
}

const isThree = (spec: string) => spec === "three" || spec.startsWith("three/") || spec.startsWith("@react-three/");

describe("three.js stays in the house scene", () => {
  it("scans real source", () => {
    expect(sources.length).toBeGreaterThan(50);
    expect(sources.some((s) => s.file === "components/palaces/house/scene.tsx")).toBe(true);
    // The scanner itself sees the scene's imports.
    const scene = sources.find((s) => s.file === "components/palaces/house/scene.tsx")!;
    expect(specifiers(scene.text).some((s) => isThree(s.spec))).toBe(true);
  });

  it("no file outside components/palaces/house/ imports three or @react-three/*", () => {
    const offenders = sources
      .filter((s) => !s.file.startsWith(HOUSE_DIR))
      .filter((s) => specifiers(s.text).some((x) => isThree(x.spec)))
      .map((s) => s.file);
    expect(offenders).toEqual([]);
  });

  it("the scene is reached only through a dynamic import, from house-view.tsx", () => {
    const reachers = sources
      .filter((s) => !s.file.startsWith(HOUSE_DIR))
      .flatMap((s) => specifiers(s.text).filter((x) => /(^|\/)house\/scene$/.test(x.spec)).map((x) => ({ file: s.file, dynamic: x.dynamic })));
    expect(reachers).toEqual([{ file: "components/palaces/house-view.tsx", dynamic: true }]);
    const view = sources.find((s) => s.file === "components/palaces/house-view.tsx")!;
    expect(view.text).toMatch(/from\s+["']next\/dynamic["']/);
  });
});
