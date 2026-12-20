import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
const request = z.object({
  host: z.string().min(1),
  id: z.string().uuid(),
  workspace: z.string().min(1),
  operation: z.enum(["archive", "delete"]),
  protected: z.boolean(),
  open: z.boolean(),
});
const plan = z.object({
  token: z.string(),
  title: z.string(),
  state: z.string(),
  archived: z.boolean(),
  notes: z.array(z.string()),
  expires: z.number(),
});
export const previewLifecycle = defineRpc({
  name: "lifecycle.preview",
  input: request,
  output: plan,
});
export const executeLifecycle = defineRpc({
  name: "lifecycle.execute",
  input: request.extend({ token: z.string() }),
  output: z.object({ done: z.literal(true) }),
});
export type LifecycleRequest = z.infer<typeof request>;
export type LifecyclePlan = z.infer<typeof plan>;

export const renameSession = defineRpc({
  name: "session.rename",
  input: z.object({
    host: z.string().min(1),
    id: z.string().uuid(),
    workspace: z.string().min(1),
    name: z.string().trim().min(1).refine((name) => !/[\r\n\0]/.test(name)),
  }),
  output: z.object({ title: z.string() }),
});
