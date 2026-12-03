import "server-only";
import { z } from "zod";
import { listCapabilitiesTool, resolveListCapabilitiesOperation } from "@/lib/mcp/tools/list-capabilities";
import { readTool, resolveReadOperation, type ReadArgs } from "@/lib/mcp/tools/read";
import type { OperationSpec } from "./execute";
import type { AgentToolName } from "./tool-names";

/** The input of each tool, as one schema table typed against the tool names (a name added without a schema fails the type check). */
export const ReadInputSchema = z.object({
  domain: z.string().max(64),
  entity: z.string().max(64),
  id: z.string().max(64).optional(),
  filter: z
    .record(
      z.string().max(64),
      z.union([z.string().max(200), z.number(), z.boolean(), z.object({ gte: z.union([z.string().max(64), z.number()]).optional(), lte: z.union([z.string().max(64), z.number()]).optional() }).strict()]),
    )
    .optional(),
  detail: z.enum(["ids", "summary", "full"]).optional(),
  fields: z.array(z.string().max(64)).max(40).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

export const ListCapabilitiesInputSchema = z.object({
  domain: z.string().max(64).optional(),
});

export const TOOL_INPUT_SCHEMAS = {
  list_capabilities: ListCapabilitiesInputSchema,
  read: ReadInputSchema,
} as const satisfies Record<AgentToolName, z.ZodObject>;

export type ParsedToolArgs = { [K in AgentToolName]: z.infer<(typeof TOOL_INPUT_SCHEMAS)[K]> };

export type ToolArgsValidation<T extends AgentToolName> = { ok: true; args: ParsedToolArgs[T] } | { ok: false; message: string };

export function validateToolArgs<T extends AgentToolName>(tool: T, args: unknown): ToolArgsValidation<T> {
  const parsed = TOOL_INPUT_SCHEMAS[tool].safeParse(args);
  if (parsed.success) return { ok: true, args: parsed.data as ParsedToolArgs[T] };
  return { ok: false, message: `Invalid arguments for ${tool}: ${z.prettifyError(parsed.error).replace(/\n+/g, " ")}` };
}

/** Builds the operation (its audit name, the scope it needs and what it runs) from a tool name and its parsed arguments. */
export function buildOperationSpec<T extends AgentToolName>(tool: T, parsedArgs: ParsedToolArgs[T]): OperationSpec {
  switch (tool) {
    case "list_capabilities": {
      const { domain } = parsedArgs as ParsedToolArgs["list_capabilities"];
      return {
        toolName: "list_capabilities",
        operation: resolveListCapabilitiesOperation(domain),
        requiredScope: "read",
        args: { domain },
        run: (userClient, userId) => listCapabilitiesTool(domain, { userClient, userId, now: new Date() }),
      };
    }
    case "read": {
      const args = parsedArgs as ReadArgs;
      return { toolName: "read", operation: resolveReadOperation(args), requiredScope: "read", args, run: (userClient, userId) => readTool(userClient, userId, args) };
    }
    default: {
      const never: never = tool as never;
      throw new Error(`No operation for tool ${String(never)}`);
    }
  }
}
