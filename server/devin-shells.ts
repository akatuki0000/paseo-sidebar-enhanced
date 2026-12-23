import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { hideSecrets } from "../shared/redact.ts";

// Commands a Devin session is running right now. Devin does not report them to Paseo, but:
// - each devin.exe writes its own log (name: start time and process id), which names its session
//   and has one line, with the time, for every shell it starts;
// - it starts one shell process per command, as its direct child, which ends with the command.
// So a shell is listed only while its process exists. Nothing is written, and nothing is guessed:
// if the log or the process cannot be read, no shell is listed.
export type Shell = { id: string; command: string; startedAt: string };
export type Child = {
  pid: number;
  parent: number;
  name: string;
  born: number;
  command: string;
};
export type Deps = {
  dirs: string[];
  alive(pid: number): boolean;
  // The process itself and its direct children.
  family(pid: number): Promise<Child[]>;
  now(): number;
};
const HEAD = 256 * 1024,
  // Shells older than this much log are only found if they were seen before.
  TAIL = 8 * 1024 * 1024,
  // A command gets this long to end by itself before the processes are queried for it.
  SETTLE = 2000,
  // A process id can be given to a new process: known shells are checked again this often.
  RECHECK = 30000;
const LOG = /^devin(?:-next)?_(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)_(\d+)\.log$/;
const START =
  /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\s.*tools::exec::session_manager:.*session_id=([0-9a-f]+) .*creating RawExec session/;
const SHELL = /^(bash|sh|zsh|pwsh|powershell|cmd)(\.exe)?$/i;
// What the shell was asked to run, from its command line.
export function commandOf(line: string) {
  const m = /\s(?:-[a-z]*c|-Command|\/c)\s+([\s\S]+)$/i.exec(line);
  let text = (m?.[1] ?? "").trim();
  if (/^"[\s\S]*"$/.test(text)) text = text.slice(1, -1).replace(/\\"/g, '"');
  return hideSecrets(text.replace(/\s+/g, " ").trim()).slice(0, 4000);
}
export function parseStarts(text: string) {
  const out: { id: string; at: number }[] = [];
  for (const line of text.replace(/\x1b\[[0-9;]*m/g, "").split("\n")) {
    const m = START.exec(line);
    if (m) out.push({ id: m[2], at: Date.parse(m[1]) });
  }
  return out;
}
async function read(file: string, from: number, max: number) {
  const f = await open(file, "r");
  try {
    const { size } = await f.stat();
    const length = Math.min(max, Math.max(0, size - from));
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await f.read(buffer, 0, length, from);
    return { data: buffer.subarray(0, bytesRead), size };
  } finally {
    await f.close();
  }
}
export type DevinLog = { file: string; pid: number; began: number };
type State = {
  log: DevinLog;
  // When the log was last looked up.
  found: number;
  offset: number;
  waiting: Map<string, number>;
  running: Map<string, Shell & { pid: number; born: number }>;
  checked: number;
};
// The log of the running Devin that has this session open.
export async function findLog(
  deps: Pick<Deps, "dirs" | "alive">,
  session: string,
): Promise<DevinLog | null> {
  const logs: DevinLog[] = [];
  for (const dir of deps.dirs)
    for (const name of await readdir(dir).catch(() => [] as string[])) {
      const m = LOG.exec(name);
      if (!m || !deps.alive(+m[7])) continue;
      logs.push({
        file: join(dir, name),
        pid: +m[7],
        // Local time.
        began: new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(),
      });
    }
  logs.sort((a, b) => b.began - a.began);
  const own = new RegExp("for session " + session + "(?![\\w-])");
  for (const log of logs) {
    const { data } = await read(log.file, 0, HEAD).catch(() => ({
      data: Buffer.alloc(0),
    }));
    if (own.test(data.toString("utf8"))) return log;
  }
  return null;
}
// False when the id now belongs to another program, or to a later Devin.
export const isLogOwner = (log: DevinLog, family: Child[]) => {
  const devin = family.find((p) => p.pid === log.pid);
  return (
    !!devin &&
    /^devin/i.test(devin.name) &&
    Math.abs(devin.born - log.began) <= 120000
  );
};
// The log's text; the middle of a very long one is left out.
export async function readLog(log: DevinLog) {
  const { data, size } = await read(log.file, 0, TAIL);
  const rest =
    size > TAIL
      ? (await read(log.file, Math.max(TAIL, size - TAIL), TAIL)).data
      : Buffer.alloc(0);
  return data.toString("utf8") + "\n" + rest.toString("utf8");
}
export function createShellReader(deps: Deps) {
  const states = new Map<string, State>();
  const jobs = new Map<string, Promise<Shell[]>>();
  async function list(session: string): Promise<Shell[]> {
    let state = states.get(session);
    if (state && !deps.alive(state.log.pid)) {
      states.delete(session);
      state = undefined;
    }
    // The session may have been opened again by a new Devin while another program got the old
    // one's process id: look for a newer log from time to time.
    if (state && deps.now() - state.found >= RECHECK) {
      const log = await findLog(deps, session);
      if (log?.file === state.log.file) state.found = deps.now();
      else {
        states.delete(session);
        state = undefined;
      }
    }
    if (!state) {
      const log = await findLog(deps, session);
      // No open Devin process has this session, so it runs nothing.
      if (!log) return [];
      const { size } = await read(log.file, 0, 0);
      state = {
        log,
        found: deps.now(),
        offset: Math.max(0, size - TAIL),
        waiting: new Map(),
        running: new Map(),
        checked: 0,
      };
      states.set(session, state);
      if (states.size > 50) states.delete(states.keys().next().value!);
    }
    const { waiting, running, log } = state;
    const { data } = await read(log.file, state.offset, TAIL);
    // Only whole lines; the rest is read next time.
    const end = data.lastIndexOf(10) + 1;
    state.offset += end;
    for (const s of parseStarts(data.toString("utf8", 0, end)))
      waiting.set(s.id, s.at);
    for (const [id, s] of running) if (!deps.alive(s.pid)) running.delete(id);
    const now = deps.now();
    const due = [...waiting].filter(([, at]) => now - at >= SETTLE);
    if (due.length || (running.size && now - state.checked >= RECHECK)) {
      const family = await deps.family(log.pid);
      if (!isLogOwner(log, family)) {
        states.delete(session);
        return [];
      }
      state.checked = now;
      const shells = family.filter(
        (p) => p.parent === log.pid && SHELL.test(p.name),
      );
      for (const [id, s] of running)
        if (!shells.some((p) => p.pid === s.pid && p.born === s.born))
          running.delete(id);
      const taken = new Set([...running.values()].map((s) => s.pid));
      for (const p of shells) {
        if (taken.has(p.pid)) continue;
        // The last start before the process appeared is its own; earlier ones have ended.
        const own = [...waiting]
          .filter(([, at]) => p.born >= at - 500 && p.born <= at + 3000)
          .sort((a, b) => b[1] - a[1])[0];
        if (!own) continue;
        waiting.delete(own[0]);
        running.set(own[0], {
          id: own[0],
          pid: p.pid,
          born: p.born,
          command: commandOf(p.command),
          startedAt: new Date(own[1]).toISOString(),
        });
      }
      for (const [id] of due) waiting.delete(id);
    }
    return [...running.values()].map(({ id, command, startedAt }) => ({
      id,
      command,
      startedAt,
    }));
  }
  // One read per session at a time: several open tabs share it.
  const shells = (session: string) => {
    let job = jobs.get(session);
    if (!job) {
      job = list(session).finally(() => jobs.delete(session));
      jobs.set(session, job);
    }
    return job;
  };
  return Object.assign(shells, {
    /** The process of a shell that was listed; null once it has ended. */
    process(session: string, shell: string) {
      const s = states.get(session)?.running.get(shell);
      return s && deps.alive(s.pid) ? { pid: s.pid, born: s.born } : null;
    },
  });
}
export const devinLogDirs = (env = process.env) =>
  env.APPDATA
    ? ["cli-next", "cli"].map((d) => join(env.APPDATA!, "devin", d, "logs"))
    : [];
export function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}
type Exec = (
  command: string,
  args: string[],
  options: { timeout: number },
) => Promise<{ stdout: string | Buffer }>;
export const windowsFamily =
  (exec: Exec) =>
  async (pid: number): Promise<Child[]> => {
    if (!Number.isSafeInteger(pid) || pid <= 0) throw Error("Invalid process id");
    const script =
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
      `@(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid} OR ParentProcessId=${pid}' ` +
      "-Property ProcessId,ParentProcessId,Name,CreationDate,CommandLine | ForEach-Object {" +
      "@{pid=$_.ProcessId;parent=$_.ParentProcessId;name=$_.Name;command=[string]$_.CommandLine;" +
      "born=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}}) | ConvertTo-Json -Compress";
    // A busy system sometimes answers with nothing for a process that is there. That is no answer,
    // not an ended process: ask once more, then fail.
    for (let tries = 0; tries < 2; tries++) {
      const { stdout } = await exec(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", script],
        { timeout: 15000 },
      );
      const text = String(stdout).trim();
      const parsed = text ? JSON.parse(text) : [];
      const rows: Child[] = Array.isArray(parsed) ? parsed : [parsed];
      if (rows.some((p) => p.pid === pid)) return rows;
    }
    throw Error("プロセスの情報を取得できません");
  };

export type Below = { pid: number; name: string; command: string; depth: number };
/** The programs below a process, parents first, from a list that may hold others. */
export function processTree(rows: Child[], root: { pid: number; born: number }): Below[] {
  const out: Below[] = [];
  const seen = new Set([root.pid]);
  const add = (parent: { pid: number; born: number }, depth: number) => {
    const own = rows
      // A process id is used again: a real child is not older than its parent.
      .filter((p) => p.parent === parent.pid && p.born >= parent.born && !seen.has(p.pid))
      .sort((a, b) => a.born - b.born);
    for (const p of own) {
      seen.add(p.pid);
      const hidden = /^conhost(\.exe)?$/i.test(p.name);
      if (!hidden)
        out.push({
          pid: p.pid,
          name: p.name.replace(/\.exe$/i, ""),
          command: hideSecrets(p.command.replace(/\s+/g, " ").trim()).slice(0, 1000),
          depth,
        });
      if (depth < 20) add(p, hidden ? depth : depth + 1);
    }
  };
  add(root, 0);
  return out.slice(0, 50);
}
export const windowsBelow =
  (exec: Exec) =>
  async (root: { pid: number; born: number }): Promise<Below[] | null> => {
    if (!Number.isSafeInteger(root.pid) || root.pid <= 0)
      throw Error("Invalid process id");
    const script =
      "[Console]::OutputEncoding=[Text.Encoding]::UTF8;" +
      "$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,Name,CreationDate,CommandLine;" +
      `$ids=@(${root.pid});$rows=@($all|Where-Object{$_.ProcessId -eq ${root.pid}});` +
      "while($ids.Count){$next=@($all|Where-Object{$ids -contains $_.ParentProcessId -and $rows.ProcessId -notcontains $_.ProcessId});" +
      "$rows+=$next;$ids=@($next|ForEach-Object{$_.ProcessId})};" +
      "@($rows|ForEach-Object{@{pid=$_.ProcessId;parent=$_.ParentProcessId;name=$_.Name;command=[string]$_.CommandLine;" +
      "born=([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds()}})|ConvertTo-Json -Compress";
    const { stdout } = await exec(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      { timeout: 15000 },
    );
    const text = String(stdout).trim();
    const parsed = text ? JSON.parse(text) : [];
    const rows: Child[] = Array.isArray(parsed) ? parsed : [parsed];
    // The shell itself must still be the one that was listed.
    return rows.some((p) => p.pid === root.pid && p.born === root.born)
      ? processTree(rows, root)
      : null;
  };
