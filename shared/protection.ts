import { defineSettings, defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
export const protection = defineSettings({
  id: "shared-protection",
  scope: "host",
  version: 1,
  schema: z.object({ ids: z.array(z.string()).default([]) }),
});

export const protectionHost = defineRpc({
  name: "protection.host",
  input: z.object({}),
  output: z.object({ host: z.string() }),
});
