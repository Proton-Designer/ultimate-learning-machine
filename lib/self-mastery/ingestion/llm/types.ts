/**
 * All LLM-shaped work sits behind this interface.
 *
 * Providers that exist:
 *   - `GatewayLlmProvider` (gateway-provider.ts): the real one, routed through the AI gateway on the person's OWN key.
 *   - `OllamaProvider`     — local qwen2.5 (7B judgment / 3B mechanical), a research path.
 *   - `HeuristicProvider`  — deterministic, keyless, NOT a stub; it must produce a genuinely usable deck on its own.
 *   - `DevShimProvider`    — a dev-only provider behind a local shim (never selected in production).
 *
 * Nothing reads ANTHROPIC_API_KEY or any shared key: a provider against this interface is routed through the gateway with
 * the person's own key, which is real implementation work, not a config flip.
 */
import type { Database } from "@/lib/supabase/database.types";

// Derived from the generated schema, never hand-written — a hand-written
// union mirroring a CHECK/enum is exactly the drift class that let ULM's own
// EvidenceStrength read "strong_research_base" where the live DB enum said
// "strong_research" for a period, with every consuming call site carrying a
// manual remap to paper over it.
export type EvidenceStrength = Database["public"]["Enums"]["evidence_strength"];
export type PromptType = Database["public"]["Enums"]["prompt_type"];

export interface ChunkTriageInput {
  chunkText: string;
}

export interface ChunkTriageResult {
  hasExtractableLesson: boolean;
  confidence: number;
}

export interface ExtractLessonsInput {
  chunkText: string;
  pageStart: number;
  pageEnd: number;
  /**
   * Where the passage is, in words, for the prompt: 'section "Chapter 3"' for an EPUB / TXT / Markdown book (whose "pages"
   * are an internal coordinate nobody should see or be asked to cite). Absent for a PDF, where the prompt says "page N".
   */
  locationLabel?: string;
  /** The chunk's own DB id, already known to the caller at this point in the pipeline. */
  sourceChunkId: string;
}

export interface CandidateLesson {
  title: string;
  coreClaim: string;
  mechanism: string;
  actionTemplate: string;
  evidenceStrength: EvidenceStrength;
  /** Must verbatim-match a substring of the source chunk — enforced provider-independently. */
  provenanceQuote: string;
  pageRef: number;
  sourceChunkId: string;
}

export interface MergeLessonsInput {
  candidates: CandidateLesson[];
  targetCount: { min: number; max: number };
}

export interface GenerateCardsInput {
  lesson: CandidateLesson;
}

export interface GeneratedCard {
  promptType: PromptType;
  prompt: string;
  answer: string;
  /** The AI's short example of the idea, on one card of the lesson only; saved with the lesson, not the card. */
  ideaExample?: string;
}

export interface GradeAnswerInput {
  cardPrompt: string;
  cardAnswer: string;
  userAnswer: string;
}

export interface GradeAnswerResult {
  suggestedRating: 1 | 2 | 3 | 4;
  feedback: string;
}

export interface EntailmentCheckInput {
  claim: string;
  quote: string;
}

/**
 * Verbatim grounding + embedding-cosine relevance both pass a quote that
 * CONTRADICTS its claim (topically close, factually opposed — cosine cannot
 * see this, only meaning can). This is the final provenance check, run once
 * per surviving (post-merge) lesson, never per raw candidate.
 *
 * Stateless by design (confirmed with ow9rlnds, re: 109's new
 * `verifying_grounding` chunked stage): this function is a pure
 * (claim, quote) -> verdict leaf. Chunk position, retry count, and the
 * backfill-next-candidate loop on a non-SUPPORTS verdict are the future
 * worker's orchestration concern (apps/worker/src/pipeline.ts in ULM's
 * reference implementation) — not ported here, and this interface must not
 * grow awareness of them. If you're wiring this under the cursor model,
 * `verifying_grounding` (ingest_stage) is the stage name to cross-reference.
 */
export interface EntailmentCheckResult {
  verdict: "SUPPORTS" | "CONTRADICTS" | "UNRELATED";
  reason: string;
}

/**
 * "a summary of each section/chapter of the book/pdf... sent to the
 * AI through MCP connection, not the full/entire book itself." DeepSeek is
 * the batch-summarization ENGINE (by design: metered, high-volume,
 * not a chat-context call); this is the one method it implements for real.
 * `triageChunk`/`extractLessons`/etc. stay Ollama/Heuristic/DevShim's job —
 * GatewayLlmProvider throws "not implemented" for all of those, same
 * established pattern DevShimProvider already uses for methods genuinely
 * out of its own scope (mergeLessons/gradeAnswer).
 */
export interface SummarizeSectionInput {
  bookTitle: string;
  sectionTitle: string;
  /** Ordered by sort_order. Already trimmed to the caller's budget (lib/self-mastery/ingestion/summarize-sections.ts) -- this interface never re-derives what fits. */
  chunkTexts: string[];
}

export interface SummarizeSectionResult {
  summary: string;
}

/**
 * batch-mode ingestion's combined-call variants of `extractLessons`/
 * `generateCards` -- OPTIONAL on the interface, deliberately, because only a
 * provider with a real gateway-routed transport (`GatewayLlmProvider`) has
 * anything to gain from combining N passages/lessons into one call; the dev
 * shim and the heuristic path have no such benefit and are not required to
 * implement these. The result array is the SAME LENGTH AND ORDER as the
 * input array -- `null` at index i means the batched call did not return a
 * usable result for input i (a malformed shape, a missing entry, or the
 * whole call failing to parse), NOT "zero lessons found." Callers MUST
 * treat `null` as "fall back to the single-item call for this one input,"
 * never as "nothing to add" -- see worker-stages.ts's batch-mode stage
 * handlers, the only callers, for the fallback loop. An empty array (`[]`,
 * not `null`) at index i IS a legitimate "this passage/lesson genuinely
 * produced nothing," exactly like the single-item methods already return.
 */
export interface ExtractLessonsBatchResult {
  perChunk: (CandidateLesson[] | null)[];
}

export interface GenerateCardsBatchResult {
  perLesson: (GeneratedCard[] | null)[];
}

export interface LlmProvider {
  triageChunk(input: ChunkTriageInput): Promise<ChunkTriageResult>;
  extractLessons(input: ExtractLessonsInput): Promise<CandidateLesson[]>;
  mergeLessons(input: MergeLessonsInput): Promise<CandidateLesson[]>;
  generateCards(input: GenerateCardsInput): Promise<GeneratedCard[]>;
  gradeAnswer(input: GradeAnswerInput): Promise<GradeAnswerResult>;
  checkEntailment(input: EntailmentCheckInput): Promise<EntailmentCheckResult>;
  summarizeSection(input: SummarizeSectionInput): Promise<SummarizeSectionResult>;
  extractLessonsBatch?(inputs: ExtractLessonsInput[]): Promise<ExtractLessonsBatchResult>;
  generateCardsBatch?(inputs: GenerateCardsInput[]): Promise<GenerateCardsBatchResult>;
}
