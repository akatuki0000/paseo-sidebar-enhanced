import React, { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import {
  getPaseoClient,
  type PluginClientContext,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import {
  fileName,
  readActivity,
  runningSubagents,
  type Activity,
} from "./activity.ts";

type WorkItem = Awaited<
  ReturnType<
    ReturnType<
      ReturnType<typeof getPaseoClient>["agents"]["ref"]
    >["backgroundWork"]["list"]
  >
>[number];
// What was read of a session, kept while the app runs so switching back does not read it again.
const cache = new Map<string, Activity>();
function remember(id: string, value: Activity) {
  cache.delete(id);
  cache.set(id, value);
  if (cache.size > 30) cache.delete(cache.keys().next().value!);
}
const kinds: Record<string, string> = { shell: "シェル", monitor: "監視" };
const message = (e: unknown, fallback: string) =>
  e instanceof Error && e.message ? e.message : fallback;

export type ActivityAgent = {
  host: string;
  id: string;
  title: string;
  workspace: string;
  cwd: string;
  running: boolean;
  // Plugin providers cannot tell Paseo about the shells they leave running.
  reportsTasks: boolean;
};
// Background tasks and outputs of the open session, under the session list.
export function ActivityPanel({
  agent,
  subsessions,
  online,
  open,
  onToggle,
  onOpenAgent,
  client,
  colors: c,
  size,
}: {
  agent: ActivityAgent;
  subsessions: { id: string; title: string }[];
  online: boolean;
  open: boolean;
  onToggle: () => void;
  onOpenAgent: (id: string) => void;
  client?: PluginClientContext;
  colors: PluginSurfaceProps["theme"]["colors"];
  size: { body: number; small: number };
}) {
  const { host, id, cwd } = agent;
  const cacheKey = JSON.stringify([host, id]);
  const [activity, setActivity] = useState(() => cache.get(cacheKey));
  const [work, setWork] = useState<WorkItem[]>([]);
  const [problem, setProblem] = useState("");
  const [workProblem, setWorkProblem] = useState("");
  const [note, setNote] = useState("");
  const [confirming, setConfirming] = useState("");
  const [stopping, setStopping] = useState("");

  useEffect(() => {
    if (!online) return;
    let live = true,
      reading = false,
      again = false,
      timer: ReturnType<typeof setTimeout> | undefined;
    const releases: (() => unknown)[] = [];
    const read = async () => {
      if (reading) {
        again = true;
        return;
      }
      reading = true;
      try {
        const next = await readActivity(
          getPaseoClient(host),
          id,
          cwd,
          cache.get(cacheKey),
        );
        if (!live) return;
        remember(cacheKey, next);
        setActivity(next);
        setProblem("");
      } catch (e) {
        if (live) setProblem(message(e, "成果物を取得できません"));
      } finally {
        reading = false;
        if (live && again) {
          again = false;
          later();
        }
      }
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(() => void read(), 800);
    };
    try {
      const ref = getPaseoClient(host).agents.ref(id);
      releases.push(
        ref.timeline.subscribe(({ event }) => {
          if (event.type === "replacement" || event.type === "rewind") {
            // Rows that were already read may be gone.
            cache.delete(cacheKey);
            later();
          } else if (
            event.type === "subscription_restored" ||
            event.type === "turn_completed" ||
            event.type === "turn_failed" ||
            event.type === "turn_canceled" ||
            (event.type === "timeline" &&
              event.item.type === "tool_call" &&
              ["write", "edit", "sub_agent"].includes(event.item.detail.type))
          )
            later();
        }),
        ref.backgroundWork.subscribe(
          (items) => {
            if (!live) return;
            setWork(items);
            setWorkProblem("");
          },
          {
            onError: (e) =>
              live && setWorkProblem(message(e, "タスクを取得できません")),
          },
        ),
      );
    } catch (e) {
      setProblem(message(e, "セッションに接続できません"));
    }
    void read();
    return () => {
      live = false;
      clearTimeout(timer);
      for (const release of releases) void release();
    };
  }, [host, id, cwd, online, cacheKey]);

  // A sub-agent call left open by a stopped turn is not running any more.
  const helpers = agent.running ? runningSubagents(activity) : [];
  const outputs = activity?.outputs ?? [];
  const tasks = work.length + subsessions.length + helpers.length;

  async function stop(item: WorkItem) {
    if (confirming !== item.id) {
      setConfirming(item.id);
      return;
    }
    setConfirming("");
    setStopping(item.id);
    setNote("");
    try {
      await getPaseoClient(host).agents.ref(id).backgroundWork.stop(item);
    } catch (e) {
      setNote(message(e, "タスクを停止できません"));
    } finally {
      setStopping("");
    }
  }
  function openFile(path: string) {
    setNote("");
    try {
      if (!client) throw Error("この画面からは開けません");
      client
        .workspaceLayout(agent.workspace)
        .open({ panelId: "paseo/file", params: { path } });
    } catch (e) {
      setNote(message(e, "ファイルを開けません"));
    }
  }

  const text = { color: c.foreground, fontSize: size.body };
  const muted = { color: c.foregroundMuted, fontSize: size.small };
  const aside = { ...muted, marginLeft: 6 };
  const row = {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 26,
    paddingHorizontal: 6,
  } as const;
  const section = (title: string, count: number) => (
    <Text
      accessibilityRole="header"
      style={{ ...muted, fontWeight: "700", paddingHorizontal: 6, paddingTop: 6 }}
    >
      {title} {count}
    </Text>
  );
  const dot = (
    <View
      style={{
        width: 8,
        height: 8,
        borderRadius: 4,
        marginRight: 6,
        backgroundColor: c.accent,
      }}
    />
  );
  const empty = (words: string) => (
    <Text style={{ ...muted, paddingHorizontal: 6, paddingVertical: 2 }}>{words}</Text>
  );
  return (
    <View style={{ borderTopWidth: 1, borderTopColor: c.surface2, flexShrink: 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="アクティビティの展開切替"
        accessibilityState={{ expanded: open }}
        onPress={onToggle}
        style={{ ...row, minHeight: 30 }}
      >
        <Text style={{ ...text, fontWeight: "700" }}>
          {open ? "▾" : "▸"} アクティビティ
        </Text>
        <Text numberOfLines={1} style={{ ...muted, flex: 1, marginLeft: 6 }}>
          {agent.title}
        </Text>
        <Text style={aside}>
          タスク {tasks} · 成果物 {outputs.length}
        </Text>
      </Pressable>
      {open && (
        <ScrollView style={{ maxHeight: 240 }} nestedScrollEnabled>
          {!online && empty("ホストに接続していません")}
          {section("実行中のタスク", tasks)}
          {subsessions.map((a) => (
            <Pressable
              key={"session-" + a.id}
              accessibilityRole="button"
              accessibilityLabel={"子セッションを開く " + a.title}
              onPress={() => onOpenAgent(a.id)}
              style={row}
            >
              {dot}
              <Text numberOfLines={1} style={{ ...text, flex: 1 }}>
                {a.title}
              </Text>
              <Text style={aside}>子セッション</Text>
            </Pressable>
          ))}
          {helpers.map((a) => (
            <View key={"helper-" + a.id} style={row}>
              {dot}
              <Text numberOfLines={1} style={{ ...text, flex: 1 }}>
                {a.name}
              </Text>
              <Text style={aside}>サブエージェント</Text>
            </View>
          ))}
          {work.map((item) => {
            const name = item.description || item.command || item.id;
            const time = new Date(item.startedAt);
            return (
              <View key={"work-" + item.id} style={row}>
                {dot}
                <Text numberOfLines={1} style={{ ...text, flex: 1 }}>
                  {name}
                </Text>
                <Text style={aside}>
                  {kinds[item.kind] ?? "その他"}
                  {Number.isNaN(time.getTime())
                    ? ""
                    : " · " +
                      time.toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      }) +
                      "〜"}
                </Text>
                {item.canStop && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      (confirming === item.id ? "停止を確定 " : "停止 ") + name
                    }
                    disabled={!!stopping}
                    onPress={() => void stop(item)}
                    style={{ paddingHorizontal: 6, paddingVertical: 3 }}
                  >
                    <Text style={{ ...muted, color: c.statusDanger }}>
                      {stopping === item.id
                        ? "停止中"
                        : confirming === item.id
                          ? "停止を確定"
                          : "停止"}
                    </Text>
                  </Pressable>
                )}
              </View>
            );
          })}
          {workProblem ? empty(workProblem) : !tasks &&
              empty(
                agent.reportsTasks
                  ? "なし"
                  : "なし（Devin のシェルは Paseo に通知されないため対象外）",
              )}
          {section("成果物", outputs.length)}
          {outputs.map((o) => (
            <Pressable
              key={o.path}
              accessibilityRole="button"
              accessibilityLabel={"成果物を開く " + o.path}
              onPress={() => openFile(o.path)}
              style={row}
            >
              <Text numberOfLines={1} style={{ ...text, flex: 1 }}>
                {fileName(o.path)}
              </Text>
            </Pressable>
          ))}
          {problem
            ? empty(problem)
            : !outputs.length && empty(activity || !online ? "なし" : "読み込み中…")}
          {activity?.truncated && empty("直近の履歴のみを対象にしています")}
          {note ? (
            <Text style={{ ...muted, color: c.statusDanger, padding: 6 }}>{note}</Text>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}
