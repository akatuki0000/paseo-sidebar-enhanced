import type { PaseoApi } from "./lifecycle.ts";

// Devin allows one process per session: while Paseo itself has the parent open (an idle agent,
// or a chat that was just opened), session/load in a second process is refused with this error.
export const isSessionLocked = (e: unknown) =>
  /already open in another process/i.test(
    e instanceof Error ? e.message : String(e),
  );

/** The parent's conversation as Paseo already holds it. Read only: nothing is sent to the agent. */
export async function timelineMessages(
  api: PaseoApi,
  id: string,
  limit: number,
): Promise<{ role: string; text: string }[]> {
  const handle = api.agents.ref(id);
  const items: { role: string; text: string }[] = [];
  let cursor: { epoch: string; seq: number } | undefined;
  let size = 0;
  // Newest page first; older pages only until the transcript limit is filled.
  for (let i = 0; i < 100 && size < limit; i++) {
    const page = await handle.timeline.refetch({
      direction: cursor ? "before" : "tail",
      cursor,
      limit: 100,
    });
    if (page.agentId !== id || page.error || page.staleCursor)
      throw Error(
        "Paseo の会話履歴を読み取れませんでした" +
          (page.error ? "（" + page.error + "）" : ""),
      );
    const part: { role: string; text: string }[] = [];
    for (const { item } of page.entries) {
      const role =
        item.type === "user_message"
          ? "User"
          : item.type === "assistant_message"
            ? "Assistant"
            : null;
      if (!role || !("text" in item) || typeof item.text !== "string") continue;
      part.push({ role, text: item.text });
      size += item.text.length;
    }
    items.unshift(...part);
    if (!page.hasOlder || !page.startCursor) break;
    cursor = page.startCursor;
  }
  // One message per turn side, as session/load delivers it.
  const messages: { role: string; text: string }[] = [];
  for (const m of items) {
    const last = messages[messages.length - 1];
    if (last?.role === m.role) last.text += "\n\n" + m.text;
    else messages.push({ ...m });
  }
  return messages;
}
