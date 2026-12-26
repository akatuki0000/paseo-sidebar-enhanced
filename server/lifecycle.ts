import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { LifecycleRequest } from "../shared/lifecycle.ts";

export type PaseoApi = PluginHandlerContext["paseo"];
export type PaseoAgent = Awaited<ReturnType<PaseoApi["agents"]["list"]>>["entries"][number]["agent"];

export async function listDirectory(api: PaseoApi) {
  const records = new Map<string, PaseoAgent>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await api.agents.list({
      filter: {
        includeArchived: true,
        includeBackground: true,
        includeInternal: true,
      },
      includeBackground: true,
      page: { limit: 200, cursor },
    });
    for (const { agent } of page.entries) {
      if (records.has(agent.id))
        throw Error("一覧が変化しました。再確認してください");
      records.set(agent.id, agent);
    }
    const next = page.pageInfo.nextCursor ?? undefined;
    if ((page.pageInfo.hasMore && !next) || (next && cursors.has(next)))
      throw Error("セッション一覧が不完全です");
    if (next) cursors.add(next);
    cursor = page.pageInfo.hasMore ? next : undefined;
  } while (cursor);
  return records;
}

export async function validateLeaf(
  api: PaseoApi,
  input: LifecycleRequest,
  notes: string[] = [],
  // Ids of the other sessions the operation changes.
  affected: string[] = [],
) {
  if (input.protected)
    throw Error("ピン留め・端末保護、または対象不明のため実行できません");
  const directory = await listDirectory(api);
  const record = directory.get(input.id);
  const handle = api.agents.ref(input.id);
  const actual = (await handle.refresh())?.agent;
  if (
    !record ||
    !actual ||
    handle.address.serverId !== input.host ||
    actual.id !== input.id ||
    actual.workspaceId !== input.workspace
  )
    throw Error("対象の同一性を確認できません");
  if (
    actual.updatedAt !== record.updatedAt ||
    actual.status !== record.status ||
    actual.archivedAt !== record.archivedAt
  )
    throw Error("状態が変化しました。再確認してください");
  // Only identity and a deliberate pin / terminal protection stop the operation.
  // Everything else (a running turn, open tabs, a parent or children, a session that is
  // not yet stopped or archived) is reported in the confirmation and left to the user.
  if (actual.internal) throw Error("Paseo 内部のセッションは対象外です");
  // Hidden from Paseo's own lists but addressed by id like any other, and listed here: without
  // this there would be no way to put one away.
  if (actual.background)
    notes.push("バックグラウンドのセッションです（Paseo の標準の一覧には出ません）");
  if (
    actual.activeTurn ||
    actual.nextTurnPending ||
    actual.status === "running" ||
    actual.pendingPermissions.length ||
    (actual.backgroundWork?.count ?? 0) > 0
  )
    notes.push("実行中の処理があります。中断されます");
  const children = (id: string) =>
    [...directory.values()].filter(
      (a) => a.labels["paseo.parent-agent-id"] === id,
    );
  if (input.operation === "delete") {
    affected.push(...children(input.id).map((a) => a.id));
    if (affected.length)
      notes.push("サブエージェント" + affected.length + "件が残ります（親を失います）");
  } else {
    // Paseo archives everything below a session with it.
    const below = new Map<string, PaseoAgent>();
    const open = [input.id];
    for (let id = open.pop(); id !== undefined; id = open.pop())
      for (const a of children(id))
        if (a.id !== input.id && !below.has(a.id)) {
          below.set(a.id, a);
          open.push(a.id);
        }
    for (const a of below.values()) if (!a.archivedAt) affected.push(a.id);
    if (affected.length)
      notes.push("配下のサブエージェント" + affected.length + "件も一緒にアーカイブされます");
  }
  if (
    Object.entries(actual.labels).some(
      ([k, v]) => k.startsWith("paseo.open-agent-tab.") && v === "true",
    )
  )
    notes.push("このセッションのタブが開いています");
  if (input.operation === "delete" && !actual.archivedAt)
    notes.push("保管前のまま完全に削除します");
  return actual;
}
