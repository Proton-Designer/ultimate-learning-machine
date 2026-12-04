// Reading a model's reply as text. Pure: no imports, so anything may use it.

/**
 * Pulls the JSON out of a model reply. chat/completions has no hard "JSON only" guarantee, and the cheap models of the
 * different providers disagree about manners: some wrap the object in a fence, some add a sentence before it ("Here is the
 * JSON:"), some add a sign-off after the fence. This is cheap insurance before JSON.parse, not a substitute for the
 * retry-on-invalid-shape loop of the caller. Order: (1) a fenced block anywhere in the reply, with any language tag and either
 * line ending; (2) otherwise the span from the first `{` (or `[`) to the last matching closer; (3) otherwise the trimmed
 * text unchanged, which then fails JSON.parse exactly as before (a reply with no JSON at all stays "unparseable").
 */
export function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```[a-zA-Z]*\s*([\s\S]*?)\s*```/);
  const inner = (fenced ? fenced[1]! : trimmed).trim();
  if (inner.startsWith("{") || inner.startsWith("[")) return inner;
  const firstBrace = inner.search(/[{[]/);
  if (firstBrace === -1) return inner;
  const closer = inner[firstBrace] === "{" ? "}" : "]";
  const last = inner.lastIndexOf(closer);
  return last > firstBrace ? inner.slice(firstBrace, last + 1) : inner;
}

function parsed(text: string): { value: unknown } | null {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return null;
  }
}

/**
 * The text to hand to JSON.parse for a reply that should be ONE JSON object, from a model that may add words around it (some have no JSON mode): the person
 * has paid for the answer. It only finds the text; every check of what is in it stays with the caller. In order: the reply with a fence cut at its very ends
 * (so whatever read before reads the same); the fenced block or object that `stripJsonFence` finds; the span from the first `{` to the last `}`. The last
 * two count only when they are an object. Nothing found: the first text, which then fails to parse (two objects, or a brace in the words, stay unread).
 */
export function replyJson(content: string): string {
  const edges = content.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  if (parsed(edges)) return edges;
  const from = content.indexOf("{");
  const to = content.lastIndexOf("}");
  for (const text of [stripJsonFence(content), from >= 0 && to > from ? content.slice(from, to + 1) : ""]) {
    const found = parsed(text);
    if (found && typeof found.value === "object" && found.value !== null && !Array.isArray(found.value)) return text;
  }
  return edges;
}
