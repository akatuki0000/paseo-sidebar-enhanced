import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";
export const childCreated = defineSubscription({
  name: "children.created",
  input: z.object({}),
  event: z.object({
    host: z.string(),
    id: z.string(),
    workspace: z.string(),
    parent: z.string(),
  }),
});
