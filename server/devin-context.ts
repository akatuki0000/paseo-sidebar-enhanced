import type { DevinLog } from "./devin-shells.ts";
import { plainAddress } from "../shared/redact.ts";

// What a Devin session works with: the rules and skills Devin finds for its folder, the configured
// MCP servers, and how each server's connection went in the running session. Read from Devin's own
// `list` commands and log; nothing is changed. Commands, addresses and environments of MCP servers
// can hold secrets, so only their names leave this file, and for a database server its address
// without login, options and web path.
export type Rule = { name: string; source: string; when: string; path: string };
export type Skill = { name: string; sources: string[]; description: string };
export type McpState =
  | "connected"
  | "connecting"
  | "failed"
  | "disabled"
  // Configured, but the running session has not tried to connect to it.
  | "unused"
  // The session is not open, so only the setting is known.
  | "configured";
export type Mcp = { name: string; state: McpState };
const plain = (text: string) =>
  text.replace(/\x1b\[[0-9;]*m/g, "").replace(/\r/g, "");
// "  name   second column   the rest"
const columns = (text: string) =>
  plain(text)
    .split("\n")
    .flatMap((line) => {
      const m = /^ {2}(\S.*?) {2,}(\S.*?)(?: {2,}(.*))?$/.exec(line);
      return m ? [[m[1], m[2], (m[3] ?? "").trim()]] : [];
    });
export function parseRules(text: string): Rule[] {
  return columns(text).map(([name, source, rest]) => {
    const at = rest.lastIndexOf(" · ");
    return {
      name,
      source,
      when: at < 0 ? "" : rest.slice(0, at),
      path: at < 0 ? rest : rest.slice(at + 3),
    };
  });
}
// The same skill is often installed for several tools: one row, with where it was found.
export function parseSkills(text: string): Skill[] {
  const found = new Map<string, Skill>();
  for (const [raw, , description] of columns(text)) {
    const full = raw.replace(/^\//, "");
    const at = full.lastIndexOf(":");
    const name = full.slice(at + 1);
    const source = at < 0 ? "" : full.slice(0, at);
    const old = found.get(name);
    if (!old)
      found.set(name, { name, sources: source ? [source] : [], description });
    else if (source && !old.sources.includes(source)) old.sources.push(source);
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export function parseMcpList(text: string) {
  return plain(text)
    .split("\n")
    .flatMap((line) => {
      const m = /^ {2}[^\sA-Za-z0-9] (\S.*?)(\s+\(disabled\))?\s*$/.exec(line);
      return m ? [{ name: m[1], disabled: !!m[2] }] : [];
    });
}
// Servers for a database, told by their name or command, with the address they are set to use.
const DB =
  /postgres|mysql|maria-?db|sqlite|mongo|redis|mssql|sql-?server|oracle|supabase|duckdb|snowflake|bigquery|clickhouse|neo4j|dbhub|database/i;
export function parseDatabases(text: string) {
  const out: { name: string; address: string }[] = [];
  let entry: { name: string; url: string; command: string } | null = null;
  const done = () => {
    if (!entry || !DB.test(entry.name + " " + entry.url + " " + entry.command)) return;
    // Of a command only a connection address is used, never its other arguments.
    const found =
      entry.url ||
      (/[a-z][a-z0-9+.-]*:\/\/[^\s"']+/gi.exec(entry.command)?.[0] ?? "");
    out.push({
      name: entry.name,
      address: plainAddress(found).replace(/^(https?:\/\/[^/]+).*$/i, "$1"),
    });
  };
  for (const line of plain(text).split("\n")) {
    const head = /^ {2}[^\sA-Za-z0-9] (\S.*?)(\s+\(disabled\))?\s*$/.exec(line);
    if (head) {
      done();
      entry = { name: head[1], url: "", command: "" };
      continue;
    }
    const field = /^\s+(URL|Command):\s*(.*)$/.exec(line);
    if (entry && field) entry[field[1] === "URL" ? "url" : "command"] = field[2].trim();
  }
  done();
  return out;
}
// The last thing the log says about each server's connection.
export function parseMcpLog(text: string) {
  const states = new Map<string, McpState>();
  for (const line of plain(text).split("\n")) {
    const m =
      /^\S+Z\s+[A-Z]+ toolbox::tools::mcp: .*?(Connecting to )?MCP server '([^']+)'( connected successfully| connection failed)?/.exec(
        line,
      );
    if (!m) continue;
    if (m[3]) states.set(m[2], m[3] === " connection failed" ? "failed" : "connected");
    else if (m[1]) states.set(m[2], "connecting");
  }
  return states;
}
export function mergeMcp(
  configured: { name: string; disabled: boolean }[],
  log: Map<string, McpState> | null,
): Mcp[] {
  const out: Mcp[] = configured.map(({ name, disabled }) => ({
    name,
    // A server disabled later stays connected in a session that is already open.
    state: log?.get(name) ?? (disabled ? "disabled" : log ? "unused" : "configured"),
  }));
  // Servers given to this session only, such as Paseo's own.
  for (const [name, state] of log ?? [])
    if (!configured.some((s) => s.name === name)) out.push({ name, state });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

type Deps = {
  run(command: string[], args: string[], cwd: string): Promise<string>;
  // The log of the session's running Devin; null when it is not open.
  log(session: string): Promise<DevinLog | null>;
  text(log: DevinLog): Promise<string>;
  now(): number;
};
const KEEP = 30000;
export function createContextReader(deps: Deps) {
  // The lists depend on the folder and the CLI only: such sessions share them.
  const lists = new Map<string, { at: number; value: Promise<string[]> }>();
  const list = (command: string[], cwd: string) => {
    const key = JSON.stringify([command, cwd]);
    const old = lists.get(key);
    if (old && deps.now() - old.at < KEEP) return old.value;
    const value = Promise.all(
      ["rules", "skills", "mcp"].map((what) => deps.run(command, [what, "list"], cwd)),
    );
    lists.set(key, { at: deps.now(), value });
    // A failure is not kept.
    value.catch(() => {
      if (lists.get(key)?.value === value) lists.delete(key);
    });
    if (lists.size > 30) lists.delete(lists.keys().next().value!);
    return value;
  };
  return async (session: string, cwd: string, command: string[]) => {
    const [[rules, skills, mcp], states] = await Promise.all([
      list(command, cwd),
      deps
        .log(session)
        .then(async (log) => (log ? parseMcpLog(await deps.text(log)) : null))
        .catch(() => undefined),
    ]);
    const servers = mergeMcp(parseMcpList(mcp), states ?? null);
    return {
      rules: parseRules(rules),
      skills: parseSkills(skills),
      mcp: servers,
      databases: parseDatabases(mcp).map((d) => ({
        ...d,
        state: servers.find((s) => s.name === d.name)?.state ?? ("configured" as const),
      })),
      // Null: it could not be found out.
      open: states === undefined ? null : states !== null,
    };
  };
}
