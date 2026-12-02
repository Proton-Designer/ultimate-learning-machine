// The ingestion pipeline's pure logic. No I/O, no schema dependency
// beyond the two enum types pulled from the generated Database type
// (llm/types.ts) — nothing here touches Supabase, a filesystem, or a network
// call except the two LlmProvider implementations' own model calls.
//
// NOT in here, on purpose: the worker's process/transport layer (the resumable, cursor-shaped orchestration is this app's
// own design: see worker-stages.ts and app/api/self-mastery/ingestion/step/route.ts). This directory is the pipeline's pure
// logic, used chunk by chunk under that cursor model.
export * from "./types";
export * from "./sentences";
export * from "./text-repair";
export * from "./guards";
export * from "./structure";
export * from "./chunk";
export * from "./merge";
export * from "./cards";
export * from "./invariants";
export * from "./evidence-strength";
export * from "./promotion";
export * from "./pdf";
export * from "./telemetry";
export * from "./worker-stages";
export * from "./llm";
