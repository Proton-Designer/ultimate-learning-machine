/** The size of `lessons.embedding` (vector(384); a test holds it equal to the embeddings module's own number). */
export const IDEA_VECTOR_SIZE = 384;

/** The database text for a lesson's vector, or null for anything the column would refuse (wrong size, not numbers, too large for its 4-byte numbers). */
export function storableVector(vector: readonly number[] | null | undefined): string | null {
  return vector && vector.length === IDEA_VECTOR_SIZE && vector.every((n) => Number.isFinite(Math.fround(n))) ? `[${vector.join(",")}]` : null;
}
