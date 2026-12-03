import { createHash } from "node:crypto";
import type { Side } from "./rules";

/** The fingerprint of what was sent about one idea: a saved answer stands only while it is the same. */
export const printOf = (side: Side) => createHash("sha256").update(JSON.stringify([side.book, side.title, side.idea, side.why, side.quote])).digest("hex");
