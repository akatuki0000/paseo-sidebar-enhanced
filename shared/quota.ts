import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
// What is left of the account's Devin quota, for the line at the top of the sidebar.
export const quota = z.object({
  // False: Devin Desktop's saved values, or none at all; `reason` says why.
  live: z.boolean(),
  reason: z.string().optional(),
  windows: z.array(z.object({ id: z.string(), remaining: z.number() })),
});
export type Quota = z.infer<typeof quota>;
/** The current value at once, then each new one. */
export const quotaChanged = defineSubscription({
  name: "devin.quota.changed",
  input: z.object({}),
  event: quota,
});
export const refreshQuota = defineRpc({
  name: "devin.quota.refresh",
  input: z.object({}),
  output: quota,
});

const NAMES: Record<string, string> = { daily: "日", weekly: "週" };
/** "日 88% · 週 94%"; empty when there is no value. */
export const quotaText = (q: Quota) =>
  q.windows
    .map((w) => (NAMES[w.id] ?? w.id) + " " + Math.round(w.remaining) + "%")
    .join(" · ");
