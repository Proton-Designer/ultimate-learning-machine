// @vitest-environment node
/**
 * The stylesheet as the app builds it (the same Tailwind plugin). A rule outside every cascade layer beats every Tailwind class, whatever its selector:
 * the default border colour once sat there, and no border colour class in the app did anything.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import tailwind from "@tailwindcss/postcss";
import postcss, { type AtRule, type Declaration, type Node, type Root, type Rule } from "postcss";
import { beforeAll, describe, expect, it } from "vitest";

const FILE = path.resolve(__dirname, "../app/globals.css");
let built: Root;

beforeAll(async () => {
  const result = await postcss([tailwind({ base: path.resolve(__dirname, "..") })]).process(readFileSync(FILE, "utf8"), { from: FILE });
  built = postcss.parse(result.css);
}, 60_000);

/** The cascade layer a node is in, or null when it is in none. */
function layerOf(node: Node): string | null {
  for (let at: Node["parent"] = node.parent; at && at.type !== "root"; at = (at as Node).parent) {
    if (at.type === "atrule" && (at as AtRule).name === "layer") return (at as AtRule).params.trim();
  }
  return null;
}
const BORDER_COLOUR = /^border(-[a-z]+)*-color$/;
const borderColours = () => {
  const found: { selector: string; value: string; layer: string | null }[] = [];
  built.walkDecls(BORDER_COLOUR, (d: Declaration) => {
    let rule: Node["parent"] = d.parent;
    while (rule && rule.type !== "rule") rule = (rule as Node).parent;
    found.push({ selector: (rule as Rule | undefined)?.selector ?? "", value: d.value, layer: layerOf(d) });
  });
  return found;
};

describe("the built stylesheet", () => {
  it("gives every element the app's border colour from the base layer", () => {
    expect(borderColours().filter((d) => d.selector === "*" && d.value === "var(--border)")).toEqual([{ selector: "*", value: "var(--border)", layer: "base" }]);
  });
  it("sets no border colour outside a layer, where it would beat every class", () => {
    expect(borderColours().filter((d) => d.layer === null)).toEqual([]);
  });
  it("has the border colour classes in the utilities layer, which comes after the base layer", () => {
    const classes = borderColours().filter((d) => d.selector === ".border-foreground" || d.selector === ".border-transparent");
    expect(classes.map((d) => d.layer)).toEqual(["utilities", "utilities"]);
    // the order in which layers are first named is their order of strength
    const order: string[] = [];
    built.walkAtRules("layer", (rule) => {
      for (const name of rule.params.split(",").map((n) => n.trim())) if (name && !order.includes(name)) order.push(name);
    });
    expect(order.indexOf("base")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("utilities")).toBeGreaterThan(order.indexOf("base"));
  });
});
