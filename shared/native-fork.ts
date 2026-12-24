import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
const source = z.object({
  host: z.string().min(1),
  parent: z.string().uuid(),
  workspace: z.string().min(1),
});
const nativeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/);
export const prepareNativeFork = defineRpc({
  name: "native-fork.prepare",
  input: source,
  output: z.object({
    parentNativeId: nativeId,
    // The Devin CLI that has the session, as typed into PowerShell.
    command: z.string(),
    cwd: z.string(),
    title: z.string(),
  }),
});
const target = source.extend({ forkId: nativeId, confirmed: z.literal(true) });
export const previewNativeFork = defineRpc({
  name: "native-fork.preview",
  input: target,
  output: z.object({
    token: z.string(),
    expires: z.number(),
    parentNativeId: nativeId,
    forkId: nativeId,
  }),
});
export const executeNativeFork = defineRpc({
  name: "native-fork.execute",
  input: target.extend({ token: z.string() }),
  output: z.object({
    agentId: z.string(),
    parentId: z.string(),
    workspace: z.string(),
    sharedContext: z.boolean(),
    sharedMessages: z.number().int().nonnegative(),
  }),
});
export type NativeForkSource = z.infer<typeof source>;
export type NativeForkTarget = z.infer<typeof target>;
