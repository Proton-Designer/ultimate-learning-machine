// Stand-in for the web's lib/self-mastery/ingestion/agent-stage (shared/rules.js): server work. The web's types name it in passing
// (a book's AI progress), which would drag the AI and file-reading packages into the phone's type check.
export const AGENT_MODEL_STAGES = ["extracting_lessons", "verifying_grounding", "generating_cards"] as const;
export const BOOK_STAGE_JOB_KIND = "self_mastery.book_stage";
