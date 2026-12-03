/**
 * A request the gateway never made, and not for want of a key or budget: the person's AI settings or their spend record couldn't be read, so the gateway
 * sends nothing (lib/ai/gateway.ts: `attempts` is absent when no call was attempted). Saying their provider didn't answer would be untrue there.
 */
export function notSent(reply: { ok: boolean; attempts?: number; noKey?: boolean; monthlyCapBlocked?: boolean }): boolean {
  return !reply.ok && reply.attempts === undefined && !reply.noKey && !reply.monthlyCapBlocked;
}

export const COULD_NOT_READ = "ULM couldn't read your AI settings or spending record just now";
/** For a press that makes one request. Where earlier requests of the same press did go out, say which one didn't instead. */
export const NOT_SENT = `${COULD_NOT_READ}, so nothing was sent to your AI.`;
