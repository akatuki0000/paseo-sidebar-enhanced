import type {
  PluginAgentSnapshot as Agent,
  PluginWorkspaceSnapshot as Workspace,
} from "@getpaseo/plugin";
import { key, type Item } from "./tree.ts";
export function status(
  a: Pick<
    Agent,
    "status" | "attentionReason" | "requiresAttention" | "backgroundWork"
  >,
  online: boolean,
) {
  if (!online) return "UNKNOWN";
  if (a.attentionReason === "permission") return "INPUT";
  // Same rule as Paseo's own sidebar: an error counts as failed only while it is
  // unread. The stored lifecycle stays "error" until the next turn, so treating
  // it as ERROR made every session that was never opened here look failed.
  if (a.requiresAttention && a.attentionReason === "error") return "ERROR";
  if (a.status === "running" || a.status === "initializing") return "RUN";
  if (a.backgroundWork.count > 0) return "BG";
  if (a.status === "closed" || a.status === "error") return "CLOSED";
  if (a.status !== "idle") return "UNKNOWN";
  if (a.attentionReason === "finished") return "TURN END";
  return a.requiresAttention ? "UNKNOWN" : "IDLE";
}
// Project only display fields into reactive group keys. No metadata. No labels or conversation.
export const agentGroup = (a: Agent) =>
  JSON.stringify({
    host: a.ref.hostId,
    id: a.ref.id,
    workspace: a.workspace.id,
    parent: a.parentAgent?.hostId === a.ref.hostId ? a.parentAgent.id : null,
    warning:
      a.parentAgent && a.parentAgent.hostId !== a.ref.hostId
        ? "別Hostの親"
        : a.workspace.hostId !== a.ref.hostId
          ? "所属不明"
          : undefined,
    title: a.title || a.id,
    helper: a.background,
    provider: a.provider,
    model: a.model,
    thinking: a.thinkingOptionId,
    lastActivityAt: a.lastActivityAt,
    cwd: a.cwd,

    status: a.status,
    attentionReason: a.attentionReason,
    requiresAttention: a.requiresAttention,
    backgroundWork: a.backgroundWork,
    info: [
      a.provider,
      a.model,
      a.thinkingOptionId,
      a.status,
      a.attentionReason,
      "BG " + a.backgroundWork.count,
      "更新 " + a.updatedAt,
    ]
      .filter(Boolean)
      .join(" · "),
  });
export const workspaceGroup = (w: Workspace) =>
  JSON.stringify({
    host: w.ref.hostId,
    id: w.ref.id,
    project: w.project.hostId === w.ref.hostId ? w.project.id : null,
    projectName: w.projectDisplayName,
    branch: w.branch || w.name,
  });
export function adapt(
  agents: readonly { key: string }[],
  spaces: readonly { key: string }[],
  online: Set<string>,
): Item[] {
  const map = new Map<string, ReturnType<typeof decodeSpace> | null>();
  function decodeSpace(raw: string): {
    host: string;
    id: string;
    project: string | null;
    projectName: string;
    branch: string;
  } {
    return JSON.parse(raw);
  }
  for (const g of spaces) {
    const w = decodeSpace(g.key),
      id = key(w.host, w.id);
    if (map.has(id) && map.get(id)?.project !== w.project) map.set(id, null);
    else map.set(id, w);
  }
  return agents.flatMap((g) => {
    const a = JSON.parse(g.key),
      w =
        a.warning === "所属不明"
          ? undefined
          : map.get(key(a.host, a.workspace));
    return Array.from(
      { length: (g as { items?: unknown[] }).items?.length ?? 1 },
      () => ({
        ...a,
        warning: !w?.project ? "所属不明・競合" : a.warning,
        project: w?.project ?? null,
        projectName: w?.projectName,
        branch: w?.branch,
        state: status(a, !!w?.project && online.has(a.host)),
      }),
    );
  });
}
