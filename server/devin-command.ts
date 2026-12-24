import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { devinCliExe, selectedChannel, type DevinChannel } from "./devin-cli.ts";

const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string");
// Without "acp" and what follows it: the caller adds its own arguments.
const base = (command: string[]) => {
  const at = command.indexOf("acp", 1);
  return at < 0 ? command : command.slice(0, at);
};
async function json(...path: string[]): Promise<any> {
  try {
    return JSON.parse(await readFile(join(...path), "utf8"));
  } catch {
    return null;
  }
}
async function fromConfig(home: string | undefined) {
  const command =
    home &&
    (await json(home, "config.json"))?.agents?.providers?.["devin-acp"]?.command;
  return strings(command) ? base(command) : null;
}
// The provider command of the Devin ACP Bridge is a node proxy, which is not a Devin command; its
// own config names the real executable.
async function fromBridge(home: string | undefined, review: boolean) {
  const state =
    process.env.DAB_STATE_DIR ??
    join(process.env.USERPROFILE ?? home ?? ".", ".devin-acp-bridge");
  const agent = (await json(state, ...(review ? ["review"] : []), "dab.json"))?.agent;
  if (typeof agent?.exe !== "string" || !agent.exe.trim()) return null;
  return base([agent.exe, ...(strings(agent.args) ? agent.args : [])]);
}

/**
 * The `devin` command for a session: the CLI its own provider runs, so that the session is looked
 * up in the database it was saved in. `PASEO_SBE_DEVIN_CMD` replaces it in tests.
 */
export async function devinCommand(
  home: string | undefined,
  session: { provider?: string; channel?: DevinChannel | null } = {},
): Promise<string[]> {
  const override = process.env.PASEO_SBE_DEVIN_CMD;
  if (override) {
    const parsed = JSON.parse(override);
    if (strings(parsed)) return parsed;
    throw Error("PASEO_SBE_DEVIN_CMD が不正です");
  }
  const { provider } = session;
  if (!provider?.startsWith("devin-cli")) {
    const dab = provider?.startsWith("devin-dab");
    const found =
      (dab ? null : await fromConfig(home)) ??
      (await fromBridge(home, provider === "devin-dab-review"));
    if (found) return found;
  }
  const channel = session.channel ?? selectedChannel();
  const exe = devinCliExe(channel);
  if (exe) return [exe];
  throw Error(
    "Devin CLI（" +
      (channel === "next" ? "NEXT" : "無印") +
      "）がありません。設定 > プラグイン > Devin CLI から取得してください",
  );
}
