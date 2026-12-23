import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
// What a session's folder and host are connected to. Accounts and addresses only: no token,
// password or raw command output leaves the server.
export const sessionConnections = defineRpc({
  name: "session.connections",
  input: z.object({ agent: z.string().uuid() }),
  output: z.object({
    // "none": gh is there without a login. "unknown": no gh, or it gave no answer.
    github: z.object({
      state: z.enum(["ok", "none", "unknown"]),
      accounts: z.array(
        z.object({
          host: z.string(),
          name: z.string(),
          active: z.boolean(),
          valid: z.boolean(),
        }),
      ),
    }),
    // "none": the folder is not in a Git repository.
    git: z.object({
      state: z.enum(["ok", "none", "unknown"]),
      branch: z.string(),
      remotes: z.array(z.object({ name: z.string(), address: z.string() })),
    }),
  }),
});
export type Connections = z.infer<typeof sessionConnections.output>;
// The programs running below one of the shells `devinShells` lists.
export const shellProcesses = defineRpc({
  name: "devin.shell.processes",
  input: z.object({ agent: z.string().uuid(), shell: z.string().max(100) }),
  output: z.object({
    // False: the shell has ended, or the host cannot tell.
    available: z.boolean(),
    processes: z.array(
      z.object({
        pid: z.number(),
        name: z.string(),
        command: z.string(),
        depth: z.number(),
      }),
    ),
  }),
});
