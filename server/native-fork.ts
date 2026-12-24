import { normalize } from "node:path";
import { realpath } from "node:fs/promises";
import type {
  NativeForkSource,
  NativeForkTarget,
} from "../shared/native-fork.ts";
import { listDirectory, type PaseoApi, type PaseoAgent } from "./lifecycle.ts";
import { isDevinProvider } from "../shared/devin.ts";
import { isChannel, type DevinChannel } from "./devin-cli.ts";

export const nativeIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{7,127}$/;
// The "Devin CLI" plugin also saves the channel, because each channel has its own sessions.
export function encodeNativeId(id: string, channel?: DevinChannel | null) {
  if (!nativeIdPattern.test(id))
    throw Error("Devin セッションIDの形式が不正です");
  return "plugin:" + JSON.stringify({ version: 1, data: channel ? { sessionId: id, channel } : { sessionId: id } });
}
function saved(a: PaseoAgent): { id: string; channel: DevinChannel | null } | null {
  if (
    !isDevinProvider(a.provider) ||
    a.persistence?.provider !== a.provider ||
    !a.persistence.sessionId.startsWith("plugin:")
  )
    return null;
  try {
    const parsed = JSON.parse(a.persistence.sessionId.slice(7));
    const id = parsed?.data?.sessionId;
    const channel = isChannel(parsed?.data?.channel) ? parsed.data.channel : null;
    if (
      typeof id !== "string" ||
      !nativeIdPattern.test(id) ||
      encodeNativeId(id, channel) !== a.persistence.sessionId
    )
      return null;
    return { id, channel };
  } catch {
    return null;
  }
}
export const nativeIdOf = (a: PaseoAgent) => saved(a)?.id ?? null;
/** The channel a session of the "Devin CLI" plugin was created with. */
export const channelOf = (a: PaseoAgent) => saved(a)?.channel ?? null;
// Devin session id of a devin-acp agent, whichever way Paseo stored it: the
// nativeHandle, the plugin-wrapped sessionId, or (older agents without a
// nativeHandle) the plain sessionId, which is the Devin slug itself.
const plainSlug = /^[A-Za-z0-9][A-Za-z0-9_-]{2,127}$/;
export function devinSessionIdOf(a: PaseoAgent): string | null {
  if (!isDevinProvider(a.provider)) return null;
  const handle = a.persistence?.nativeHandle;
  if (typeof handle === "string" && nativeIdPattern.test(handle)) return handle;
  const wrapped = nativeIdOf(a);
  if (wrapped) return wrapped;
  const sid = a.persistence?.sessionId;
  if (
    a.persistence?.provider === a.provider &&
    typeof sid === "string" &&
    !sid.startsWith("plugin:") &&
    plainSlug.test(sid)
  )
    return sid;
  return null;
}
const norm = (p: string) =>
  process.platform === "win32" ? normalize(p).toLowerCase() : normalize(p);
export async function checkForkSource(api: PaseoApi, input: NativeForkSource) {
  const handle = api.agents.ref(input.parent);
  const parent = (await handle.refresh())?.agent;
  if (
    !parent ||
    handle.address.serverId !== input.host ||
    parent.id !== input.parent ||
    parent.workspaceId !== input.workspace
  )
    throw Error("分岐元セッションを確認できません。一覧を更新してください");
  // "error" means the provider session is not running, the same as "closed".
  const stopped = parent.status === "closed" || parent.status === "error";
  const reason = parent.archivedAt
    ? "保管済みです"
    : parent.background || parent.internal
      ? "補助セッションです"
      : !stopped
        ? "起動中です（状態: " +
          parent.status +
          "）。Devin CLI と同時に開けないため、先に停止してください"
        : parent.activeTurn ||
            parent.pendingPermissions.length ||
            (parent.backgroundWork?.count ?? 0) > 0 ||
            (parent.waitingOn ?? 0) > 0
          ? "処理中または確認待ちです"
          : parent.providerUnavailable
            ? "Provider が利用できません"
            : "";
  if (reason)
    throw Error("この Devin セッションからは分岐できません: " + reason);
  const parentNativeId = nativeIdOf(parent);
  if (!parentNativeId)
    throw Error("Devin ACP の対応するネイティブIDを確認できません");
  // CLI import resolves by cwd; refuse ambiguous or unavailable workspace placements.
  const candidates: string[] = [];
  const sourceDirectory = norm(await realpath(parent.cwd));
  const cursors = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await api.workspaces.list({
      includeBackground: true,
      filter: { includeBackground: true },
      page: { limit: 200, cursor },
    });
    for (const w of page.entries)
      if (
        norm(
          await realpath(w.workspaceDirectory).catch(
            () => w.workspaceDirectory,
          ),
        ) === sourceDirectory
      )
        candidates.push(w.id);
    const next = page.pageInfo.nextCursor ?? undefined;
    if ((page.pageInfo.hasMore && !next) || (next && cursors.has(next)))
      throw Error("Workspace一覧が不完全です");
    if (next) cursors.add(next);
    cursor = page.pageInfo.hasMore ? next : undefined;
  } while (cursor);
  if (candidates.length !== 1 || candidates[0] !== input.workspace)
    throw Error(
      "同じディレクトリの Workspace が複数あるか存在しません。CLI の取り込み先を保証できません",
    );
  return { parent, parentNativeId };
}
export async function checkForkTarget(api: PaseoApi, input: NativeForkTarget) {
  const source = await checkForkSource(api, input);
  if (source.parentNativeId === input.forkId)
    throw Error("分岐元と同一のIDです");
  const directory = await listDirectory(api);
  for (const a of directory.values()) {
    if (
      isDevinProvider(a.provider) &&
      (nativeIdOf(a) === input.forkId ||
        a.persistence?.nativeHandle === input.forkId)
    )
      throw Error("その Devin セッションは Paseo に登録済みです");
  }
  return source;
}
export async function verifySharedContext(
  api: PaseoApi,
  parentId: string,
  childId: string,
) {
  // Only compare existing conversation text. No history copying or prompt sending.
  async function firstMessages(id: string) {
    const h = api.agents.ref(id);
    let cursor: { epoch: string; seq: number } | undefined;
    const texts: string[] = [];
    let epoch: string | undefined;
    for (let i = 0; i < 20; i++) {
      const p = await h.timeline.refetch({
        direction: cursor ? "before" : "tail",
        cursor,
        limit: 100,
      });
      if (
        p.agentId !== id ||
        p.error ||
        p.staleCursor ||
        p.gap ||
        (epoch !== undefined && epoch !== p.epoch)
      )
        return [];
      epoch = p.epoch;
      const values = p.entries
        .filter(
          (e) =>
            e.item.type === "user_message" ||
            e.item.type === "assistant_message",
        )
        .map((e) =>
          "text" in e.item && typeof e.item.text === "string"
            ? e.item.type + "\u0000" + e.item.text
            : "",
        );
      texts.unshift(
        ...values.filter((t): t is string => typeof t === "string"),
      );
      if (!p.hasOlder) return texts.filter(Boolean);
      if (!p.startCursor) return [];
      cursor = p.startCursor;
    }
    return [];
  }
  const [a, b] = await Promise.all([
    firstMessages(parentId),
    firstMessages(childId),
  ]);
  let count = 0;
  while (count < a.length && count < b.length && a[count] === b[count]) count++;
  return count;
}
