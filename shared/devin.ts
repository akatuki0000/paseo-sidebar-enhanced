import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
// Devin Desktop keeps a per-session "annotation" (folder, parent, done, archived) in its own
// app state. This RPC reads it (read-only) so the sidebar can show the same folders and the
// same fork hierarchy, and says which Paseo session is which Devin session.
export const annotation = z.object({
  folder: z.string().nullable(),
  parent: z.string().nullable(),
  done: z.boolean(),
  archived: z.boolean(),
});
export type DevinAnnotation = z.infer<typeof annotation>;
export const devinAnnotations = defineRpc({
  name: "devin.annotations",
  input: z.object({ agents: z.array(z.string().uuid()).max(2000) }),
  output: z.object({
    available: z.boolean(),
    reason: z.string().optional(),
    // Devin session id → annotation.
    annotations: z.record(z.string(), annotation),
    // Paseo agent id → Devin session id.
    natives: z.record(z.string(), z.string()),
  }),
});

// Commands a Devin session is running now, measured from its processes on the host.
export const devinShells = defineRpc({
  name: "devin.shells",
  input: z.object({ agent: z.string().uuid() }),
  output: z.object({
    // False where the host cannot tell (not Windows, or not a Devin session).
    available: z.boolean(),
    shells: z.array(
      z.object({ id: z.string(), command: z.string(), startedAt: z.string() }),
    ),
  }),
});

const mcpState = z.enum([
  "connected",
  "connecting",
  "failed",
  "disabled",
  "unused",
  "configured",
]);
// Rules, skills and MCP servers of a Devin session. Read only.
export const devinContext = defineRpc({
  name: "devin.context",
  input: z.object({ agent: z.string().uuid() }),
  output: z.object({
    // The session's Devin is running, so MCP states are those of its connections. Null: unknown.
    open: z.boolean().nullable(),
    rules: z.array(
      z.object({
        name: z.string(),
        source: z.string(),
        when: z.string(),
        path: z.string(),
      }),
    ),
    skills: z.array(
      z.object({
        name: z.string(),
        sources: z.array(z.string()),
        description: z.string(),
      }),
    ),
    mcp: z.array(
      z.object({
        name: z.string(),
        state: mcpState,
      }),
    ),
    // Those of the servers that are for a database. The address is empty when none is set.
    databases: z.array(
      z.object({ name: z.string(), address: z.string(), state: mcpState }),
    ),
  }),
});

// "Devin child session": a new session that starts with a summary of its parent. Devin
// Desktop makes the summary with its own summary agent and attaches it as a hidden
// <parent_session_context> block. A plugin cannot call that agent, so the parent itself is
// asked for the summary (one extra turn in the parent; the user confirms first).
export const summarizeParent = defineRpc({
  name: "devin.summarize",
  input: z.object({ parent: z.string().uuid(), workspace: z.string() }),
  output: z.object({ summary: z.string() }),
});
// Providers that run Devin CLI over ACP: devin-acp, those of the "Devin CLI" plugin (devin-cli,
// devin-cli-swe-check, devin-cli-codemap) and the Devin ACP Bridge ones (devin-dab, devin-dab-review). They share the Devin session ids, so every Devin feature of the
// sidebar (folders, parents, resume, summaries, child sessions) treats them alike.
export const DEVIN_PROVIDER_IDS: readonly string[] = [
  "devin-acp",
  "devin-cli",
  "devin-cli-swe-check",
  "devin-cli-codemap",
  "devin-dab",
  "devin-dab-review",
];
export const isDevinProvider = (p: string | null | undefined): boolean =>
  typeof p === "string" && DEVIN_PROVIDER_IDS.includes(p);
// The Devin ACP Bridge providers only (not Paseo's built-in Devin ACP provider).
export const DAB_PROVIDER_IDS: readonly string[] = ["devin-dab", "devin-dab-review"];
export const isDabProvider = (p: string | null | undefined): boolean =>
  typeof p === "string" && DAB_PROVIDER_IDS.includes(p);

/**
 * The provider id to show an icon for. Paseo has Devin's icon under the id "devin" only: a
 * provider named "devin-acp" gets the generic robot unless a plugin brings an icon for it.
 */
export const iconProvider = (p: string): string => (isDevinProvider(p) ? "devin" : p);
