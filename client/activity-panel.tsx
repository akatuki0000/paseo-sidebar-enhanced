import React, { useEffect, useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, Text, View } from "react-native";
import { getPaseoClient, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import { fileIcon } from "./file-icons.ts";
import {
  fileName,
  readActivity,
  runningSubagents,
  type Activity,
} from "./activity.ts";
import { DIVIDER, sectionHeights, tasksShare } from "./activity-layout.ts";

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

// Paseo rejects the list for a session whose provider does not report its shells.
const workError = (e: unknown, reportsTasks: boolean) =>
  !/inventory is unavailable/i.test(message(e, ""))
    ? message(e, "タスクを取得できません")
    : reportsTasks
      ? "シェル・監視の状況は、このセッションからは取得できません"
      : unreported;
const unreported = "Devin のシェルは Paseo に通知されないため対象外";

export type ActivityAgent = {
  host: string;
  id: string;
  title: string;
  provider: string;
  cwd: string;
  running: boolean;
  // Plugin providers cannot tell Paseo about the shells they leave running.
  reportsTasks: boolean;
};
export type ActivityView = {
  tasksOpen: boolean;
  outputsOpen: boolean;
  // Share of the panel the tasks take while both sections are open. Null: as tall as their rows.
  tasksShare: number | null;
};
type Colors = PluginSurfaceProps["theme"]["colors"];
// Measures of Paseo's own Files tab, so the two tabs look alike.
const ICON = 16,
  GAP = 8,
  EDGE = 12,
  ROW_PAD = 6;
const HEADER_PAD = 8;

function Row({
  colors: c,
  icon,
  label,
  accessibilityLabel,
  detail,
  size,
  onPress,
  children,
}: {
  colors: Colors;
  icon: React.ReactNode;
  label: string;
  accessibilityLabel?: string;
  detail?: string;
  size: { base: number; sm: number };
  onPress?: () => void;
  children?: React.ReactNode;
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        backgroundColor: hovered ? c.surface2 : "transparent",
      }}
    >
      <Pressable
        accessibilityRole={onPress ? "button" : undefined}
        accessibilityLabel={accessibilityLabel}
        disabled={!onPress}
        onPress={onPress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: GAP,
          paddingVertical: ROW_PAD,
          paddingLeft: EDGE + ICON,
          paddingRight: GAP,
        }}
      >
        <View style={{ width: ICON, height: ICON, flexShrink: 0 }}>{icon}</View>
        <Text
          numberOfLines={1}
          style={{
            flex: 1,
            minWidth: 0,
            color: c.foreground,
            fontSize: size.base,
            opacity: hovered ? 1 : 0.76,
          }}
        >
          {label}
        </Text>
        {!!detail && (
          <Text
            numberOfLines={1}
            style={{ flexShrink: 0, color: c.foregroundMuted, fontSize: size.sm }}
          >
            {detail}
          </Text>
        )}
      </Pressable>
      {children}
    </View>
  );
}

// Background tasks and outputs of the open session, as a tab of the right side panel.
export function ActivityPanel({
  agent,
  subsessions,
  online,
  view,
  onView,
  onOpenAgent,
  onOpenFile,
  colors: c,
  size,
}: {
  agent: ActivityAgent;
  subsessions: { id: string; title: string }[];
  online: boolean;
  view: ActivityView;
  onView: (change: Partial<ActivityView>) => void;
  onOpenAgent: (id: string) => void;
  // Throws when the file cannot be opened.
  onOpenFile: (path: string) => void;
  colors: Colors;
  size: { base: number; sm: number };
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
              live && setWorkProblem(workError(e, agent.reportsTasks)),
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
  }, [host, id, cwd, online, cacheKey, agent.reportsTasks]);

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
      onOpenFile(path);
    } catch (e) {
      setNote(message(e, "ファイルを開けません"));
    }
  }

  // Heights of the two sections. While the divider moves, the size lives here; it is saved once
  // the divider is released.
  const [area, setArea] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [rowsHeight, setRowsHeight] = useState(0);
  const [dragged, setDragged] = useState<number | null>(null);
  const heights = sectionHeights({
    area,
    header: headerHeight,
    rows: rowsHeight,
    share: dragged ?? view.tasksShare,
  });
  const drag = useRef({ area, tasks: 0, start: 0, share: 0, onView });
  drag.current = { ...drag.current, area, tasks: heights.tasks, onView };
  const divider = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        drag.current.start = drag.current.tasks;
        drag.current.share = 0;
      },
      onPanResponderMove: (_, g) => {
        const share = tasksShare(drag.current.start + g.dy, drag.current.area);
        drag.current.share = share;
        setDragged(share);
      },
      onPanResponderRelease: () => {
        if (drag.current.share)
          drag.current.onView({ tasksShare: drag.current.share });
        setDragged(null);
      },
      onPanResponderTerminate: () => setDragged(null),
    }),
  ).current;
  const [dividerHover, setDividerHover] = useState(false);

  const muted = { color: c.foregroundMuted, fontSize: size.sm };
  const header = (
    title: string,
    count: number,
    open: boolean,
    toggle: () => void,
  ) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title + "の展開切替"}
      accessibilityState={{ expanded: open }}
      onPress={toggle}
      onLayout={(e) => setHeaderHeight(e.nativeEvent.layout.height)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: GAP,
        paddingVertical: HEADER_PAD,
        paddingHorizontal: EDGE,
        flexShrink: 0,
      }}
    >
      <View
        style={{
          width: ICON,
          height: ICON,
          transform: [{ rotate: open ? "90deg" : "0deg" }],
        }}
      >
        <Icon name="ChevronRight" size={ICON} color={c.foregroundMuted} />
      </View>
      <Text style={{ color: c.foreground, fontSize: size.base }}>{title}</Text>
      <Text style={{ ...muted, flex: 1 }}>{count}</Text>
    </Pressable>
  );
  const words = (text: string, danger = false) => (
    <Text
      style={{
        ...muted,
        ...(danger ? { color: c.statusDanger } : {}),
        paddingLeft: EDGE + ICON,
        paddingRight: EDGE,
        paddingVertical: 4,
      }}
    >
      {text}
    </Text>
  );
  const taskIcon = (name: string) => (
    <Icon name={name} size={ICON} color={c.accent} />
  );
  // Files with the same name are told apart by their folder.
  const names = new Map<string, number>();
  for (const o of outputs) {
    const name = fileName(o.path).toLowerCase();
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  const folder = (path: string) => path.split("/").slice(-2, -1)[0] ?? "";
  const both = view.tasksOpen && view.outputsOpen;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: GAP,
          paddingHorizontal: EDGE,
          paddingVertical: HEADER_PAD,
          flexShrink: 0,
        }}
      >
        <ProviderIcon
          provider={agent.provider}
          hostId={host}
          size={ICON}
          color={c.foregroundMuted}
        />
        <Text numberOfLines={1} style={{ ...muted, flex: 1 }}>
          {agent.title}
        </Text>
      </View>
      {!online && words("ホストに接続していません")}
      {note ? words(note, true) : null}
      <View
        style={{ flex: 1, minHeight: 0 }}
        onLayout={(e) => setArea(e.nativeEvent.layout.height)}
      >
        <View
          style={
            !view.tasksOpen
              ? { flexShrink: 0 }
              : both
                ? { height: heights.tasks, flexShrink: 0 }
                : { flex: 1, minHeight: 0 }
          }
        >
          {header("実行中のタスク", tasks, view.tasksOpen, () =>
            onView({ tasksOpen: !view.tasksOpen }),
          )}
          {view.tasksOpen && (
            <ScrollView
              style={{ flex: 1, minHeight: 0 }}
              onContentSizeChange={(_, height) => setRowsHeight(height)}
            >
              {subsessions.map((a) => (
                <Row
                  key={"session-" + a.id}
                  colors={c}
                  size={size}
                  icon={taskIcon("Bot")}
                  label={a.title}
                  detail="子セッション"
                  accessibilityLabel={"子セッションを開く " + a.title}
                  onPress={() => onOpenAgent(a.id)}
                />
              ))}
              {helpers.map((a) => (
                <Row
                  key={"helper-" + a.id}
                  colors={c}
                  size={size}
                  icon={taskIcon("Workflow")}
                  label={a.name}
                  detail="サブエージェント"
                />
              ))}
              {work.map((item) => {
                const name = item.description || item.command || item.id;
                const time = new Date(item.startedAt);
                return (
                  <Row
                    key={"work-" + item.id}
                    colors={c}
                    size={size}
                    icon={taskIcon(
                      item.kind === "monitor" ? "Activity" : "SquareTerminal",
                    )}
                    label={name}
                    detail={
                      (kinds[item.kind] ?? "その他") +
                      (Number.isNaN(time.getTime())
                        ? ""
                        : " " +
                          time.toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          }) +
                          "〜")
                    }
                  >
                    {item.canStop && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={
                          (confirming === item.id ? "停止を確定 " : "停止 ") +
                          name
                        }
                        disabled={!!stopping}
                        onPress={() => void stop(item)}
                        style={{ paddingRight: GAP, paddingVertical: ROW_PAD }}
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
                  </Row>
                );
              })}
              {!tasks && words("なし")}
              {workProblem
                ? words(workProblem)
                : !agent.reportsTasks && words(unreported)}
            </ScrollView>
          )}
        </View>
        {both ? (
          <View
            {...divider.panHandlers}
            accessibilityLabel="表示領域の境界。ドラッグで高さを調整"
            onPointerEnter={() => setDividerHover(true)}
            onPointerLeave={() => setDividerHover(false)}
            style={[
              { height: DIVIDER, justifyContent: "center", flexShrink: 0 },
              // Web only; other platforms ignore it.
              { cursor: "row-resize", userSelect: "none", touchAction: "none" } as object,
            ]}
          >
            <View
              style={{
                height: dividerHover || dragged !== null ? 2 : 1,
                backgroundColor:
                  dividerHover || dragged !== null ? c.accent : c.border,
              }}
            />
          </View>
        ) : (
          <View style={{ height: 1, backgroundColor: c.border, flexShrink: 0 }} />
        )}
        <View
          style={
            view.outputsOpen ? { flex: 1, minHeight: 0 } : { flexShrink: 0 }
          }
        >
          {header("成果物", outputs.length, view.outputsOpen, () =>
            onView({ outputsOpen: !view.outputsOpen }),
          )}
          {view.outputsOpen && (
            <ScrollView style={{ flex: 1, minHeight: 0 }}>
              {outputs.map((o) => {
                const name = fileName(o.path);
                return (
                  <Row
                    key={o.path}
                    colors={c}
                    size={size}
                    icon={<Icon icon={fileIcon(name)} size={ICON} />}
                    label={name}
                    detail={
                      names.get(name.toLowerCase())! > 1 ? folder(o.path) : undefined
                    }
                    accessibilityLabel={"成果物を開く " + o.path}
                    onPress={() => openFile(o.path)}
                  />
                );
              })}
              {problem
                ? words(problem)
                : !outputs.length &&
                  words(activity || !online ? "なし" : "読み込み中…")}
              {activity?.truncated && words("直近の履歴のみを対象にしています")}
            </ScrollView>
          )}
        </View>
      </View>
    </View>
  );
}
