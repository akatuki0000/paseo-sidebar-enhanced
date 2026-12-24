import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The Devin CLI in use. The "Devin CLI" plugin keeps the choice of channel (NEXT or stable) and the
// version in use in one file for all plugins; without that plugin, the newest version in the
// official install folder is used. The copy inside Devin Desktop is never looked for.
export type DevinChannel = "next" | "stable";
type Env = Record<string, string | undefined>;
export const CHANNEL_DIR = { next: "cli-next", stable: "cli" } as const;
export const isChannel = (v: unknown): v is DevinChannel =>
  v === "next" || v === "stable";

function shared(env: Env): any {
  try {
    const dir = env.PASEO_DEVIN_CLI_STATE_DIR || join(homedir(), ".paseo-devin-cli");
    return JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  } catch {
    return null;
  }
}
export function selectedChannel(env: Env = process.env): DevinChannel {
  const channel = shared(env)?.channel;
  return isChannel(channel) ? channel : "next";
}
const newer = (a: string, b: string) => {
  const x = a.split(".").map(Number),
    y = b.split(".").map(Number);
  for (let i = 0; i < 4; i++) {
    const d = (y[i] ?? 0) - (x[i] ?? 0);
    if (d) return d;
  }
  return 0;
};
/** The executable of a channel, or null when it is not installed. */
export function devinCliExe(
  channel: DevinChannel,
  env: Env = process.env,
): string | null {
  const exe = shared(env)?.channels?.[channel]?.exe;
  if (typeof exe === "string" && existsSync(exe)) return exe;
  const base = env.PASEO_DEVIN_CLI_BASE || env.LOCALAPPDATA;
  if (!base) return null;
  const versions = join(base, "devin", CHANNEL_DIR[channel], "_versions");
  try {
    return (
      readdirSync(versions)
        .filter((v) => /^\d+(\.\d+){1,3}$/.test(v))
        .sort(newer)
        .map((v) => join(versions, v, "bin", "devin.exe"))
        .find((p) => existsSync(p)) ?? null
    );
  } catch {
    return null;
  }
}
