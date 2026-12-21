import { readFile } from "node:fs/promises";
import { join } from "node:path";

/** The `devin` command: the Paseo provider's own command, an override for tests, or the default install. */
export async function devinCommand(
  home: string | undefined,
): Promise<string[]> {
  const override = process.env.PASEO_SBE_DEVIN_CMD;
  if (override) {
    const parsed = JSON.parse(override);
    if (
      Array.isArray(parsed) &&
      parsed.every((x) => typeof x === "string") &&
      parsed.length
    )
      return parsed;
    throw Error("PASEO_SBE_DEVIN_CMD が不正です");
  }
  try {
    if (home) {
      const config = JSON.parse(
        await readFile(join(home, "config.json"), "utf8"),
      );
      const command = config?.agents?.providers?.["devin-acp"]?.command;
      if (
        Array.isArray(command) &&
        command.length &&
        command.every((x: unknown) => typeof x === "string")
      )
        // Without the trailing "acp": the caller adds its own arguments.
        return command[command.length - 1] === "acp"
          ? command.slice(0, -1)
          : command;
    }
  } catch {
    // fall through to the default install
  }
  // Only Devin ACP Bridge installed: its own config names the real devin executable (the
  // provider command of the bridge is a node proxy, which is not a Devin command).
  try {
    const dab = JSON.parse(
      await readFile(
        join(
          process.env.DAB_STATE_DIR ??
            join(process.env.USERPROFILE ?? home ?? ".", ".devin-acp-bridge"),
          "dab.json",
        ),
        "utf8",
      ),
    );
    const exe = dab?.agent?.exe;
    if (typeof exe === "string" && exe.trim()) {
      const args: unknown = dab.agent.args;
      const rest = Array.isArray(args)
        ? args.filter((x): x is string => typeof x === "string")
        : [];
      return [
        exe,
        ...(rest.length && rest[rest.length - 1] === "acp"
          ? rest.slice(0, -1)
          : rest),
      ];
    }
  } catch {
    // fall through to the default install
  }
  const local = process.env.LOCALAPPDATA;
  if (!local) throw Error("Devin の実行ファイルを特定できません");
  return [
    join(
      local,
      "Programs",
      "Devin Next",
      "resources",
      "app",
      "extensions",
      "windsurf",
      "devin",
      "bin",
      "devin.exe",
    ),
  ];
}
