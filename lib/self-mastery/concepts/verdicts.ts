/** One saved answer about a pair of lessons, and the key a pair is found by (the same whichever way round). */
export interface Verdict {
  same: boolean;
  by: "ai" | "person";
}
export type Verdicts = ReadonlyMap<string, Verdict>;

export const pairKey = (x: string, y: string) => (x < y ? `${x} ${y}` : `${y} ${x}`);
