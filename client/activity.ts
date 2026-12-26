import { hideSecrets } from "../shared/redact.ts";
import { FILE_CHECK_LIMIT } from "../shared/files.ts";
import type { getPaseoClient } from "@getpaseo/plugin/client";
import {
  countDiff,
  countUnified,
  fileChanges,
  lineCount,
  type FileCall,
} from "./activity-changes.ts";

type PaseoApi = ReturnType<typeof getPaseoClient>;
// What counts as an output follows Claude's desktop app: a file the session created (not one it
// only edited) or pointed to in its answer, documents only, newest first, one row per file.
export type OutputFile = { path: string; seq: number };
export type RunningSubagent = { id: string; name: string };
// A tool call that has not finished. Shells and sub-agents have rows of their own.
export type RunningCall = {
  kind: "shell" | "read" | "edit" | "search" | "fetch" | "mcp" | "other";
  label: string;
  path?: string;
};
export type Activity = {
  epoch: string;
  lastSeq: number;
  outputs: OutputFile[];
  // Sub-agent calls by call id. A finished call keeps an entry with no name.
  subagents: Record<string, string | null>;
  // File writes and edits, and uses of skills and MCP servers, by call id: a call that is read
  // twice counts once.
  files: Record<string, FileCall>;
  used: Record<string, { kind: "skill" | "mcp"; name: string }>;
  // Unfinished calls by call id. A finished call keeps an entry with null.
  calls: Record<string, RunningCall | null>;
  // Older history exists that was not read.
  truncated: boolean;
};
export const OUTPUT_LIMIT = 50;
const PAGE = 100,
  MAX_PAGES = 8,
  MAX_TEXT = 50000;
const VIEWABLE = new Set(
  (
    "md markdown mdx txt rst rtf html htm pdf doc docx odt xls xlsx xlsm ods csv tsv ppt pptx " +
    "png jpg jpeg gif webp svg bmp mp4 webm mov mp3 wav zip puml drawio"
  ).split(" "),
);
const slashes = (p: string) => p.replace(/\\/g, "/");
export const fileName = (p: string) => slashes(p).split("/").pop() ?? p;
// Windows paths compare without case; drive letters differ between providers.
const identity = (p: string) =>
  /^[a-z]:/i.test(p) ? slashes(p).toLowerCase() : slashes(p);
function resolvePath(raw: string, cwd: string) {
  const path = slashes(raw);
  const absolute = /^([a-z]:)?\//i.test(path) ? path : slashes(cwd).replace(/\/+$/, "") + "/" + path;
  const parts: string[] = [];
  for (const [i, part] of absolute.split("/").entries()) {
    if (part === "." || (part === "" && i > 0)) continue;
    if (part === ".." && parts.length > 1) parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}
export function isOutputPath(path: string) {
  const name = fileName(path).toLowerCase();
  const dot = name.lastIndexOf(".");
  if (dot < 1 || !VIEWABLE.has(name.slice(dot + 1)) || path.length > 4096)
    return false;
  if (name === "memory.md" || name === "claude.md") return false;
  // Internal files: dependencies, Git, the agents' own state, temporary folders.
  return !/\/(node_modules|\.git|\.claude|\.codeium|\.paseo|appdata\/local\/temp)\/|^\/tmp\//i.test(
    slashes(path),
  );
}
// Files an answer points to: Markdown links to local files, and `folder/name.ext` in code marks.
// A bare file name is prose more often than a pointer, so it is left out.
export function mentionedPaths(text: string) {
  if (text.length > MAX_TEXT) return [];
  const prose = text.replace(/^ {0,3}(```|~~~)[\s\S]*?(^ {0,3}\1|$(?![\s\S]))/gm, "");
  const found: string[] = [];
  const pattern =
    /\]\(\s*(?:<([^>\n]+)>|([^()\s]+(?:\([^()\s]*\)[^()\s]*)*))[^)\n]*\)|`([^`\n]+)`/g;
  for (const m of prose.matchAll(pattern)) {
    let path = m[1] ?? m[2] ?? m[3];
    if (m[3] !== undefined) {
      if (!/[\\/]/.test(path) || /[*?"<>|{}$]/.test(path)) continue;
      // A command or a sentence, not a path.
      if (/\s/.test(path) && !/^([a-z]:)?[\\/]/i.test(path)) continue;
    } else {
      path = path.replace(/^file:\/\/(?:localhost)?/i, "").replace(/^\/(?=[a-z]:)/i, "");
      try {
        path = decodeURIComponent(path);
      } catch {
        // Not an encoded link; use it as written.
      }
    }
    if (/^[a-z][a-z0-9+.-]+:/i.test(path)) continue;
    found.push(path.replace(/#[^/\\]*$/, "").replace(/:\d+(?:[-:]\d+)?$/, ""));
  }
  return found;
}
type TimelineItem = Awaited<
  ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["timeline"]["refetch"]>
>["entries"][number]["item"];
// The path of a file this call created. Devin reports a new file as an edit without old text.
export function createdPath(item: TimelineItem) {
  if (item.type !== "tool_call" || item.status !== "completed") return null;
  const d = item.detail;
  if (d.type === "write") return d.filePath;
  if (d.type === "edit" && !d.oldString && !d.unifiedDiff && d.newString)
    return d.filePath;
  return null;
}
// What a finished call wrote or edited. Dependencies, Git's files and temporary files are left out.
export function fileCall(item: TimelineItem, seq: number, cwd: string): FileCall | null {
  if (item.type !== "tool_call" || item.status !== "completed") return null;
  const d = item.detail;
  if (d.type !== "write" && d.type !== "edit") return null;
  const path = resolvePath(d.filePath, cwd);
  if (/\/(node_modules|\.git|appdata\/local\/temp)\/|^\/tmp\//i.test(path)) return null;
  const whole = createdPath(item) !== null;
  const text = d.type === "write" ? d.content : d.newString;
  const lines = whole
    ? text === undefined
      ? null
      : { added: lineCount(text), removed: 0 }
    : d.type === "edit" && d.unifiedDiff
      ? countUnified(d.unifiedDiff)
      : d.type === "edit" && d.oldString !== undefined && d.newString !== undefined
        ? countDiff(d.oldString, d.newString)
        : null;
  return { seq, path, whole, lines };
}
// The skill or MCP server a call used, from the names Devin gives its calls.
export function usedBy(item: TimelineItem) {
  if (item.type !== "tool_call") return null;
  const skill = /^Invoked skill (\S+)$/.exec(item.name);
  if (skill) return { kind: "skill" as const, name: skill[1].replace(/^.*:/, "") };
  const mcp = /^Called \S+ from (\S.*)$/.exec(item.name);
  return mcp ? { kind: "mcp" as const, name: mcp[1] } : null;
}
export function runningCall(item: TimelineItem): RunningCall | null {
  if (item.type !== "tool_call" || item.status !== "running") return null;
  const d = item.detail;
  const text = (v: string | undefined) =>
    (v ?? "").replace(/\s+/g, " ").trim().slice(0, 1000) || item.name;
  const mcp = /^Call(?:ed|ing) (\S+) from (\S.*)$/.exec(item.name);
  if (mcp) return { kind: "mcp", label: mcp[2] + " · " + mcp[1] };
  switch (d.type) {
    case "sub_agent":
      return null;
    case "shell":
      return { kind: "shell", label: hideSecrets(text(d.command)) };
    case "read":
      return { kind: "read", label: fileName(d.filePath), path: d.filePath };
    case "edit":
    case "write":
      return { kind: "edit", label: fileName(d.filePath), path: d.filePath };
    case "search":
      return { kind: "search", label: text(d.query) };
    case "fetch":
      // Without login and query, which can hold keys.
      return {
        kind: "fetch",
        label: text(d.url.replace(/:\/\/[^/?#]*@/, "://").replace(/[?#].*$/, "")),
      };
    default:
      return { kind: "other", label: item.name };
  }
}
/**
 * The unfinished calls to list. A command is left out only while the host lists a shell, which is
 * then its row: when no shell is found, for whatever reason, the command itself stays visible. It
 * leaves the list when the call ends.
 */
export const activeCalls = (
  calls: Record<string, RunningCall | null>,
  shellListed: boolean,
) =>
  Object.entries(calls).flatMap(([callId, call]) =>
    call && !(call.kind === "shell" && shellListed) ? [{ callId, ...call }] : [],
  );
export const changesOf = (a: Activity | undefined) =>
  fileChanges(Object.values(a?.files ?? {}), identity);
// The history keeps naming files that were deleted, moved or never there: only `missing`, what the
// host does not have, tells. More are kept than shown, so existing files take the freed rows.
export const presentOutputs = (
  outputs: readonly OutputFile[],
  missing: ReadonlySet<string>,
) => outputs.filter((o) => !missing.has(o.path)).slice(0, OUTPUT_LIMIT);
export function usesOf(a: Activity | undefined, kind: "skill" | "mcp") {
  const counts = new Map<string, number>();
  for (const u of Object.values(a?.used ?? {}))
    if (u.kind === kind) counts.set(u.name, (counts.get(u.name) ?? 0) + 1);
  return counts;
}
type Collected = Pick<Activity, "outputs" | "subagents" | "files" | "used" | "calls">;
export function collect(
  entries: readonly { item: TimelineItem; seq: number }[],
  cwd: string,
  previous?: Collected,
): Collected {
  const files = new Map(
    (previous?.outputs ?? []).map((o) => [identity(o.path), o]),
  );
  const subagents = { ...previous?.subagents };
  const calls = { ...previous?.files };
  const unfinished = { ...previous?.calls };
  const used = { ...previous?.used };
  for (const { item, seq } of [...entries].sort((a, b) => a.seq - b.seq)) {
    if (item.type === "tool_call") {
      unfinished[item.callId] = runningCall(item);
      const call = fileCall(item, seq, cwd);
      if (call) calls[item.callId] = call;
      const use = usedBy(item);
      if (use) used[item.callId] = use;
    }
    const created = createdPath(item);
    const paths =
      created !== null
        ? [created]
        : item.type === "assistant_message"
          ? mentionedPaths(item.text)
          : [];
    for (const raw of paths) {
      const path = resolvePath(raw, cwd);
      if (!isOutputPath(path)) continue;
      const id = identity(path);
      const old = files.get(id);
      if (!old || old.seq < seq) files.set(id, { path: old?.path ?? path, seq });
    }
    if (item.type === "tool_call" && item.detail.type === "sub_agent")
      subagents[item.callId] =
        item.status === "running"
          ? item.detail.description || item.detail.subAgentType || item.name
          : null;
  }
  return {
    outputs: [...files.values()]
      .sort((a, b) => b.seq - a.seq)
      .slice(0, FILE_CHECK_LIMIT),
    subagents,
    files: calls,
    used,
    calls: unfinished,
  };
}
// Reads the newest history, back to what `previous` already covers.
export async function readActivity(
  api: PaseoApi,
  id: string,
  cwd: string,
  previous?: Activity,
): Promise<Activity> {
  const timeline = api.agents.ref(id).timeline;
  const entries: { item: TimelineItem; seq: number }[] = [];
  let cursor: { epoch: string; seq: number } | undefined;
  let epoch: string | undefined;
  let known = previous;
  let lastSeq = 0;
  let hasOlder = false;
  let reached = false;
  for (let n = 0; n < MAX_PAGES; n++) {
    const page = await timeline.refetch({
      direction: cursor ? "before" : "tail",
      cursor,
      limit: PAGE,
    });
    if (page.error) throw Error(page.error);
    if (page.staleCursor || (epoch !== undefined && epoch !== page.epoch))
      throw Error("履歴の取得中に変更がありました");
    epoch = page.epoch;
    if (known && known.epoch !== epoch) known = undefined;
    for (const e of page.entries) {
      entries.push({ item: e.item, seq: e.seqStart });
      lastSeq = Math.max(lastSeq, e.seqEnd);
    }
    hasOlder = page.hasOlder;
    const start = page.startCursor;
    // The last known row may have been read while it was still being written: read it again.
    reached = !!known && !!start && start.seq <= known.lastSeq;
    if (!hasOlder || reached || !start || start.seq === cursor?.seq) break;
    cursor = start;
  }
  return {
    epoch: epoch ?? "",
    lastSeq,
    ...collect(entries, cwd, known),
    truncated: reached ? known!.truncated : hasOlder || !!known?.truncated,
  };
}
export const runningSubagents = (a: Activity | undefined): RunningSubagent[] =>
  Object.entries(a?.subagents ?? {}).flatMap(([id, name]) =>
    name ? [{ id, name }] : [],
  );
