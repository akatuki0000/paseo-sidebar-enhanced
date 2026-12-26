import React, { useEffect, useRef, useState } from "react";
import { PanResponder, Pressable, ScrollView, Text, View } from "react-native";
import {
  getPaseoClient,
  useRpc,
  type PluginSurfaceProps,
} from "@getpaseo/plugin/client";
import { copyText, Icon, ProviderIcon } from "@getpaseo/plugin/client/ui";
import type { RpcOutput } from "@getpaseo/plugin";
import { devinContext, devinShells, iconProvider } from "../shared/devin.ts";
import {
  sessionConnections,
  shellProcesses,
  type Connections,
} from "../shared/connections.ts";
import { missingFiles } from "../shared/files.ts";
import { fileIcon } from "./file-icons.ts";
import {
  changesOf,
  fileName,
  presentOutputs,
  readActivity,
  activeCalls,
  runningCall,
  runningSubagents,
  usesOf,
  type Activity,
  type RunningCall,
} from "./activity.ts";
import { DIVIDER, resize, sectionHeights } from "./activity-layout.ts";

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
const workError = (e: unknown) =>
  /inventory is unavailable/i.test(message(e, ""))
    ? "シェル・監視の状況は、このセッションからは取得できません"
    : message(e, "タスクを取得できません");
const unreported = "Devin のシェルの状況を取得できません";
const POLL = 4000;
type Shell = { id: string; command: string; startedAt: string };

export type ActivityAgent = {
  host: string;
  id: string;
  title: string;
  provider: string;
  cwd: string;
  running: boolean;
  // False for Devin: a plugin provider cannot tell Paseo about its shells, so they are read from
  // the host instead.
  reportsTasks: boolean;
};
type SectionId =
  | "changes"
  | "tasks"
  | "outputs"
  | "connections"
  | "rules"
  | "skills"
  | "mcp";
export type ActivityView = Record<`${SectionId}Open`, boolean> & {
  // Heights the user gave to sections, as shares of the open sections' room.
  shares: Record<string, number>;
};
type Context = RpcOutput<typeof devinContext>;
type McpState = Context["mcp"][number]["state"];
// Kept like the history, so the sections do not empty when the session is shown again.
const contexts = new Map<string, Context>();
const connected = new Map<string, Connections>();
const calls: Record<RunningCall["kind"], { name: string; icon: string }> = {
  shell: { name: "コマンド", icon: "SquareTerminal" },
  read: { name: "読み取り", icon: "Eye" },
  edit: { name: "編集", icon: "Pencil" },
  search: { name: "検索", icon: "Search" },
  fetch: { name: "取得", icon: "Globe" },
  mcp: { name: "MCP", icon: "Plug" },
  other: { name: "ツール", icon: "Wrench" },
};
// The programs below a shell are read again this often while they are shown.
const PROCESS_POLL = 10000;
// Files can be deleted or moved without a word in the history: the shown outputs are checked again
// this often.
const FILE_POLL = 15000;
const absent = new Map<string, ReadonlySet<string>>();
const mcpWords: Record<McpState, string> = {
  connected: "接続済み",
  connecting: "接続中",
  failed: "接続失敗",
  disabled: "無効",
  unused: "未接続",
  configured: "有効",
};
type Colors = PluginSurfaceProps["theme"]["colors"];
// Measures of Paseo's own Files tab, so the two tabs look alike.
const ICON = 16,
  GAP = 8,
  EDGE = 12,
  ROW_PAD = 6;
const HEADER_PAD = 8;

// The line between two open sections; dragging it moves height from one to the other.
function Divider({
  colors: c,
  onStart,
  onMove,
  onEnd,
  onCancel,
}: {
  colors: Colors;
  onStart: () => void;
  onMove: (dy: number) => void;
  onEnd: () => void;
  onCancel: () => void;
}) {
  const calls = useRef({ onStart, onMove, onEnd, onCancel });
  calls.current = { onStart, onMove, onEnd, onCancel };
  const [active, setActive] = useState(false);
  const [hovered, setHovered] = useState(false);
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        setActive(true);
        calls.current.onStart();
      },
      onPanResponderMove: (_, g) => calls.current.onMove(g.dy),
      onPanResponderRelease: () => {
        setActive(false);
        calls.current.onEnd();
      },
      onPanResponderTerminate: () => {
        setActive(false);
        calls.current.onCancel();
      },
    }),
  ).current;
  const strong = hovered || active;
  return (
    <View
      {...pan.panHandlers}
      accessibilityLabel="表示領域の境界。ドラッグで高さを調整"
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={[
        { height: DIVIDER, justifyContent: "center", flexShrink: 0 },
        // Web only; other platforms ignore it.
        { cursor: "row-resize", userSelect: "none", touchAction: "none" } as object,
      ]}
    >
      <View
        style={{ height: strong ? 2 : 1, backgroundColor: strong ? c.accent : c.border }}
      />
    </View>
  );
}

function Row({
  colors: c,
  icon,
  label,
  accessibilityLabel,
  detail,
  detailColor,
  right,
  lines = 1,
  size,
  onPress,
  children,
}: {
  colors: Colors;
  icon: React.ReactNode;
  label: string;
  accessibilityLabel?: string;
  detail?: string;
  detailColor?: string;
  right?: React.ReactNode;
  lines?: number;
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
          numberOfLines={lines}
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
            style={{
              flexShrink: 0,
              color: detailColor ?? c.foregroundMuted,
              fontSize: size.sm,
            }}
          >
            {detail}
          </Text>
        )}
        {right}
      </Pressable>
      {children}
    </View>
  );
}

// The session's folder, then changes, running tasks, outputs, connections, rules, skills and MCP servers of the open session, as a tab of the right side panel.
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
  // Calls that started or ended since the history was read.
  const [live, setLive] = useState<Record<string, RunningCall | null>>({});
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
          if (event.type === "timeline" && event.item.type === "tool_call") {
            const { callId } = event.item;
            const call = runningCall(event.item);
            setLive((old) =>
              JSON.stringify(old[callId]) === JSON.stringify(call)
                ? old
                : { ...old, [callId]: call },
            );
          }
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
              live && setWorkProblem(workError(e)),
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

  // Devin's shells come from the host's processes, so they leave the list when they end. Read
  // while the session works or a shell is left, and once more after each turn.
  const readShells = useRpc(devinShells);
  const readShellsRef = useRef(readShells);
  readShellsRef.current = readShells;
  const [shells, setShells] = useState<Shell[]>([]);
  const [shellsKnown, setShellsKnown] = useState(true);
  const devin = !agent.reportsTasks;
  const watching = agent.running || shells.length > 0;
  useEffect(() => {
    if (!devin || !online) {
      setShells([]);
      return;
    }
    let live = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const r = await readShellsRef.current({ agent: id });
        if (!live) return;
        setShells(r.shells);
        setShellsKnown(r.available);
      } catch {
        if (!live) return;
        // Unknown is not shown as running.
        setShells([]);
        setShellsKnown(false);
      }
      if (watching) timer = setTimeout(() => void poll(), POLL);
    };
    void poll();
    // A shell started just before the turn ended is only listed after a moment.
    if (!watching) timer = setTimeout(() => void poll(), POLL);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [devin, online, id, watching]);

  // Rules, skills and MCP servers. Read when the session is shown, when one of the sections is
  // opened, and after each turn while one is open.
  const readContext = useRpc(devinContext);
  const readContextRef = useRef(readContext);
  readContextRef.current = readContext;
  const [context, setContext] = useState(() => contexts.get(cacheKey));
  const [contextProblem, setContextProblem] = useState("");
  const contextShown =
    view.rulesOpen || view.skillsOpen || view.mcpOpen || view.connectionsOpen;
  const contextRound = contextShown ? (agent.running ? "running" : "idle") : "";
  useEffect(() => {
    if (!devin || !online || (!contextRound && contexts.has(cacheKey))) return;
    let live = true;
    readContextRef.current({ agent: id }).then(
      (next) => {
        contexts.delete(cacheKey);
        contexts.set(cacheKey, next);
        if (contexts.size > 30) contexts.delete(contexts.keys().next().value!);
        if (!live) return;
        setContext(next);
        setContextProblem("");
      },
      (e: unknown) =>
        live && setContextProblem(message(e, "Devin の設定を取得できません")),
    );
    return () => {
      live = false;
    };
  }, [devin, online, id, cacheKey, contextRound]);
  const [openSkill, setOpenSkill] = useState("");

  // Accounts and addresses: read when the section is shown, and again after each turn.
  const readLinks = useRpc(sessionConnections);
  const readLinksRef = useRef(readLinks);
  readLinksRef.current = readLinks;
  const [links, setLinks] = useState(() => connected.get(cacheKey));
  const [linksProblem, setLinksProblem] = useState("");
  const linksRound = view.connectionsOpen
    ? agent.running
      ? "running"
      : "idle"
    : "";
  useEffect(() => {
    if (!online || !linksRound) return;
    let current = true;
    readLinksRef.current({ agent: id }).then(
      (next) => {
        connected.delete(cacheKey);
        connected.set(cacheKey, next);
        if (connected.size > 30) connected.delete(connected.keys().next().value!);
        if (!current) return;
        setLinks(next);
        setLinksProblem("");
      },
      (e: unknown) =>
        current && setLinksProblem(message(e, "接続情報を取得できません")),
    );
    return () => {
      current = false;
    };
  }, [online, id, cacheKey, linksRound]);

  // Outputs whose file is gone from the host are left out. Unknown until the first answer.
  const readMissing = useRpc(missingFiles);
  const readMissingRef = useRef(readMissing);
  readMissingRef.current = readMissing;
  const [missing, setMissing] = useState(() => absent.get(cacheKey));
  const named = activity?.outputs;
  const outputsShown = view.outputsOpen;
  useEffect(() => {
    if (!online || !named) return;
    let current = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const paths = named.map((o) => o.path);
        const next = new Set(
          paths.length ? (await readMissingRef.current({ paths })).missing : [],
        );
        if (!current) return;
        absent.delete(cacheKey);
        absent.set(cacheKey, next);
        if (absent.size > 30) absent.delete(absent.keys().next().value!);
        setMissing(next);
      } catch {
        if (!current) return;
        // Without an answer nothing is hidden that was not known to be gone.
        setMissing((old) => old ?? new Set());
      }
      if (outputsShown && named.length)
        timer = setTimeout(() => void poll(), FILE_POLL);
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [online, cacheKey, named, outputsShown]);

  // The programs below the shell whose row is open.
  const readProcesses = useRpc(shellProcesses);
  const readProcessesRef = useRef(readProcesses);
  readProcessesRef.current = readProcesses;
  const [openShell, setOpenShell] = useState("");
  const [below, setBelow] = useState<RpcOutput<typeof shellProcesses> | null>(null);
  const shellShown = shells.some((s) => s.id === openShell) ? openShell : "";
  useEffect(() => {
    setBelow(null);
    if (!shellShown || !online) return;
    let current = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      const next = await readProcessesRef
        .current({ agent: id, shell: shellShown })
        .catch(() => ({ available: false, processes: [] }));
      if (!current) return;
      setBelow(next);
      timer = setTimeout(() => void poll(), PROCESS_POLL);
    };
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [shellShown, online, id]);

  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copyFolder() {
    try {
      await copyText(cwd);
      setCopied(true);
    } catch {
      setNote("フォルダのパスをコピーできません");
    }
  }

  // A sub-agent call left open by a stopped turn is not running any more.
  const helpers = agent.running ? runningSubagents(activity) : [];
  const outputs =
    missing || !online ? presentOutputs(named ?? [], missing ?? new Set()) : [];
  // A call left open by a stopped turn is not running either. A command is
  // listed as its shell where the host found one.
  const active = agent.running
    ? activeCalls(
        { ...activity?.calls, ...live },
        shells.length > 0 || work.length > 0,
      )
    : [];
  const tasks =
    work.length +
    shells.length +
    subsessions.length +
    helpers.length +
    active.length;
  const since = (start: string) => {
    const time = new Date(start);
    return Number.isNaN(time.getTime())
      ? ""
      : " " +
          time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) +
          "〜";
  };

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

  const muted = { color: c.foregroundMuted, fontSize: size.sm };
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
  const changes = changesOf(activity);
  const total = changes.reduce(
    (sum, f) => ({ added: sum.added + f.added, removed: sum.removed + f.removed }),
    { added: 0, removed: 0 },
  );
  const counts = (n: { added: number; removed: number }) => (
    <Text numberOfLines={1} style={{ flexShrink: 0, fontSize: size.sm }}>
      <Text style={{ color: c.statusSuccess }}>{"+" + n.added}</Text>
      <Text style={{ color: c.statusDanger }}>{" −" + n.removed}</Text>
    </Text>
  );
  const usedSkills = usesOf(activity, "skill");
  const usedServers = usesOf(activity, "mcp");
  // What the session used comes first.
  const usedFirst = <T extends { name: string }>(items: T[], used: Map<string, number>) =>
    [...items].sort((a, b) => Number(used.has(b.name)) - Number(used.has(a.name)));
  const uses = (n: number | undefined) => (n ? `使用 ${n}回` : "");
  const mcp = context?.mcp ?? [];
  const failed = mcp.filter((s) => s.state === "failed").length;
  // Failed connections come before everything else.
  const servers = usedFirst(mcp, usedServers).sort(
    (a, b) => Number(b.state === "failed") - Number(a.state === "failed"),
  );
  const contextState = contextProblem
    ? words(contextProblem)
    : context
      ? null
      : words(online ? "読み込み中…" : "なし");

  type Section = {
    id: SectionId;
    title: string;
    summary: React.ReactNode;
    rows: () => React.ReactNode;
  };
  const sections: Section[] = [
    {
      id: "changes",
      title: "変更",
      summary: changes.length ? counts(total) : 0,
      rows: () => (
        <>
          {changes.map((f) => {
            const name = fileName(f.path);
            return (
              <Row
                key={f.path}
                colors={c}
                size={size}
                icon={<Icon icon={fileIcon(name)} size={ICON} />}
                label={name}
                detail={f.created ? "作成" : undefined}
                right={
                  f.partial && !f.added && !f.removed ? (
                    <Text style={muted}>行数不明</Text>
                  ) : (
                    counts(f)
                  )
                }
                accessibilityLabel={"変更したファイルを開く " + f.path}
                onPress={() => openFile(f.path)}
              />
            );
          })}
          {problem
            ? words(problem)
            : !changes.length
              ? words(activity || !online ? "なし" : "読み込み中…")
              : null}
          {changes.some((f) => f.partial)
            ? words("一部の編集は、履歴に行数の情報がないため含めていません")
            : null}
          {activity?.truncated ? words("直近の履歴のみを対象にしています") : null}
        </>
      ),
    },
    {
      id: "tasks",
      title: "実行中のタスク",
      summary: tasks,
      rows: () => (
        <>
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
          {active.map((call) => {
            const { path } = call;
            return (
              <Row
                key={"call-" + call.callId}
                colors={c}
                size={size}
                icon={taskIcon(calls[call.kind].icon)}
                label={call.label}
                detail={calls[call.kind].name}
                accessibilityLabel={"実行中 " + calls[call.kind].name + " " + call.label}
                onPress={path ? () => openFile(path) : undefined}
              />
            );
          })}
          {work.map((item) => {
            const name = item.description || item.command || item.id;
            return (
              <Row
                key={"work-" + item.id}
                colors={c}
                size={size}
                icon={taskIcon(
                  item.kind === "monitor" ? "Activity" : "SquareTerminal",
                )}
                label={name}
                detail={(kinds[item.kind] ?? "その他") + since(item.startedAt)}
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
          {shells.map((item) => (
            <React.Fragment key={"shell-" + item.id}>
              <Row
                colors={c}
                size={size}
                icon={taskIcon("SquareTerminal")}
                label={item.command || "コマンド"}
                detail={"シェル" + since(item.startedAt)}
                accessibilityLabel={"シェルの詳細を切替 " + (item.command || "コマンド")}
                onPress={() => setOpenShell(openShell === item.id ? "" : item.id)}
              />
              {openShell === item.id ? (
                <>
                  {words(item.command || "コマンドの内容は不明です")}
                  {!below
                    ? words("プロセスを確認中…")
                    : !below.available
                      ? words("プロセスを確認できません")
                      : below.processes.length
                        ? below.processes.map((p) => (
                            <Text
                              key={p.pid}
                              style={{
                                ...muted,
                                paddingLeft: EDGE + ICON + 12 * (Math.min(p.depth, 6) + 1),
                                paddingRight: EDGE,
                                paddingVertical: 2,
                              }}
                            >
                              <Text style={{ color: c.foreground }}>
                                {p.name + " (" + p.pid + ")"}
                              </Text>
                              {"  " + p.command}
                            </Text>
                          ))
                        : words("この中で動いている別のプログラムはありません")}
                </>
              ) : null}
            </React.Fragment>
          ))}
          {!tasks && words("なし")}
          {devin
            ? !shellsKnown && words(unreported)
            : workProblem
              ? words(workProblem)
              : null}
        </>
      ),
    },
    {
      id: "outputs",
      title: "成果物",
      summary: outputs.length,
      rows: () => (
        <>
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
              words((activity && missing) || !online ? "なし" : "読み込み中…")}
          {activity?.truncated && words("直近の履歴のみを対象にしています")}
        </>
      ),
    },
    {
      id: "connections",
      title: "接続",
      summary: links?.github.accounts.find((a) => a.active && a.valid)?.name ?? "",
      rows: () => {
        const link = (
          key: string,
          icon: string,
          label: string,
          detail: string,
          state?: "good" | "bad",
        ) => (
          <Row
            key={key}
            colors={c}
            size={size}
            icon={
              <Icon
                name={icon}
                size={ICON}
                color={
                  state === "good"
                    ? c.statusSuccess
                    : state === "bad"
                      ? c.statusDanger
                      : c.foregroundMuted
                }
              />
            }
            label={label}
            lines={3}
            detail={detail}
            detailColor={state === "bad" ? c.statusDanger : undefined}
            accessibilityLabel={"接続 " + label + " " + detail}
          />
        );
        return (
          <>
            {links ? (
              <>
                {links.github.accounts.map((a) =>
                  link(
                    "gh-" + a.host + a.name,
                    "User",
                    a.name + (a.host === "github.com" ? "" : "（" + a.host + "）"),
                    "gh CLI · " +
                      (!a.valid
                        ? "ログイン無効"
                        : a.active
                          ? "ログイン中"
                          : "ログイン済み（未使用）"),
                    a.valid ? (a.active ? "good" : undefined) : "bad",
                  ),
                )}
                {!links.github.accounts.length &&
                  link(
                    "gh",
                    "User",
                    "GitHub アカウント",
                    "gh CLI · " + (links.github.state === "none" ? "未ログイン" : "不明"),
                  )}
                {links.git.remotes.map((r) =>
                  link("git-" + r.name, "GitBranch", r.address, "Git · " + r.name),
                )}
                {link(
                  "branch",
                  "GitBranch",
                  links.git.state === "ok"
                    ? links.git.branch || "ブランチなし（detached）"
                    : "Git リポジトリ",
                  links.git.state === "ok"
                    ? "ブランチ"
                    : links.git.state === "none"
                      ? "なし"
                      : "不明",
                )}
              </>
            ) : null}
            {context?.databases.map((d) =>
              link(
                "db-" + d.name,
                "Database",
                d.name + " · " + (d.address || "接続先は不明"),
                "DB（MCP）· " + mcpWords[d.state],
                d.state === "connected" ? "good" : d.state === "failed" ? "bad" : undefined,
              ),
            )}
            {linksProblem
              ? words(linksProblem)
              : !links && words(online ? "読み込み中…" : "なし")}
            {devin && context && !context.databases.length
              ? words("DB 用の MCP は設定されていません")
              : null}
          </>
        );
      },
    },
  ];
  if (devin)
    sections.push(
      {
        id: "rules",
        title: "ルール",
        summary: context?.rules.length ?? "",
        rows: () => (
          <>
            {context?.rules.map((r) => (
              <Row
                key={r.path + r.name}
                colors={c}
                size={size}
                icon={<Icon icon={fileIcon(fileName(r.path))} size={ICON} />}
                label={fileName(r.path) || r.name}
                detail={[r.source, r.when === "always-on" ? "常時" : r.when]
                  .filter(Boolean)
                  .join(" · ")}
                accessibilityLabel={"ルールを開く " + r.path}
                onPress={() => openFile(r.path)}
              />
            ))}
            {contextState}
            {context && !context.rules.length ? words("なし") : null}
          </>
        ),
      },
      {
        id: "skills",
        title: "スキル",
        summary: context?.skills.length ?? "",
        rows: () => (
          <>
            {usedFirst(context?.skills ?? [], usedSkills).map((s) => (
              <React.Fragment key={s.name}>
                <Row
                  colors={c}
                  size={size}
                  icon={
                    <Icon
                      name="Sparkles"
                      size={ICON}
                      color={usedSkills.has(s.name) ? c.accent : c.foregroundMuted}
                    />
                  }
                  label={s.name}
                  detail={uses(usedSkills.get(s.name))}
                  accessibilityLabel={"スキルの説明を切替 " + s.name}
                  onPress={() => setOpenSkill(openSkill === s.name ? "" : s.name)}
                />
                {openSkill === s.name
                  ? words(
                      s.description +
                        (s.sources.length ? `（${s.sources.join("、")}）` : ""),
                    )
                  : null}
              </React.Fragment>
            ))}
            {contextState}
            {context && !context.skills.length ? words("なし") : null}
          </>
        ),
      },
      {
        id: "mcp",
        title: "MCP",
        summary: !context ? (
          ""
        ) : context.open ? (
          <Text style={failed ? { color: c.statusDanger } : undefined}>
            {`接続 ${mcp.filter((s) => s.state === "connected").length}/${mcp.length}`}
          </Text>
        ) : (
          mcp.length
        ),
        rows: () => (
          <>
            {servers.map((s) => (
              <Row
                key={s.name}
                colors={c}
                size={size}
                icon={
                  <Icon
                    name="Plug"
                    size={ICON}
                    color={
                      s.state === "failed"
                        ? c.statusDanger
                        : s.state === "connected"
                          ? c.statusSuccess
                          : c.foregroundMuted
                    }
                  />
                }
                label={s.name}
                detail={[uses(usedServers.get(s.name)), mcpWords[s.state]]
                  .filter(Boolean)
                  .join(" · ")}
                detailColor={s.state === "failed" ? c.statusDanger : undefined}
              />
            ))}
            {contextState}
            {context && !mcp.length ? words("なし") : null}
            {context && !context.open
              ? words(
                  context.open === null
                    ? "接続状態を確認できないため、設定だけを表示しています"
                    : "Devin が起動していないため、設定だけを表示しています",
                )
              : null}
          </>
        ),
      },
    );

  // Heights. While a divider moves they live here; they are saved once it is released.
  const [panelHeight, setPanelHeight] = useState(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [rowHeights, setRowHeights] = useState<Record<string, number>>({});
  const [dragged, setDragged] = useState<Record<string, number> | null>(null);
  const shares = dragged ?? view.shares;
  const open = sections.filter((s) => view[`${s.id}Open`]);
  const area =
    panelHeight -
    headerHeight * (sections.length - open.length) -
    // A divider below each open section but the last, a line below every other one.
    Math.max(0, open.length - 1) * DIVIDER -
    (sections.length - 1 - Math.max(0, open.length - 1));
  const heights = sectionHeights(
    open.map((s) => ({
      id: s.id,
      natural: headerHeight + (rowHeights[s.id] ?? 0),
      share: shares[s.id],
    })),
    area,
    "outputs",
  );
  const start = useRef(heights);
  const moved = useRef<Record<string, number> | null>(null);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={"実行フォルダをコピー " + (cwd || "不明")}
        disabled={!cwd}
        onPress={() => void copyFolder()}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: GAP,
          paddingHorizontal: EDGE,
          paddingTop: HEADER_PAD,
          flexShrink: 0,
        }}
      >
        <Icon name="Folder" size={ICON} color={c.accent} />
        <Text
          numberOfLines={3}
          style={{ flex: 1, minWidth: 0, color: c.foreground, fontSize: size.sm }}
        >
          {cwd || "実行フォルダは不明です"}
        </Text>
        {copied ? <Text style={muted}>コピーしました</Text> : null}
      </Pressable>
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
          provider={iconProvider(agent.provider)}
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
        style={{ flex: 1, minHeight: 0, overflow: "hidden" }}
        onLayout={(e) => setPanelHeight(e.nativeEvent.layout.height)}
      >
        {sections.map((s, i) => {
          const isOpen = view[`${s.id}Open`];
          const below = isOpen ? open[open.indexOf(s) + 1] : undefined;
          return (
            <React.Fragment key={s.id}>
              <View
                style={
                  isOpen
                    ? { height: heights[s.id], flexShrink: 0 }
                    : { flexShrink: 0 }
                }
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={s.title + "の展開切替"}
                  accessibilityState={{ expanded: isOpen }}
                  onPress={() => onView({ [`${s.id}Open`]: !isOpen })}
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
                      transform: [{ rotate: isOpen ? "90deg" : "0deg" }],
                    }}
                  >
                    <Icon name="ChevronRight" size={ICON} color={c.foregroundMuted} />
                  </View>
                  <Text style={{ color: c.foreground, fontSize: size.base }}>
                    {s.title}
                  </Text>
                  <Text numberOfLines={1} style={{ ...muted, flex: 1 }}>
                    {s.summary}
                  </Text>
                </Pressable>
                {isOpen && (
                  <ScrollView
                    style={{ flex: 1, minHeight: 0 }}
                    onContentSizeChange={(_, height) =>
                      setRowHeights((old) =>
                        old[s.id] === height ? old : { ...old, [s.id]: height },
                      )
                    }
                  >
                    {s.rows()}
                  </ScrollView>
                )}
              </View>
              {below ? (
                <Divider
                  colors={c}
                  onStart={() => {
                    start.current = heights;
                    moved.current = null;
                  }}
                  onMove={(dy) => {
                    moved.current = resize(start.current, area, s.id, below.id, dy);
                    setDragged(moved.current);
                  }}
                  onEnd={() => {
                    if (moved.current)
                      onView({ shares: { ...view.shares, ...moved.current } });
                    setDragged(null);
                  }}
                  onCancel={() => setDragged(null)}
                />
              ) : i < sections.length - 1 ? (
                <View style={{ height: 1, backgroundColor: c.border, flexShrink: 0 }} />
              ) : null}
            </React.Fragment>
          );
        })}
      </View>
    </View>
  );
}
