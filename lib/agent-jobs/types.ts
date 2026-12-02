import type { AgentJobKind } from "./kinds";

/** Client-safe shapes for the agent-job UI. */
export type AgentJobState = "waiting" | "working" | "failed";

export interface AgentJobView {
  id: string;
  kind: AgentJobKind;
  state: AgentJobState;
  createdAt: string;
  error: string | null;
}
