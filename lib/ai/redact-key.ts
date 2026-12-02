/**
 * A provider's error text can echo part of the key it was given ("Incorrect API key provided: sk-abc…xyz"). A message
 * shown to the person, or logged, must never carry the key: this removes the exact key, and anything that still looks
 * like a key of any provider this app supports.
 */
const KEY_SHAPES = /\b(?:sk|xai|AIza|gsk|pk|rk)[-_]?[A-Za-z0-9_\-*.…]{6,}/g;

export function redactKey(message: string, key: string): string {
  let out = message;
  const trimmed = key.trim();
  if (trimmed.length >= 4) out = out.split(trimmed).join("[key]");
  return out.replace(KEY_SHAPES, "[key]");
}
