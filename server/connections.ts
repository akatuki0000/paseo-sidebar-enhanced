import type { Connections } from "../shared/connections.ts";
import { plainAddress } from "../shared/redact.ts";

type Run = (
  command: string,
  args: string[],
  cwd: string,
) => Promise<{ stdout: string; stderr: string }>;
const output = (e: unknown) => {
  const x = e as { stdout?: unknown; stderr?: unknown; code?: unknown };
  return {
    text: String(x?.stdout ?? "") + "\n" + String(x?.stderr ?? ""),
    code: x?.code,
  };
};

type Github = Connections["github"];
export function parseGhJson(text: string): Github {
  const hosts = (JSON.parse(text) as { hosts?: Record<string, unknown> }).hosts;
  if (!hosts || typeof hosts !== "object") throw Error("Unexpected answer");
  const accounts = Object.entries(hosts).flatMap(([host, list]) =>
    (Array.isArray(list) ? list : []).flatMap((a) =>
      typeof a?.login === "string" && a.login
        ? [
            {
              host,
              name: a.login as string,
              active: a.active === true,
              valid: a.state === "success",
            },
          ]
        : [],
    ),
  );
  return { state: accounts.length ? "ok" : "none", accounts };
}
/** Versions of gh without `--json`. */
export function parseGhText(text: string): Github {
  const accounts: Github["accounts"] = [];
  for (const line of text.split("\n")) {
    const m =
      /(Logged in to|Failed to log in to) (\S+) (?:account|as) (\S+)/.exec(
        line,
      );
    if (m)
      accounts.push({
        host: m[2],
        name: m[3],
        active: true,
        valid: m[1] === "Logged in to",
      });
    else if (accounts.length && /Active account: false/.test(line))
      accounts[accounts.length - 1].active = false;
  }
  if (accounts.length) return { state: "ok", accounts };
  return {
    state: /not logged in/i.test(text) ? "none" : "unknown",
    accounts: [],
  };
}
export function parseRemotes(text: string) {
  const found = new Map<string, string>();
  for (const line of text.split("\n")) {
    const m = /^(\S+)\t(.+) \(fetch\)/.exec(line);
    if (m) found.set(m[1], plainAddress(m[2]));
  }
  return [...found].map(([name, address]) => ({ name, address }));
}

const GH_KEEP = 300000;
export function createConnectionReader(run: Run, now: () => number = Date.now) {
  // gh asks GitHub whether the login is valid, so its answer is kept for a while.
  let kept: { at: number; value: Promise<Github> } | null = null;
  async function readGh(cwd: string): Promise<Github> {
    try {
      const r = await run(
        "gh",
        ["auth", "status", "--json", "hosts", "--no-refresh"],
        cwd,
      );
      return parseGhJson(r.stdout);
    } catch (e) {
      if (output(e).code === "ENOENT")
        return { state: "unknown", accounts: [] };
    }
    try {
      const r = await run("gh", ["auth", "status"], cwd);
      return parseGhText(r.stdout + "\n" + r.stderr);
    } catch (e) {
      return parseGhText(output(e).text);
    }
  }
  function github(cwd: string) {
    if (!kept || now() - kept.at >= GH_KEEP) {
      const entry = { at: now(), value: readGh(cwd) };
      kept = entry;
      void entry.value.then((v) => {
        if (v.state === "unknown" && kept === entry) kept = null;
      });
    }
    return kept.value;
  }
  async function git(cwd: string): Promise<Connections["git"]> {
    try {
      const [branch, remotes] = await Promise.all([
        run("git", ["branch", "--show-current"], cwd),
        run("git", ["remote", "-v"], cwd),
      ]);
      return {
        state: "ok",
        branch: branch.stdout.trim(),
        remotes: parseRemotes(remotes.stdout),
      };
    } catch (e) {
      return {
        state: /not a git repository/i.test(output(e).text)
          ? "none"
          : "unknown",
        branch: "",
        remotes: [],
      };
    }
  }
  return async (cwd: string): Promise<Connections> => {
    const [a, b] = await Promise.all([github(cwd), git(cwd)]);
    return { github: a, git: b };
  };
}
