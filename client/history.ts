import type { getPaseoClient } from "@getpaseo/plugin/client";

type PaseoApi = ReturnType<typeof getPaseoClient>;
export type ConversationMessage = {
  role: "user" | "assistant";
  text: string;
  timestamp: string;
  seq: number;
};
export async function readConversation(api: PaseoApi, id: string) {
  const handle = api.agents.ref(id);
  const messages: ConversationMessage[] = [];
  let cursor: { epoch: string; seq: number } | undefined;
  let epoch: string | undefined;
  let hasOlder = true;
  let scanned = 0;
  for (let pageNo = 0; pageNo < 20 && hasOlder; pageNo++) {
    const page = await handle.timeline.refetch({
      direction: cursor ? "before" : "tail",
      cursor,
      limit: 100,
    });
    if (
      page.agentId !== id ||
      page.error ||
      page.staleCursor ||
      page.gap ||
      (epoch !== undefined && epoch !== page.epoch)
    )
      throw Error("履歴の取得中に変更または欠落が発生しました");
    epoch = page.epoch;
    scanned += page.entries.length;
    for (const entry of page.entries) {
      const { item } = entry;
      if (item.type === "user_message" || item.type === "assistant_message")
        messages.push({
          role: item.type === "user_message" ? "user" : "assistant",
          text: item.text,
          timestamp: entry.timestamp,
          seq: entry.seqStart,
        });
    }
    hasOlder = page.hasOlder;
    if (
      hasOlder &&
      (!page.startCursor ||
        JSON.stringify(page.startCursor) === JSON.stringify(cursor))
    )
      throw Error("履歴ページが不完全です");
    cursor = page.startCursor ?? undefined;
  }
  messages.sort((a, b) => a.seq - b.seq);
  const unique = messages.filter((m, i) => !i || messages[i - 1].seq !== m.seq);
  return { messages: unique, scanned, truncated: hasOlder };
}
export function exportText(
  title: string,
  id: string,
  history: Awaited<ReturnType<typeof readConversation>>,
  format: "md" | "json",
) {
  if (format === "json")
    return JSON.stringify(
      { title, id, scope: "user/assistant text", ...history },
      null,
      2,
    );
  return (
    "# " +
    title +
    "\n\nAgent: " +
    id +
    "\n" +
    (history.truncated ? "\n> 部分履歴（上限に到達）\n" : "") +
    history.messages
      .map(
        (m) => "\n## " + m.role + " · " + m.timestamp + "\n\n" + m.text + "\n",
      )
      .join("")
  );
}
export function downloadText(
  title: string,
  text: string,
  format: "md" | "json",
) {
  const url = URL.createObjectURL(
    new Blob([text], {
      type:
        format === "json" ? "application/json" : "text/markdown;charset=utf-8",
    }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download =
    title.replace(/[^\p{L}\p{N}_-]/gu, "_").slice(0, 80) + "." + format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
