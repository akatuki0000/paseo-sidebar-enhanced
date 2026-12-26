import { copyText, ProviderIcon } from "@getpaseo/plugin/client/ui";
import {
  prepareNativeFork,
  previewNativeFork,
  executeNativeFork,
  type NativeForkSource,
  type NativeForkTarget,
} from "./shared/native-fork.ts";
import { protection, protectionHost } from "./shared/protection.ts";
import { childCreated } from "./shared/children.ts";
import {
  quotaChanged,
  quotaText,
  refreshQuota,
  type Quota,
} from "./shared/quota.ts";
import {
  readConversation,
  exportText,
  downloadText,
} from "./client/history.ts";
import {
  previewLifecycle,
  executeLifecycle,
  renameSession,
  type LifecyclePlan,
  type LifecycleRequest,
} from "./shared/lifecycle.ts";
import {
  prepareChild,
  createChild,
  applyAgentProfile,
  DEFAULT_INLINE_PROVIDERS,
  profileInstructionBlock,
  insertProfileInstructions,
  type AgentProfile,
  type ChildPlan,
} from "./client/operations.ts";
import { preview as checkSelection } from "./client/policy.ts";
import { createTabs, type Tabs } from "./client/tabs.ts";
import { ActivityPanel, type ActivityView } from "./client/activity-panel.tsx";
import React, {
  useMemo,
  useState,
  useLayoutEffect,
  useEffect,
  useSyncExternalStore,
} from "react";
import {
  Text,
  View,
  FlatList,
  Pressable,
  TextInput,
  ScrollView,
} from "react-native";
import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import {
  getPaseoClient,
  useRpc,
  useSubscription,
  useWorkspaceLayout,
  useActionScope,
  useAgent,
  useAgents,
  useWorkspaces,
  useProjects,
  useHosts,
  useSettings,
  useComposer,
  type PluginSidebarViewProps,
  type PluginSurfaceProps,
  type PluginClientContext,
  type PluginComposerItemProps,
  type PluginLayoutTab,
  type PluginWorkspaceLayout,
  type PluginWorkspacePanelProps,
} from "@getpaseo/plugin/client";
import { cycle, family, toggleOne, type Selection } from "./client/selection.ts";
import { tree, key, flatten, type Row } from "./client/tree.ts";
import {
  devinAnnotations,
  isDabProvider,
  iconProvider,
  isDevinProvider,
  summarizeParent,
} from "./shared/devin.ts";
import { agentGroup, workspaceGroup, adapt, status } from "./client/adapter.ts";
const schema = z.object({
  pins: z.array(z.string()).default([]),
  closed: z.array(z.string()).default([]),
  locks: z.array(z.string()).default([]),
  workspace: z.boolean().default(false),
  large: z.boolean().default(false),
  autoOpen: z.boolean().default(false),
  badges: z.boolean().default(false),
  showStateText: z.boolean().default(true),
  syncTabOrder: z.boolean().default(false),
  byActivity: z.boolean().default(true),
  indent: z.number().min(8).max(24).default(12),
  aliases: z.record(z.string(), z.string()).default({}),
  groups: z.record(z.string(), z.string()).default({}),
  order: z.array(z.string()).default([]),
  folders: z.record(z.string(), z.string()).default({}),
  parents: z.record(z.string(), z.string()).default({}),
  // Providers without a system-prompt field: profile instructions go into the first message.
  inlineProviders: z.array(z.string()).default(DEFAULT_INLINE_PROVIDERS),
});
const prefs = defineSettings({
  id: "tree",
  scope: "device",
  version: 1,
  schema,
});
const activityPrefs = defineSettings({
  id: "activity",
  scope: "device",
  version: 1,
  schema: z.object({
    tasksOpen: z.boolean().default(true),
    outputsOpen: z.boolean().default(true),
    connectionsOpen: z.boolean().default(true),
    changesOpen: z.boolean().default(false),
    rulesOpen: z.boolean().default(false),
    skillsOpen: z.boolean().default(false),
    mcpOpen: z.boolean().default(false),
    // Share of the open sections' room each one takes, once the user resized it.
    shares: z.record(z.string(), z.number().min(0).max(1)).default({}),
  }),
});
const visibility = defineSettings({
  id: "visibility",
  scope: "device",
  version: 1,
  schema: z.object({
    entries: z
      .array(
        z.object({
          host: z.string(),
          agent: z.string(),
          workspace: z.string(),
          tab: z.string(),
          pane: z.string(),
        }),
      )
      .default([]),
  }),
});
class BlockedError extends Error {
  constructor(
    message: string,
    public tabIds: string[] = [],
    public workspace?: string,
  ) {
    super(message);
  }
}
const toggle = (list: string[], id: string) =>
  list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
type ControlColors = PluginSurfaceProps["theme"]["colors"];

function controlColors(c: ControlColors) {
  // Blend solid colors so controls remain distinct on surface0, surface1 and surface2.
  const blend = (base: string, ink: string, amount: number) => {
    if (!/^#[0-9a-f]{6}$/i.test(base) || !/^#[0-9a-f]{6}$/i.test(ink))
      return c.surface2;
    const channels = [1, 3, 5].map((start) => {
      const from = parseInt(base.slice(start, start + 2), 16);
      const to = parseInt(ink.slice(start, start + 2), 16);
      return Math.round(from + (to - from) * amount).toString(16).padStart(2, "0");
    });
    return "#" + channels.join("");
  };
  const luminance = (hex: string) => {
    if (!/^#[0-9a-f]{6}$/i.test(hex)) return NaN;
    const channels = [1, 3, 5].map((start) => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    });
    return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  };
  // Preserve each state hue, adjusting it toward theme text only as far as needed.
  const stateText = (color: string, background: string) => {
    const base = luminance(background);
    if (!Number.isFinite(base) || !Number.isFinite(luminance(color))) return c.foreground;
    for (let step = 0; step <= 10; step++) {
      const candidate = blend(color, c.foreground, step / 10);
      const value = luminance(candidate);
      if ((Math.max(base, value) + 0.05) / (Math.min(base, value) + 0.05) >= 4.5)
        return candidate;
    }
    return c.foreground;
  };
  return {
    stateText,
    button: blend(c.surface0, c.foreground, 0.16),
    field: blend(c.surface0, c.foreground, 0.08),
    selected: blend(c.surface0, c.accent, 0.25),
    folder: blend(blend(c.surface0, c.foreground, 0.10), c.accent, 0.30),
    panel: blend(blend(c.surface0, c.foreground, 0.10), c.accent, 0.20),
    border: c.foregroundMuted,
  };
}

function Sidebar({
  theme: { colors: c },
  navigation,
  active,
  tabs,
  client,
}: PluginSidebarViewProps & { tabs?: Tabs; client?: PluginClientContext }) {
  const agents = useAgents({ groupBy: agentGroup }),
    spaces = useWorkspaces({ groupBy: workspaceGroup }),
    hosts = useHosts();
  const settings = useSettings(prefs);
  const settingsRef = React.useRef(settings);
  settingsRef.current = settings;
  const protectionSettings = useSettings(protection);
  const identifyHost = useRpc(protectionHost);
  const [protectionHostId, setProtectionHostId] = useState("");
  useEffect(() => {
    let live = true;
    void identifyHost({})
      .then((x) => {
        if (live) setProtectionHostId(x.host);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [identifyHost]);
  const s = settings.status === "ready" ? settings.values : schema.parse({});
  const save = (change: Partial<typeof s>) => {
    if (settings.status === "ready" && !settings.saving)
      void settings.save({ ...s, ...change }, settings.revision);
  };
  const [error, setError] = useState("");
  const [noteOk, setNoteOk] = useState(false);
  const noteTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  // report(text) shows an error; report(text, true) shows a result that succeeded.
  const report = (text: string, ok = false) => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
    setError(text);
    setNoteOk(ok);
    if (text && ok) noteTimer.current = setTimeout(() => setError(""), 8000);
  };
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [globalHistoryOpen, setGlobalHistoryOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState("");
  const [globalMatches, setGlobalMatches] = useState<
    { key: string; title: string; preview: string; count: number }[]
  >([]);
  const [alias, setAlias] = useState("");
  const [groupName, setGroupName] = useState("");
  const [history, setHistory] = useState<Awaited<
    ReturnType<typeof readConversation>
  > | null>(null);
  const [bodyQuery, setBodyQuery] = useState("");
  const [batch, setBatch] = useState<
    { request: LifecycleRequest; plan: LifecyclePlan }[]
  >([]);
  const [batchText, setBatchText] = useState("");
  const [batchOutput, setBatchOutput] = useState<string[]>([]);
  const autoSeen = React.useRef(new Set<string>());
  const autoWindow = React.useRef<number[]>([]);
  useSubscription(childCreated, {}, (event) => {
    const id = key(event.host, event.id);
    if (autoSeen.current.has(id)) return;
    autoSeen.current.add(id);
    if (
      !s.autoOpen ||
      !client ||
      active.workspace?.hostId !== event.host ||
      active.workspace.id !== event.workspace ||
      tabs?.hidden.has(id)
    )
      return;
    try {
      const now = Date.now();
      autoWindow.current = autoWindow.current.filter((t) => now - t < 60000);
      if (autoWindow.current.length >= 10) {
        report(
          "サブエージェントの自動タブ上限です。残りは一覧から開いてください",
        );
        return;
      }
      autoWindow.current.push(now);
      const layout = client.workspaceLayout(event.workspace);
      if (
        !layout
          .get()
          .tabs.some(
            (t) => t.panelId === "paseo/agent" && t.params.agentId === event.id,
          )
      )
        layout.open(
          { panelId: "paseo/agent", params: { agentId: event.id } },
          { intent: "background" },
        );
    } catch {
      report("新規サブエージェントは一覧から開いてください");
    }
  });
  const requestPreview = useRpc(previewLifecycle);
  const renameOnHost = useRpc(renameSession);
  const forkPrepare = useRpc(prepareNativeFork),
    forkPreview = useRpc(previewNativeFork),
    forkExecute = useRpc(executeNativeFork);
  const [forkSource, setForkSource] = useState<{
    source: NativeForkSource;
    parentNativeId: string;
    command: string;
    cwd: string;
    title: string;
  } | null>(null);
  const [forkId, setForkId] = useState("");
  const [forkConfirmed, setForkConfirmed] = useState(false);
  const [forkPlan, setForkPlan] = useState<{
    request: NativeForkTarget;
    token: string;
    expires: number;
  } | null>(null);
  const [forkText, setForkText] = useState("");
  const requestExecute = useRpc(executeLifecycle);
  const [archived, setArchived] = useState<import("./client/tree.ts").Item[]>(
    [],
  );
  const [archiveVisible, setArchiveVisible] = useState(false);
  const [lifecyclePlan, setLifecyclePlan] = useState<{
    request: LifecycleRequest;
    plan: LifecyclePlan;
  } | null>(null);
  const [confirmation, setConfirmation] = useState("");
  async function loadArchived() {
    const result: import("./client/tree.ts").Item[] = [];
    try {
      for (const h of hosts.filter((h) => h.status === "online")) {
        const api = getPaseoClient(h.serverId);
        let cursor: string | undefined;
        const seen = new Set<string>();
        do {
          const page = await api.agents.list({
            filter: {
              archivedOnly: true,
              includeArchived: true,
              includeBackground: true,
            },
            includeBackground: true,
            page: { limit: 200, cursor },
          });
          for (const { agent: a, project } of page.entries) {
            if (!a.archivedAt || !a.workspaceId || seen.has(a.id)) continue;
            seen.add(a.id);
            result.push({
              host: h.serverId,
              id: a.id,
              workspace: a.workspaceId,
              project: project.projectKey,
              projectName: project.projectName,
              branch: project.workspaceName ?? undefined,
              parent: a.labels["paseo.parent-agent-id"] ?? null,
              title: a.title ?? a.id,
              state: "ARCHIVED",
              archived: true,
              helper: a.background,
              info: a.provider + " · " + (a.model ?? ""),
            });
          }
          const next = page.pageInfo.nextCursor ?? undefined;
          if (page.pageInfo.hasMore && (!next || next === cursor))
            throw Error("一覧が不完全です");
          cursor = page.pageInfo.hasMore ? next : undefined;
        } while (cursor);
      }
      setArchived(result);
      setArchiveVisible(true);
    } catch (e) {
      report("保管一覧の取得に失敗しました");
    }
  }
  const [blocked, setBlocked] = useState<{
    message: string;
    tabIds: string[];
    workspace?: string;
  } | null>(null);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [menuPage, setMenuPage] = useState<
    | "menu"
    | "details"
    | "child"
    | "delete"
    | "archive"
    | "history"
    | "rename"
    | "fork"
    | "folder"
    | "parent"
  >("menu");
  const [newFolder, setNewFolder] = useState("");
  const [parentQuery, setParentQuery] = useState("");
  const [plan, setPlan] = useState<ChildPlan | null>(null);
  const [profileMode, setProfileMode] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const choiceRequest = React.useRef(0);
  const [childTitle, setChildTitle] = useState("");
  const [childPrompt, setChildPrompt] = useState("");
  // Devin child session: the parent's summary that is attached to the first message.
  const [devinSummary, setDevinSummary] = useState("");
  // Set once the user has been told the summary is empty; a second press creates without it.
  const [noSummaryOk, setNoSummaryOk] = useState(false);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const askSummary = useRpc(summarizeParent);
  const [busy, setBusy] = useState(false);
  const operationRef = React.useRef(false);
  const requestRef = React.useRef("");
  const retainedRequest = React.useRef(false);
  function closeMenu() {
    if (operationRef.current) return;
    summaryToken.current++;
    choiceRequest.current++;
    setProfileLoading(false);
    inspect("");
    setMenuPage("menu");
    setPlan(null);
  }
  const [search, find] = useState(""),
    [filter, show] = useState(""),
    [detail, inspect] = useState(""),
    [selected, select] = useState<string[]>([]),
    [review, preview] = useState(false);
  const online = useMemo(
    () =>
      new Set(
        hosts.filter((h) => h.status === "online").map((h) => h.serverId),
      ),
    [hosts],
  );
  const revision = useSyncExternalStore(
    tabs?.subscribe ?? (() => () => {}),
    tabs?.version ?? (() => 0),
  );
  useLayoutEffect(() => {
    tabs?.attach(active.workspace);
  }, [tabs, active.workspace]);
  const items = useMemo(
    () =>
      adapt(agents, spaces, online).map((a) => ({
        ...a,
        hidden: tabs?.hidden.has(key(a.host, a.id)) ?? false,
      })),
    [agents, spaces, online, revision, tabs],
  );
  const projectRefs = useProjects();
  const refs = useMemo(
    () =>
      new Map(
        agents.flatMap((g) =>
          g.items.map((r) => [key(r.hostId, r.id), r] as const),
        ),
      ),
    [agents],
  );
  const activeTabs = useWorkspaceLayout(
    active.workspace?.hostId === protectionHostId ? active.workspace.id : "",
    (state) => state.tabs,
  );
  // Sessions whose tab is shown in a pane of the active workspace's window right now.
  const shownTabs = useWorkspaceLayout(
    active.workspace?.hostId === protectionHostId ? active.workspace.id : "",
    (state) =>
      state.tabs
        .filter(
          (t) =>
            t.panelId === "paseo/agent" &&
            state.panes.some((p) => p.activeTabId === t.id),
        )
        .map((t) => String(t.params.agentId))
        .join("\n"),
  );
  const shownKeys = useMemo(
    () =>
      new Set(
        active.workspace && shownTabs
          ? shownTabs.split("\n").map((id) => key(active.workspace!.hostId, id))
          : [],
      ),
    [shownTabs, active.workspace],
  );
  const tabOrder = useMemo(
    () =>
      s.syncTabOrder && active.workspace
        ? activeTabs
            .filter((t) => t.panelId === "paseo/agent")
            .map((t) => key(active.workspace!.hostId, t.params.agentId))
        : [],
    [activeTabs, active.workspace, s.syncTabOrder],
  );
  // Devin Desktop's own folders and fork parents, read once per change of the session set.
  const loadDevin = useRpc(devinAnnotations);
  // What is left of the Devin quota; the server sends it again after each Devin turn.
  const [quota, setQuota] = useState<Quota | null>(null);
  const [quotaBusy, setQuotaBusy] = useState(false);
  const readQuota = useRpc(refreshQuota);
  useSubscription(quotaChanged, {}, setQuota);
  async function reloadQuota() {
    if (quotaBusy) return;
    setQuotaBusy(true);
    try {
      const next = await readQuota({});
      setQuota(next);
      if (!next.live) report("Devin 残量: " + (next.reason ?? "取得できません"));
    } catch {
      report("Devin 残量を取得できませんでした");
    } finally {
      setQuotaBusy(false);
    }
  }
  type DevinState = {
    available: boolean;
    reason?: string;
    annotations: Record<
      string,
      { folder: string | null; parent: string | null }
    >;
    natives: Record<string, string>;
  };
  const [devin, setDevin] = useState<DevinState | null>(null);
  const [devinBusy, setDevinBusy] = useState(false);
  const devinIds = useMemo(
    () =>
      [...items, ...archived]
        .filter(
          (a) =>
            a.host === protectionHostId &&
            isDevinProvider(a.provider) &&
            /^[0-9a-f-]{36}$/i.test(a.id),
        )
        .map((a) => a.id)
        .sort()
        .filter((id, i, all) => all.indexOf(id) === i),
    [items, archived, protectionHostId],
  );
  const devinKey = devinIds.join(",");
  const refreshDevin = React.useCallback(async () => {
    if (!protectionHostId || !devinIds.length) return;
    setDevinBusy(true);
    try {
      setDevin(await loadDevin({ agents: devinIds }));
    } catch (e) {
      setDevin({
        available: false,
        reason: e instanceof Error ? e.message : "読み込みに失敗しました",
        annotations: {},
        natives: {},
      });
    } finally {
      setDevinBusy(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDevin, protectionHostId, devinKey]);
  useEffect(() => {
    const t = setTimeout(() => void refreshDevin(), 1500);
    return () => clearTimeout(t);
  }, [refreshDevin]);
  const devinMaps = useMemo(() => {
    const folders: Record<string, string> = {},
      parents: Record<string, string> = {};
    if (!devin?.available) return { folders, parents };
    const byNative = new Map(
      Object.entries(devin.natives).map(([id, n]) => [n, id] as const),
    );
    const paseoParent = new Map(
      [...items, ...archived].map((a) => [a.id, a.parent] as const),
    );
    for (const [id, native] of Object.entries(devin.natives)) {
      const note = devin.annotations[native];
      if (!note) continue;
      const k = key(protectionHostId, id);
      if (note.folder) folders[k] = note.folder;
      const up = note.parent ? byNative.get(note.parent) : undefined;
      // A sub-agent keeps the parent Paseo reports; Devin's parent fills the rest.
      if (up && up !== id && !paseoParent.get(id))
        parents[k] = key(protectionHostId, up);
    }
    return { folders, parents };
  }, [devin, items, archived, protectionHostId]);
  const allFolders = useMemo(
    () => ({ ...devinMaps.folders, ...s.folders }),
    [devinMaps, s.folders],
  );
  const allParents = useMemo(
    () => ({ ...devinMaps.parents, ...s.parents }),
    [devinMaps, s.parents],
  );
  const { rows, nodes, roots } = useMemo(
    () =>
      tree(
        archiveVisible
          ? [
              ...items,
              ...archived.filter(
                (a) => !items.some((b) => b.host === a.host && b.id === a.id),
              ),
            ]
          : items,
        s.pins,
        s.workspace,
        search,
        filter,
        s.aliases,
        s.groups,
        // By-activity order ignores the saved manual order; tab order (when synced) still leads.
        s.byActivity
          ? tabOrder
          : [...tabOrder, ...s.order.filter((k) => !tabOrder.includes(k))],
        allFolders,
        allParents,
        s.byActivity,
      ),
    [
      items,
      s.pins,
      s.workspace,
      search,
      filter,
      archiveVisible,
      archived,
      s.aliases,
      s.groups,
      s.order,
      tabOrder,
      allFolders,
      allParents,
      s.byActivity,
    ],
  );
  const current = active.agent ? key(active.agent.hostId, active.agent.id) : "";
  const choiceAnchor = React.useRef<string | null>(null);
  const closed = new Set(search || filter ? [] : s.closed);
  for (let p = rows.get(current)?.parent; p; p = p.parent) closed.delete(p.key);
  const data = flatten(roots, closed),
    visible = new Set(data.map((r) => r.key));
  const checks = new Map(
    (review
      ? checkSelection(
          items,
          selected,
          visible,
          new Set([...s.pins, ...s.locks]),
        )
      : []
    ).map((r) => [r.id, r.reasons.join(" / ")]),
  );
  // Parents in the middle of their checkbox steps; see cycle().
  const stepped = React.useRef<string[]>([]);
  const change = (step: (row: Row, now: Selection) => Selection, row: Row) => {
    const next = step(row, { selected, stepped: stepped.current });
    stepped.current = next.stepped;
    select(next.selected);
  };
  // Checks a row and those under it. Folded ones are opened, so every checked row is in sight.
  const check = (row: Row) => {
    change(cycle, row);
    const under = new Set(family(row));
    if (!search && !filter && s.closed.some((k) => under.has(k)))
      save({ closed: s.closed.filter((k) => !under.has(k)) });
  };
  const line = { flexDirection: "row", alignItems: "center" } as const;
  // Design tokens (alpha.8): one place for type scale, spacing and surfaces.
  const ink = {
    body: s.large ? 15 : 13.5,
    small: s.large ? 12.5 : 11.5,
    tiny: s.large ? 11.5 : 10.5,
    title: s.large ? 15 : 14,
  };
  const label = { color: c.foreground, fontSize: ink.body };
  const hint = { color: c.foregroundMuted, fontSize: ink.small };
  const controls = controlColors(c);
  const panelHint = {
    ...hint,
    color: controls.stateText(c.foregroundMuted, controls.panel),
  };
  const panelWarning = controls.stateText(c.statusWarning, controls.panel);
  const field = {
    backgroundColor: controls.field,
    borderWidth: 1.5,
    borderColor: controls.border,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
  } as const;
  const smallButton = {
    backgroundColor: controls.button,
    borderWidth: 1,
    borderColor: controls.border,
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    marginHorizontal: 1,
  } as const;
  const rowControl = {
    ...smallButton,
    width: s.large ? 20 : 16,
    height: s.large ? 23 : 19,
    paddingHorizontal: 0,
    paddingVertical: 0,
    marginHorizontal: 0,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  const checkbox = {
    width: s.large ? 22 : 19,
    height: s.large ? 24 : 21,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  const card = {
    backgroundColor: c.surface1,
    borderWidth: 1,
    borderColor: c.surface2,
    borderRadius: 8,
    padding: 8,
    marginVertical: 4,
  } as const;
  // Small uppercase-style caption that names a group of controls.
  const caption = (text: string) => (
    <Text
      key={"caption-" + text}
      style={{
        color: c.foregroundMuted,
        fontSize: ink.tiny,
        fontWeight: "700",
        letterSpacing: 0.8,
        marginTop: 6,
        marginBottom: 2,
        paddingHorizontal: 2,
      }}
    >
      {text}
    </Text>
  );
  const button = (
    name: string,
    action: () => void,
    on = false,
    hintText = name,
    disabled = false,
    tone: "chip" | "danger" | "primary" = "chip",
  ) => {
    const glyph = [...name].length <= 2;
    const danger = tone === "danger";
    const primary = tone === "primary";
    return (
      <Pressable
        key={hintText}
        accessibilityRole="button"
        accessibilityLabel={hintText}
        disabled={disabled}
        onPress={action}
        style={{
          paddingHorizontal: glyph ? 4 : 9,
          paddingVertical: glyph ? 2 : 5,
          margin: glyph ? 1 : 2,
          opacity: disabled ? 0.65 : 1,
          backgroundColor: primary ? c.accent : on ? controls.selected : controls.button,
          borderWidth: 1,
          borderColor: primary
            ? c.accent
            : danger
              ? c.statusDanger
              : on
                ? c.accent
                : controls.border,
          borderRadius: 6,
        }}
      >
        <Text
          style={{
            ...label,
            fontWeight: on || primary ? "700" : "500",
            color: primary
              ? c.accentForeground ?? c.surface0
              : danger
                ? c.statusDanger
                : c.foreground,
          }}
        >
          {name}
        </Text>
      </Pressable>
    );
  };
  // Compact status and tool buttons share the neutral control surface.
  const chip = (
    name: string,
    action: () => void,
    on: boolean,
    tint: string,
    hintText = name,
    dim = false,
    colored = false,
  ) => (
    <Pressable
      key={hintText}
      accessibilityRole="button"
      accessibilityLabel={hintText}
      onPress={action}
      style={{
        paddingHorizontal: 7,
        paddingVertical: 2,
        margin: 2,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: on ? tint : controls.border,
        backgroundColor: on ? controls.selected : controls.button,
        opacity: dim && !on && !colored ? 0.75 : 1,
      }}
    >
      <Text
        style={{
          fontSize: ink.tiny,
          fontWeight: "700",
          color: colored
            ? controls.stateText(tint, on ? controls.selected : controls.button)
            : c.foreground,
        }}
      >
        {name}
      </Text>
    </Pressable>
  );
  async function commitRename(row: Row) {
    if (operationRef.current || settings.status !== "ready" || settings.saving) return;
    const name = alias.trim();
    if (!row.item) {
      save({
        aliases: { ...s.aliases, [row.key]: name },
        groups: { ...s.groups, [row.key]: groupName.trim() },
      });
      closeMenu();
      return;
    }
    const item = row.item;
    if (!name) {
      // Clear an alias saved by an older plugin version; preserve Paseo's current title.
      save({ aliases: { ...s.aliases, [row.key]: "" } });
      closeMenu();
      return;
    }
    if (!online.has(item.host) || (row.warning && row.warning !== "親不明")) {
      report("セッションの接続・所属を確認できません");
      return;
    }
    operationRef.current = true;
    setBusy(true);
    report("");
    let completed = false;
    try {
      await renameOnHost({
        host: item.host,
        id: item.id,
        workspace: item.workspace,
        name,
      });
      // Older releases stored a device-local alias. Clear it only after the host accepts the rename.
      const latest = settingsRef.current;
      if (latest.status !== "ready" || latest.saving) {
        throw Error("Paseoの名前は更新済みです。表示名の設定を再確認してください");
      }
      if (latest.values.aliases[row.key]) {
        const aliases = { ...latest.values.aliases };
        delete aliases[row.key];
        if (!(await latest.save({ ...latest.values, aliases }, latest.revision))) {
          throw Error("Paseoの名前は更新済みです。端末の表示名を解除できませんでした");
        }
      }
      completed = true;
      report("セッション名を変更しました", true);
    } catch (e) {
      report(e instanceof Error ? e.message : "セッション名を変更できません");
    } finally {
      operationRef.current = false;
      setBusy(false);
      if (completed) closeMenu();
    }
  }
  const rootRef = React.useRef<unknown>(null);
  // Tooltip with the full name, shown after the pointer rests on a row for 1 s.
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(
    null,
  );
  const pointer = React.useRef({ x: 0, y: 0 });
  const tipTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  function hoverTip(r: Row | null) {
    if (tipTimer.current) clearTimeout(tipTimer.current);
    tipTimer.current = null;
    setTip(null);
    if (!r) return;
    tipTimer.current = setTimeout(() => {
      const rect = (
        rootRef.current as { getBoundingClientRect?: () => DOMRect } | null
      )?.getBoundingClientRect?.();
      setTip({
        text: r.name,
        x: pointer.current.x - (rect?.left ?? 0),
        y: pointer.current.y - (rect?.top ?? 0) + 18,
      });
    }, 1000);
  }
  const hoverTipRef = React.useRef(hoverTip);
  hoverTipRef.current = hoverTip;
  useEffect(() => {
    if (typeof document === "undefined") return;
    const move = (e: MouseEvent) => {
      pointer.current = { x: e.clientX, y: e.clientY };
    };
    const hide = () => hoverTipRef.current(null);
    document.addEventListener("mousemove", move, true);
    document.addEventListener("pointerdown", hide, true);
    document.addEventListener("keydown", hide, true);
    return () => {
      document.removeEventListener("mousemove", move, true);
      document.removeEventListener("pointerdown", hide, true);
      document.removeEventListener("keydown", hide, true);
      if (tipTimer.current) clearTimeout(tipTimer.current);
    };
  }, []);
  const [rootSize, setRootSize] = useState({ w: 320, h: 600 });
  const [menuH, setMenuH] = useState(440);
  const [renameAnchor, setRenameAnchor] = useState({ top: 90, bottom: 90 });
  const [renameH, setRenameH] = useState(140);
  function startRename(row: Row) {
    const root = rootRef.current as HTMLElement | null;
    const target =
      typeof document === "undefined"
        ? null
        : document.getElementById("sbe-row-" + encodeURIComponent(row.key));
    const rootRect = root?.getBoundingClientRect?.();
    const rowRect =
      rootRect && target && root?.contains?.(target)
        ? target.getBoundingClientRect()
        : null;
    const fallback = menuAt?.y ?? 90;
    setRenameAnchor(
      rowRect && rootRect
        ? { top: rowRect.top - rootRect.top, bottom: rowRect.bottom - rootRect.top }
        : { top: fallback, bottom: fallback },
    );
    setRenameH(row.item ? 140 : 190);
    setAlias(row.name);
    setGroupName(s.groups[row.key] ?? "");
    setMenuPage("rename");
  }
  // Prefer a panel directly below the row; flip above near the bottom of the sidebar.
  const renameTop = Math.max(
    4,
    Math.min(
      renameAnchor.bottom + 4 + renameH <= rootSize.h - 4
        ? renameAnchor.bottom + 4
        : renameAnchor.top - renameH - 4,
      rootSize.h - renameH - 4,
    ),
  );
  // Place the floating menu at a pointer position given in viewport coordinates.
  function showMenu(r: Row, at?: { clientX?: number; clientY?: number }) {
    if (operationRef.current) return;
    const rect = (
      rootRef.current as { getBoundingClientRect?: () => DOMRect } | null
    )?.getBoundingClientRect?.();
    setMenuAt(
      at && typeof at.clientX === "number" && typeof at.clientY === "number"
        ? {
            x: at.clientX - (rect?.left ?? 0),
            y: at.clientY - (rect?.top ?? 0),
          }
        : null,
    );
    setMenuPage("menu");
    setPlan(null);
    inspect(r.key);
  }
  const menuItem = (
    name: string,
    action: () => void,
    hintText = name,
    disabled = false,
    tone: "normal" | "danger" = "normal",
    on = false,
  ) => (
    <Pressable
      key={hintText}
      accessibilityRole="button"
      accessibilityLabel={hintText}
      disabled={disabled}
      onPress={action}
      style={(state) => ({
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 6,
        opacity: disabled ? 0.65 : 1,
        backgroundColor: (state as { hovered?: boolean }).hovered || on
          ? controls.selected
          : "transparent",
      })}
    >
      <Text
        style={{
          fontSize: ink.body,
          fontWeight: on ? "700" : "400",
          color:
            tone === "danger" ? c.statusDanger : c.foreground,
        }}
      >
        {name}
      </Text>
    </Pressable>
  );
  const menuRule = (k: string) => (
    <View
      key={k}
      style={{ height: 1, backgroundColor: c.surface2, marginVertical: 4 }}
    />
  );
  // Right-click anywhere on a row opens the same menu as the ⋯ button.
  const showMenuRef = React.useRef(showMenu);
  showMenuRef.current = showMenu;
  const rowsRef = React.useRef(rows);
  rowsRef.current = rows;
  useEffect(() => {
    if (typeof document === "undefined") return;
    const handler = (e: MouseEvent) => {
      const root = rootRef.current as HTMLElement | null;
      const target = e.target as HTMLElement | null;
      if (!root?.contains || !target || !root.contains(target)) return;
      if (target.closest("input, textarea")) return; // keep standard copy/paste
      const hit = target.closest("[id^='sbe-row-']");
      if (!hit) return;
      const row = rowsRef.current.get(
        decodeURIComponent(hit.id.slice("sbe-row-".length)),
      );
      if (!row) return;
      e.preventDefault();
      e.stopPropagation();
      showMenuRef.current(row, e);
    };
    document.addEventListener("contextmenu", handler, true);
    return () => document.removeEventListener("contextmenu", handler, true);
  }, []);
  function open(r: Row) {
    if (r.item?.archived) {
      void restoreView(r);
      return;
    }
    const ref = refs.get(r.key);
    if (
      ref &&
      r.item &&
      // A missing parent affects tree placement, not the child's existing conversation.
      (!r.warning || r.warning === "親不明") &&
      online.has(r.item.host)
    ) {
      try {
        navigation.openAgent(ref);
        tabs?.reveal(ref.hostId, ref.id);
        report("");
      } catch {
        report("対象を開けません。接続と一覧を確認してください");
      }
    } else showMenu(r);
  }
  const d = rows.get(detail);
  // Close the floating menu on a click or Escape anywhere outside it,
  // including outside the sidebar where the backdrop cannot reach.
  const menuOpen = !!d && !review && menuPage === "menu";
  const closeMenuRef = React.useRef(closeMenu);
  closeMenuRef.current = closeMenu;
  useEffect(() => {
    if (!menuOpen || typeof document === "undefined") return;
    const down = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.("#sbe-menu")) return;
      if (target?.closest?.('[aria-label^="詳細 "]')) return; // ⋯ toggles itself
      closeMenuRef.current();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenuRef.current();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", esc, true);
    };
  }, [menuOpen]);
  async function restoreView(row: Row) {
    if (!row.item || !client || !online.has(row.item.host)) return;
    try {
      const a = row.item;
      const record = (await getPaseoClient(a.host).agents.ref(a.id).refresh())
        ?.agent;
      if (
        !record?.archivedAt ||
        record.id !== a.id ||
        record.workspaceId !== a.workspace
      )
        throw Error("保管状態が変更されました");
      client.openScreen({
        screenId: "restore",
        params: { host: a.host, id: a.id, title: a.title },
      });
      report("本体のアーカイブ解除ボタンで復元してください");
      closeMenu();
    } catch (e) {
      report(e instanceof Error ? e.message : "保管セッションを開けません");
    }
  }
  async function searchBodies() {
    const query = globalQuery.trim().toLowerCase();
    if (!query || operationRef.current) return;
    const chosen = selected.length
      ? data.filter((r) => r.item && selected.includes(r.key))
      : data.filter((r) => r.item);
    if (selected.length && chosen.length !== selected.length) {
      report("表示外の選択を解除してください");
      return;
    }
    if (chosen.length > 10) {
      report("本文検索は10件まで。タイトル検索または選択で絞ってください");
      return;
    }
    operationRef.current = true;
    setBusy(true);
    setGlobalMatches([]);
    const results: typeof globalMatches = [];
    try {
      for (const row of chosen) {
        const a = row.item!;
        if (!online.has(a.host)) throw Error("切断中のホストがあります");
        const history = await readConversation(getPaseoClient(a.host), a.id);
        const matches = history.messages.filter((m) =>
          m.text.toLowerCase().includes(query),
        );
        if (matches.length)
          results.push({
            key: row.key,
            title: row.name,
            preview: matches[0].text.slice(0, 500),
            count: matches.length,
          });
      }
      setGlobalMatches(results);
      report("本文検索: " + results.length + " セッション");
    } catch (e) {
      setGlobalMatches(results);
      report("本文検索中断 " + (e instanceof Error ? e.message : ""));
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function startHistory(row: Row) {
    if (!row.item || !online.has(row.item.host) || operationRef.current) return;
    operationRef.current = true;
    setBusy(true);
    setMenuPage("history");
    setHistory(null);
    setBodyQuery("");
    try {
      setHistory(
        await readConversation(getPaseoClient(row.item.host), row.item.id),
      );
    } catch (e) {
      report(e instanceof Error ? e.message : "履歴取得に失敗しました");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function prepareBatch(operation: "archive" | "delete") {
    if (operationRef.current || !selected.length) return;
    if (selected.length > 10) {
      report(
        `一括操作は最大10件です（選択中 ${selected.length}件）。選択を減らしてください。`,
      );
      return;
    }
    operationRef.current = true;
    setBusy(true);
    setBatch([]);
    setBatchText("");
    setBatchOutput([]);
    try {
      const plans = [];
      // Children before their parents: ending a parent first could change a child under review.
      const depth = (id: string) => rows.get(id)?.depth ?? 0;
      for (const id of [...selected].sort((a, b) => depth(b) - depth(a))) {
        const r = rows.get(id);
        if (!r || !visible.has(id))
          throw Error("表示外の選択を解除してください");
        const request = lifecycleRequest(r, operation);
        plans.push({ request, plan: await requestPreview(request) });
      }
      setBatch(plans);
    } catch (e) {
      report(e instanceof Error ? e.message : "確認に失敗しました");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function runBatch() {
    if (
      operationRef.current ||
      !batch.length ||
      batchText !== batch[0].request.operation.toUpperCase()
    )
      return;
    operationRef.current = true;
    setBusy(true);
    const results: string[] = [];
    let completedCount = 0;
    try {
      for (const entry of batch) {
        const id = key(entry.request.host, entry.request.id),
          row = rows.get(id);
        if (!row || !visible.has(id) || !selected.includes(id))
          throw Error("選択が変化しました");
        const request = lifecycleRequest(row, entry.request.operation);
        await requestExecute({ ...request, token: entry.plan.token });
        results.push(entry.plan.title + " · 完了");
        completedCount++;
      }
    } catch (e) {
      results.push(
        "中断: " +
          (e instanceof Error ? e.message : "結果不明") +
          "。以降は未実行",
      );
    } finally {
      for (const entry of batch.slice(completedCount))
        results.push(entry.plan.title + " · 未完了");
      const allCompleted = completedCount === batch.length;
      setBatchOutput(allCompleted ? [] : results);
      setBatch([]);
      setBatchText("");
      setBusy(false);
      operationRef.current = false;
      if (allCompleted) {
        select([]);
        choiceAnchor.current = null;
        preview(false);
        closeMenu();
        report(
          `${batch[0].request.operation === "archive" ? "一括アーカイブ" : "一括完全削除"}が完了しました（${completedCount}件）`,
          true,
        );
      }
      if (archiveVisible) void loadArchived();
    }
  }
  function commitOrder(row: Row, ordered: string[]) {
    // The plugin SDK can neither place a tab at an index nor reorder within a pane, so
    // while tab-order sync is on the tabs decide the order of the rows that have one.
    if (s.syncTabOrder && ordered.some((k) => tabOrder.includes(k))) {
      report(
        "タブ順同期がONの間、タブのあるセッションの順序はタブ順に従います。タブをドラッグして並べ替えるか、同期をOFFにしてください。",
      );
      return;
    }
    if (s.byActivity && rows.get(row.key)?.item) {
      report(
        "セッションは最終実行の新しい順に並びます。手動で並べ替えるには、表示設定の「最終実行順」をOFFにしてください。",
      );
      return;
    }
    save({
      order: [...s.order.filter((k) => !ordered.includes(k)), ...ordered],
    });
  }
  function moveRow(row: Row, delta: number) {
    const peers = row.parent?.children ?? roots;
    const index = peers.findIndex((r) => r.key === row.key),
      to = index + delta;
    if (to < 0 || to >= peers.length) return;
    const ordered = peers.map((r) => r.key);
    [ordered[index], ordered[to]] = [ordered[to], ordered[index]];
    commitOrder(row, ordered);
  }
  // Drag and drop: drop a row onto a sibling to place it before that sibling.
  function dropRow(dragKey: string, targetKey: string) {
    const a = rows.get(dragKey),
      b = rows.get(targetKey);
    if (!a || !b || a === b || a.parent !== b.parent) return;
    const without = (a.parent?.children ?? roots)
      .map((r) => r.key)
      .filter((k) => k !== dragKey);
    without.splice(without.indexOf(targetKey), 0, dragKey);
    commitOrder(a, without);
  }
  const dropRowRef = React.useRef(dropRow);
  dropRowRef.current = dropRow;
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = rootRef.current as HTMLElement | null;
    if (!root?.querySelectorAll) return;
    for (const el of root.querySelectorAll<HTMLElement>("[id^='sbe-row-']"))
      el.draggable = true;
    let dragging = "";
    const keyOf = (e: Event) => {
      const hit = (e.target as HTMLElement | null)?.closest?.(
        "[id^='sbe-row-']",
      );
      return hit ? decodeURIComponent(hit.id.slice("sbe-row-".length)) : "";
    };
    const mark = (e: Event, on: boolean) => {
      const hit = (e.target as HTMLElement | null)?.closest?.(
        "[id^='sbe-row-']",
      ) as HTMLElement | null;
      if (hit) hit.style.boxShadow = on ? "inset 0 2px 0 0 currentColor" : "";
    };
    const start = (e: DragEvent) => {
      dragging = keyOf(e);
      if (dragging) {
        e.dataTransfer?.setData("text/plain", dragging);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      }
    };
    const over = (e: DragEvent) => {
      if (!dragging) return;
      const target = keyOf(e);
      const a = rowsRef.current.get(dragging),
        b = rowsRef.current.get(target);
      if (a && b && a !== b && a.parent === b.parent) {
        e.preventDefault();
        mark(e, true);
      }
    };
    const leave = (e: DragEvent) => mark(e, false);
    const drop = (e: DragEvent) => {
      mark(e, false);
      const target = keyOf(e);
      if (dragging && target) {
        e.preventDefault();
        dropRowRef.current(dragging, target);
      }
      dragging = "";
    };
    const end = () => {
      dragging = "";
    };
    // Rows mounted after the last render (list scrolling) become draggable on hover.
    const arm = (e: Event) => {
      const hit = (e.target as HTMLElement | null)?.closest?.(
        "[id^='sbe-row-']",
      ) as HTMLElement | null;
      if (hit) hit.draggable = true;
    };
    root.addEventListener("mouseover", arm);
    root.addEventListener("dragstart", start);
    root.addEventListener("dragover", over);
    root.addEventListener("dragleave", leave);
    root.addEventListener("drop", drop);
    root.addEventListener("dragend", end);
    return () => {
      root.removeEventListener("mouseover", arm);
      root.removeEventListener("dragstart", start);
      root.removeEventListener("dragover", over);
      root.removeEventListener("dragleave", leave);
      root.removeEventListener("drop", drop);
      root.removeEventListener("dragend", end);
    };
  });
  function lifecycleRequest(
    row: Row,
    operation: "archive" | "delete",
  ): LifecycleRequest {
    if (
      !row.item ||
      !client ||
      settings.status !== "ready" ||
      settings.saving ||
      !online.has(row.item.host)
    )
      throw Error("状態・保護設定が未確認です");
    const t = row.item;
    // Name the exact blocker; the server repeats these checks authoritatively.
    if (s.pins.includes(row.key) || s.locks.includes(row.key))
      throw new BlockedError(
        "ピン留めまたは端末保護中です。メニューで解除してください。",
      );
    // "親不明" only means the parent is not listed; the server still checks the parent.
    if (row.warning && row.warning !== "親不明")
      throw new BlockedError("対象が不明または競合しています: " + row.warning);
    return {
      host: t.host,
      id: t.id,
      workspace: t.workspace,
      operation,
      protected:
        s.pins.includes(row.key) ||
        s.locks.includes(row.key) ||
        (!!row.warning && row.warning !== "親不明"),
      open: false,
    };
  }
  async function startLifecycle(row: Row, operation: "archive" | "delete") {
    if (operationRef.current) return;
    setMenuPage(operation);
    setLifecyclePlan(null);
    setConfirmation("");
    report("");
    operationRef.current = true;
    setBusy(true);
    try {
      setBlocked(null);
      lifecycleRequest(row, operation); // pins and unknown targets stop here
      const request = lifecycleRequest(row, operation);
      const plan = await requestPreview(request);
      setLifecyclePlan({ request, plan });
    } catch (e) {
      if (e instanceof BlockedError) {
        setBlocked({
          message: e.message,
          tabIds: e.tabIds,
          workspace: e.workspace,
        });
        report("");
      } else report(e instanceof Error ? e.message : "操作できません");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function confirmLifecycle() {
    if (
      !lifecyclePlan ||
      !d ||
      operationRef.current ||
      confirmation !== lifecyclePlan.request.operation.toUpperCase()
    )
      return;
    operationRef.current = true;
    setBusy(true);
    try {
      const latest = lifecycleRequest(d, lifecyclePlan.request.operation);
      await requestExecute({ ...latest, token: lifecyclePlan.plan.token });
      report(
        latest.operation === "delete"
          ? "完全削除しました"
          : "アーカイブしました",
      );
      if (archiveVisible) await loadArchived();
      setLifecyclePlan(null);
      inspect("");
      setMenuPage("menu");
    } catch (e) {
      setLifecyclePlan(null);
      report(
        "操作を拒否、または結果不明。再送せず一覧を確認してください。 " +
          (e instanceof Error ? e.message : ""),
      );
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function startNativeFork(row: Row) {
    if (!row.item || operationRef.current || !online.has(row.item.host)) return;
    operationRef.current = true;
    setBusy(true);
    setForkSource(null);
    setForkPlan(null);
    setForkText("");
    setForkId("");
    setForkConfirmed(false);
    setMenuPage("fork");
    report("");
    try {
      const source = {
        host: row.item.host,
        parent: row.item.id,
        workspace: row.item.workspace,
      };
      const prepared = await forkPrepare(source);
      setForkSource({ source, ...prepared });
    } catch (e) {
      report(e instanceof Error ? e.message : "Devin親を確認できません");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function planNativeFork() {
    if (!forkSource || !forkConfirmed || operationRef.current) return;
    operationRef.current = true;
    setBusy(true);
    setForkPlan(null);
    report("");
    try {
      const request: NativeForkTarget = {
        ...forkSource.source,
        forkId: forkId.trim(),
        confirmed: true,
      };
      const plan = await forkPreview(request);
      setForkPlan({ request, token: plan.token, expires: plan.expires });
      setForkText("");
    } catch (e) {
      report(e instanceof Error ? e.message : "分岐先を確認できません");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function registerNativeFork() {
    if (!forkPlan || forkText !== "FORK" || operationRef.current) return;
    operationRef.current = true;
    setBusy(true);
    setForkPlan(null);
    try {
      const result = await forkExecute({
        ...forkPlan.request,
        token: forkPlan.token,
      });
      report(
        result.sharedContext
          ? "Native Fork をサブエージェントとして登録しました。共通の先頭本文 " +
              result.sharedMessages +
              "件を照合しました。"
          : "サブエージェントとして登録しました。継承本文の一致は確認できませんでした。",
      );
      setForkSource(null);
      setMenuPage("menu");
      inspect("");
    } catch (e) {
      report(
        "登録結果を一覧で確認してください。自動再送しません。" +
          (e instanceof Error ? e.message : ""),
      );
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function startChild(row: Row) {
    if (!row.item || !online.has(row.item.host) || operationRef.current) return;
    operationRef.current = true;
    setBusy(true);
    report("");
    try {
      const result = await prepareChild(
        getPaseoClient(row.item.host),
        row.item,
      );
      setPlan(result);
      setProfileMode(false);
      setProfileLoading(false);
      setChildTitle("");
      setChildPrompt("");
      requestRef.current = crypto.randomUUID();
      retainedRequest.current = false;
      setMenuPage("child");
    } catch (e) {
      report(e instanceof Error ? e.message : "親の確認に失敗しました");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  // Rows an operation applies to: the whole selection when the row is part of it.
  function targetsOf(row: Row) {
    const keys =
      selected.includes(row.key) && selected.length > 1 ? selected : [row.key];
    return keys.filter((k) => rows.get(k)?.item);
  }
  function moveToFolder(row: Row, name: string) {
    const folders = { ...s.folders };
    for (const k of targetsOf(row)) {
      if (name) folders[k] = name;
      else delete folders[k];
    }
    save({ folders });
    closeMenu();
  }
  function setParent(row: Row, parentKey: string) {
    const parents = { ...s.parents };
    for (const k of targetsOf(row)) {
      if (parentKey && k !== parentKey) parents[k] = parentKey;
      else delete parents[k];
    }
    save({ parents });
    closeMenu();
  }
  // Newest usable session below a group, project or workspace row. Its provider, model
  // and mode become the settings of the new session, in that session's own workspace.
  function templateFor(row: Row): Row | undefined {
    let best: Row | undefined;
    const walk = (r: Row) => {
      const a = r.item;
      if (
        a &&
        !a.archived &&
        !a.helper &&
        !r.warning &&
        a.state !== "UNKNOWN" &&
        online.has(a.host) &&
        (!best || (a.lastActivityAt ?? "") > (best.item?.lastActivityAt ?? ""))
      )
        best = r;
      r.children.forEach(walk);
    };
    walk(row);
    return best;
  }
  type Choices = {
    providers: string[];
    profiles: AgentProfile[];
    profileNote?: string;
    models: {
      id: string;
      label: string;
      thinking: { id: string; label: string }[];
      defaultThinking: string | null;
    }[];
    modes: { id: string; label: string }[];
    note?: string;
  };
  const [choices, setChoices] = useState<Choices | null>(null);
  // Provider / model / thinking / mode choices of the host, for a new session.
  async function loadChoices(host: string, cwd: string, provider: string) {
    const mine = ++choiceRequest.current;
    try {
      const api = getPaseoClient(host);
      const [avail, models, modes, profileResult] = await Promise.all([
        api.providers.listAvailable(),
        api.providers.listModels(provider as never, { cwd }),
        api.providers.listModes(provider as never, { cwd }),
        api.config.get().then(
          ({ config }) => ({ profiles: config.agentProfiles ?? [], note: undefined }),
          (e) => ({
            profiles: [],
            note: e instanceof Error ? e.message : "プロファイルを取得できません",
          }),
        ),
      ]);
      if (mine !== choiceRequest.current) return;
      const providers = avail.providers.filter((p) => p.available).map((p) => p.provider);
      const profiles = profileResult.profiles.filter(
        (profile, index, list) =>
          providers.includes(profile.provider) &&
          list.findIndex((p) => p.id === profile.id) === index,
      );
      setChoices({
        providers,
        profiles,
        profileNote: profileResult.note,
        models: (models.models ?? [])
          .filter((m) => m.isSelectable !== false)
          .map((m) => ({
            id: m.id,
            label: m.label,
            thinking: (m.thinkingOptions ?? []).map((t) => ({
              id: t.id,
              label: t.label,
            })),
            defaultThinking: m.defaultThinkingOptionId ?? null,
          })),
        modes: (modes.modes ?? []).map((m) => ({ id: m.id, label: m.label })),
      });
    } catch (e) {
      if (mine !== choiceRequest.current) return;
      setChoices({
        providers: [],
        profiles: [],
        profileNote: e instanceof Error ? e.message : "プロファイルを取得できません",
        models: [],
        modes: [],
        note: e instanceof Error ? e.message : "選択肢を取得できません",
      });
    }
  }
  function pickProvider(provider: string) {
    if (!plan) return;
    setProfileMode(false);
    setProfileLoading(false);
    setPlan({
      ...plan, provider, model: "", mode: null, thinking: null, profile: undefined,
    });
    setChoices(null);
    void loadChoices(plan.parent.host, plan.parent.cwd ?? "", provider);
  }
  function pickProfileMode() {
    if (!plan || profileMode) return;
    setProfileMode(true);
    setPlan({ ...plan, model: "", mode: null, thinking: null, profile: undefined });
  }
  async function pickProfile(profile: AgentProfile) {
    if (!plan || !profileMode) return;
    const mine = ++choiceRequest.current;
    setProfileLoading(true);
    report("");
    setPlan({ ...plan, model: "", mode: null, thinking: null, profile: undefined });
    try {
      const selectedPlan = await applyAgentProfile(
        getPaseoClient(plan.parent.host), plan, profile,
      );
      if (mine === choiceRequest.current) setPlan(selectedPlan);
    } catch (e) {
      if (mine === choiceRequest.current)
        report(e instanceof Error ? e.message : "プロファイルを適用できません");
    } finally {
      if (mine === choiceRequest.current) setProfileLoading(false);
    }
  }
  function pickModel(id: string) {
    if (!plan || !choices) return;
    const m = choices.models.find((x) => x.id === id);
    setPlan({
      ...plan,
      model: id,
      thinking:
        m?.thinking.find((t) => t.id === plan.thinking)?.id ??
        m?.defaultThinking ??
        m?.thinking[0]?.id ??
        null,
    });
  }
  // "＋": Paseo's own new-chat screen for the row's project, through the public
  // navigation.openProject (the same call Atrium's "start chat" row uses). No key events.
  function startNative(row: Row) {
    const t = templateFor(row),
      host = t?.item?.host,
      project = t?.item?.project,
      ref =
        host && project
          ? projectRefs.find((r) => r.hostId === host && r.id === project)
          : undefined;
    if (!ref) {
      report(
        "新規エージェントを開く Project が見つかりません。接続と一覧を確認してください",
      );
      return;
    }
    try {
      navigation.openProject(ref);
      report("");
    } catch {
      report("新規エージェント画面を開けませんでした");
    }
  }
  // Devin "child session": an independent session (not a Paseo sub-agent) that starts with
  // a summary of its parent, shown below the parent in the tree.
  async function startDevinChild(row: Row) {
    if (!row.item || !online.has(row.item.host) || operationRef.current) return;
    operationRef.current = true;
    setBusy(true);
    report("");
    try {
      const result = await prepareChild(
        getPaseoClient(row.item.host),
        row.item,
      );
      setPlan({ ...result, independent: true, devinChild: true });
      setProfileMode(false);
      setProfileLoading(false);
      setChoices(null);
      void loadChoices(row.item.host, row.item.cwd ?? "", result.provider);
      setChildTitle("");
      setChildPrompt("");
      setDevinSummary("");
      setNoSummaryOk(false);
      requestRef.current = crypto.randomUUID();
      retainedRequest.current = false;
      setMenuPage("child");
      // The summary is requested as soon as the page opens; the button makes a new one.
      void fetchSummary(
        { ...result, independent: true, devinChild: true },
        true,
      );
    } catch (e) {
      report(e instanceof Error ? e.message : "親の確認に失敗しました");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  const summaryToken = React.useRef(0);
  async function fetchSummary(target: ChildPlan | null = plan, auto = false) {
    if (!target?.devinChild || summaryBusy) return;
    const mine = ++summaryToken.current;
    setSummaryBusy(true);
    report("");
    try {
      const r = await askSummary({
        parent: target.parent.id,
        workspace: target.parent.workspace,
      });
      // A newer request (or another page) owns the box now.
      if (mine !== summaryToken.current) return;
      // The automatic request never overwrites what has been typed meanwhile.
      setDevinSummary((old) => (auto && old.trim() ? old : r.summary));
      report(
        "親の要約を取得しました。内容を確認・編集してから作成してください",
        true,
      );
    } catch (e) {
      report(
        e instanceof Error
          ? e.message
              .replace(/^Request failed:\s*/, "")
              .replace(/\s*requestType=.*$/, "")
          : "要約を取得できません",
      );
    } finally {
      setSummaryBusy(false);
    }
  }
  async function startNew(row: Row) {
    const template = templateFor(row);
    if (!template?.item || operationRef.current) {
      report("設定の元にできる稼働可能なセッションがありません");
      return;
    }
    operationRef.current = true;
    setBusy(true);
    report("");
    try {
      const result = await prepareChild(
        getPaseoClient(template.item.host),
        template.item,
      );
      setPlan({ ...result, independent: true });
      setProfileMode(false);
      setProfileLoading(false);
      setChoices(null);
      void loadChoices(
        template.item.host,
        template.item.cwd ?? "",
        result.provider,
      );
      setChildTitle("");
      setChildPrompt("");
      requestRef.current = crypto.randomUUID();
      retainedRequest.current = false;
      setMenuPage("child");
    } catch (e) {
      report(e instanceof Error ? e.message : "設定の元の確認に失敗しました");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function resumeRow(row: Row) {
    const a = row.item;
    if (!a || operationRef.current || !online.has(a.host)) return;
    closeMenu();
    operationRef.current = true;
    setBusy(true);
    report("");
    try {
      const handle = getPaseoClient(a.host).agents.ref(a.id);
      const now = (await handle.refresh())?.agent;
      if (!now || now.id !== a.id || now.workspaceId !== a.workspace)
        throw new Error("セッションを確認できません。一覧を更新してください");
      if (now.archivedAt)
        throw new Error("保管済みです。復元画面から戻してください");
      // "error" is a stopped provider session too (shown as CLOSED here).
      if (now.status !== "closed" && now.status !== "error")
        throw new Error(
          "すでに起動中です（状態: " + now.status + "）。再開は不要です",
        );
      await handle.reload();
      const after = (await handle.refresh())?.agent;
      if (after && after.status !== "closed" && after.status !== "error")
        report("再開しました（状態: " + after.status + "）", true);
      else
        report(
          "再開を要求しましたが、まだ停止しています（状態: " +
            (after?.status ?? "不明") +
            (after?.lastError
              ? "・" + JSON.stringify(after.lastError).slice(0, 120)
              : "") +
            "）",
        );
    } catch (e) {
      report(e instanceof Error ? e.message : "再開できません");
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  async function confirmChild() {
    if (
      !plan ||
      operationRef.current ||
      retainedRequest.current ||
      profileLoading ||
      (plan.independent && (!plan.model || (profileMode && !plan.profile))) ||
      !online.has(plan.parent.host)
    )
      return;
    if (plan.devinChild && !devinSummary.trim() && !noSummaryOk) {
      setNoSummaryOk(true);
      report(
        "親の要約が空です。「親の要約を作成」で取得するか手入力してください。要約なしで作成する場合は、もう一度「新規作成を確定」を押してください",
      );
      return;
    }
    operationRef.current = true;
    setBusy(true);
    retainedRequest.current = true;
    try {
      const summary = devinSummary.trim();
      const firstPrompt =
        plan.devinChild && summary
          ? childPrompt.trim() +
            (childPrompt.trim() ? "\n" : "") +
            '<parent_session_context note="Summary of the session this one was started from, attached by the user\'s client. Background only; the message below is the task.">\n<summary>\n' +
            "親セッション: " +
            plan.parent.title +
            "（Paseo ID: " +
            plan.parent.id +
            "）\n\n" +
            summary +
            "\n</summary>\n</parent_session_context>"
          : childPrompt;
      const createdId = await createChild(
        getPaseoClient(plan.parent.host),
        plan,
        childTitle,
        firstPrompt,
        requestRef.current,
        s.inlineProviders,
      );
      if (plan.devinChild)
        save({
          parents: {
            ...s.parents,
            [key(plan.parent.host, createdId)]: key(
              plan.parent.host,
              plan.parent.id,
            ),
          },
        });
      if (plan.independent) {
        // Show the empty chat of the new agent, as Paseo's own "new agent" does.
        try {
          const { host, workspace } = plan.parent;
          client?.workspaceLayout(workspace).open({
            panelId: "paseo/agent",
            params: { agentId: createdId },
          });
          // The session's workspace need not be the one on screen. Not openAgent: Paseo reports a
          // session it has not listed yet as unavailable.
          navigation.openWorkspace({
            kind: "workspace",
            key: key(host, workspace),
            hostId: host,
            id: workspace,
          });
        } catch {
          // The session exists; it can be opened from the list.
        }
      }
      report(
        plan.devinChild
          ? "子セッションを作成しました"
          : plan.independent
            ? "新規セッションを作成しました"
            : "サブエージェントを作成しました",
        true,
      );
      setMenuPage("menu");
      setPlan(null);
      inspect("");
    } catch (e) {
      report(
        "作成結果を一覧で確認してください。再送しません。" +
          (e instanceof Error ? e.message : ""),
      );
    } finally {
      operationRef.current = false;
      setBusy(false);
    }
  }
  const stateColor = (state: string) =>
    state === "ERROR"
      ? c.statusDanger
      : state === "INPUT"
        ? c.statusWarning
        : state === "RUN" || state === "BG"
          ? c.accent
          : state === "TURN END" || state === "DONE"
            ? c.statusSuccess
            : c.foregroundMuted;
  function isAncestor(row: Row, node?: Row) {
    for (let p = node?.parent; p; p = p.parent) if (p === row) return true;
    return false;
  }
  function render({ item: r }: { item: Row }) {
    const a = r.item,
      state = a?.state,
      pin = s.pins.includes(r.key),
      folded = closed.has(r.key);
    const isFolder = !a && r.key.startsWith('["folder",');
    // "Running / total" of everything below the row, like a sub-agent counter.
    // Session rows count only real sub-agents (Devin child sessions are plain hierarchy);
    // group rows count everything below them.
    const tally = a ? r.subCounts : r.counts;
    const total = Object.values(tally).reduce((x, y) => x + y, 0);
    const active = (tally.RUN ?? 0) + (tally.INPUT ?? 0) + (tally.BG ?? 0);
    const summary = total
      ? s.showStateText
        ? [
            (a ? "サブ " : "") + "稼働 " + active + "/" + total,
            tally.INPUT ? "INPUT " + tally.INPUT : "",
            tally.ERROR ? "ERR " + tally.ERROR : "",
          ]
            .filter(Boolean)
            .join(" · ")
        : active + "/" + total
      : "";
    // The sub-agents' combined state, shown as a dot right of the counter.
    const subState = a
      ? ["ERROR", "INPUT", "RUN", "BG", "TURN END", "DONE"].find(
          (x) => tally[x],
        ) || (total ? "IDLE" : "")
      : "";
    // Provider mark before a session name: Paseo's icon for the provider. The Devin ACP Bridge
    // providers show Devin's icon with a "D" so they can be told apart from Paseo's Devin ACP.
    const providerMark = (provider?: string) => {
      if (!provider) return null;
      const dab = isDabProvider(provider);
      return (
        <View
          accessibilityLabel={"プロバイダ " + provider}
          style={{ ...line, marginRight: 4 }}
        >
          <ProviderIcon
            provider={iconProvider(provider)}
            size={s.large ? 20 : 17}
            color={c.foreground}
          />
          {dab ? (
            <Text
              style={{
                color: c.foreground,
                fontSize: ink.body * 0.5,
                fontWeight: "700",
                marginLeft: 2,
              }}
            >
              [D]
            </Text>
          ) : null}
        </View>
      );
    };
    const subDot = (st: string) => (
      <View
        accessibilityLabel={"サブエージェント状態 " + st}
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          marginLeft: 4,
          borderWidth: st === "IDLE" ? 1.5 : 0,
          borderColor: stateColor(st),
          backgroundColor: st === "IDLE" ? "transparent" : stateColor(st),
        }}
      />
    );
    const fold = () => save({ closed: toggle(s.closed, r.key) });
    const locked =
      !!(search || filter) ||
      (!!rows.get(current) && !folded && isAncestor(r, rows.get(current)));
    return (
      <View
        nativeID={"sbe-row-" + encodeURIComponent(r.key)}
        style={{
          ...line,
          // Two-line rows (info badge on) need room; one-line rows stay compact.
          minHeight: s.badges && a ? (s.large ? 42 : 34) : s.large ? 32 : 27,
          marginVertical: 1,
          paddingLeft: Math.min(60, r.depth * s.indent) + 3,
          borderLeftWidth: 3,
          borderLeftColor:
            r.key === current || isFolder
              ? c.accent
              : shownKeys.has(r.key)
                ? c.foregroundMuted
                : "transparent",
          borderRadius: 6,
          backgroundColor: isFolder
            ? controls.folder
            : r.key === current
              ? c.surface2
              : shownKeys.has(r.key)
                ? c.surface1
                : a
                  ? "transparent"
                  : c.surface1,
        }}
      >
        {r.children.length ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"展開切替 " + r.name}
            accessibilityState={{ expanded: !folded }}
            disabled={locked}
            onPress={fold}
            style={{ ...rowControl, opacity: locked ? 0.65 : 1 }}
          >
            <Text style={{ ...label, fontSize: ink.small }}>{folded ? "▸" : "▾"}</Text>
          </Pressable>
        ) : (
          <View style={{ width: rowControl.width }} />
        )}
        {a && (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={"選択 " + r.name}
            accessibilityState={{ checked: selected.includes(r.key) }}
            onPress={() => check(r)}
            style={checkbox}
          >
            <Text style={label}>{selected.includes(r.key) ? "☑" : "□"}</Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          style={{ flex: 1 }}
          onHoverIn={() => hoverTip(r)}
          onHoverOut={() => hoverTip(null)}
          onPress={(event) => {
            hoverTip(null);
            const native = event.nativeEvent as typeof event.nativeEvent & {
              ctrlKey?: boolean;
              metaKey?: boolean;
              shiftKey?: boolean;
            };
            if (a && (native.ctrlKey || native.metaKey || native.shiftKey)) {
              if (native.shiftKey && choiceAnchor.current) {
                const start = data.findIndex(
                    (x) => x.key === choiceAnchor.current,
                  ),
                  end = data.findIndex((x) => x.key === r.key);
                if (start >= 0 && end >= 0) {
                  stepped.current = [];
                  select([
                    ...new Set([
                      ...selected,
                      ...data
                        .slice(Math.min(start, end), Math.max(start, end) + 1)
                        .filter((x) => x.item)
                        .map((x) => x.key),
                    ]),
                  ]);
                }
              } else change(toggleOne, r);
              choiceAnchor.current = r.key;
              return;
            }
            if (a) open(r);
            else
              showMenu(
                r,
                native as unknown as { clientX?: number; clientY?: number },
              );
          }}
        >
          <View style={{ ...line, flexShrink: 1 }}>
          {a ? providerMark(a.provider) : null}
          <Text
            numberOfLines={1}
            style={{
              ...label,
              flexShrink: 1,
              fontWeight: a ? "400" : "700",
              fontSize: a ? ink.body : ink.title,
              opacity: a && !r.match ? 0.6 : 1,
            }}
          >
            {a?.hidden ? "非表示 · " : ""}
            {pin ? "★ " : ""}
            {r.warning ? "⚠ " : ""}
            {s.locks.includes(r.key) ||
            (a &&
              a.host === protectionHostId &&
              protectionSettings.status === "ready" &&
              protectionSettings.values.ids.includes(a.id))
              ? "◇ "
              : ""}
            {r.name}
          </Text>
          </View>
          {s.badges && a && (
            <Text
              numberOfLines={1}
              style={{ fontSize: ink.tiny, color: c.foregroundMuted }}
            >
              {[
                a.parent ? "サブ" : r.parent?.item ? "子" : "ルート",
                a.provider,
                a.model,
                a.thinking,
                a.branch,
                a.lastActivityAt
                  ? "活動 " + new Date(a.lastActivityAt).toLocaleString()
                  : undefined,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          )}
        </Pressable>
        {state && (
          <View
            accessibilityLabel={"状態 " + state}
            style={{ ...line, marginLeft: 4, gap: 4 }}
          >
            <View
              style={{
                width: 10,
                height: 10,
                borderRadius: 5,
                borderWidth:
                  state === "UNKNOWN" || state === "CLOSED" ? 1.5 : 0,
                borderColor: stateColor(state),
                backgroundColor:
                  state === "UNKNOWN" || state === "CLOSED"
                    ? "transparent"
                    : stateColor(state),
              }}
            />
            {s.showStateText && (
              <Text
                style={{
                  fontSize: ink.tiny,
                  fontWeight: "700",
                  color: stateColor(state),
                }}
              >
                {state}
              </Text>
            )}
          </View>
        )}
        {!!summary && (
          <Text
            style={{
              fontSize: ink.tiny,
              color: c.foregroundMuted,
              backgroundColor: c.surface2,
              borderRadius: 8,
              paddingHorizontal: 6,
              marginLeft: 4,
              overflow: "hidden",
            }}
          >
            {summary}
          </Text>
        )}
        {!!subState && subDot(subState)}
        {!a && !!templateFor(r) && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={"新規セッション " + r.name}
            onPress={() => {
              if (operationRef.current) return;
              startNative(r);
            }}
            style={smallButton}
          >
            <Text style={{ ...label, fontWeight: "700" }}>
              ＋
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={"詳細 " + r.name}
          onPress={(event) => {
            if (operationRef.current) return;
            if (detail === r.key && menuPage === "menu") closeMenu();
            else
              showMenu(
                r,
                event.nativeEvent as unknown as {
                  clientX?: number;
                  clientY?: number;
                },
              );
          }}
          style={rowControl}
        >
          <Text style={{ ...label, fontSize: ink.small, fontWeight: "700" }}>⋯</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <View
      ref={rootRef as never}
      onLayout={(e) =>
        setRootSize({
          w: e.nativeEvent.layout.width,
          h: e.nativeEvent.layout.height,
        })
      }
      style={{ flex: 1, paddingHorizontal: 8, backgroundColor: c.surface0 }}
    >
      <Text
        style={{
          fontSize: ink.small,
          color: c.statusWarning,
          backgroundColor: c.surface1,
          borderLeftWidth: 3,
          borderLeftColor: c.statusWarning,
          borderRadius: 6,
          paddingHorizontal: 8,
          paddingVertical: 5,
          marginTop: 6,
          marginBottom: 4,
        }}
      >
        {!tabs
          ? "タブ保護なし"
          : tabs.conflict()
            ? "Safe Tabs と競合中。併用不可"
            : tabs.problem() || "会話タブの × は非表示・一覧から再表示"}
      </Text>
      <View style={line}>
        <TextInput
          accessibilityLabel="検索"
          placeholder="プロジェクト / セッション / ID"
          placeholderTextColor={c.foregroundMuted}
          value={search}
          onChangeText={find}
          style={{
            ...label,
            ...field,
            flex: 1,
            height: 34,
            paddingHorizontal: 10,
          }}
        />
        {button(
          s.workspace ? "WS" : "PJ",
          () => save({ workspace: !s.workspace }),
          s.workspace,
          "階層切替",
        )}
        {button("Aa", () => save({ large: !s.large }), s.large, "文字と行高")}
      </View>
      {!!quota?.windows.length && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            "Devin 残量 " + quotaText(quota) + (quota.live ? "" : " 保存値")
          }
          onPress={() => void reloadQuota()}
          style={{ ...line, paddingHorizontal: 2, paddingVertical: 3 }}
        >
          <Text style={{ ...hint, fontWeight: "700", marginRight: 6 }}>
            Devin 残量
          </Text>
          {quota.windows.map((w) => (
            <Text
              key={w.id}
              style={{
                fontSize: ink.small,
                fontWeight: "700",
                marginRight: 8,
                color: controls.stateText(
                  w.remaining <= 10
                    ? c.statusDanger
                    : w.remaining <= 25
                      ? c.statusWarning
                      : c.foreground,
                  c.surface0,
                ),
              }}
            >
              {quotaText({ live: true, windows: [w] })}
            </Text>
          ))}
          {(quotaBusy || !quota.live) && (
            <Text style={hint}>{quotaBusy ? "更新中…" : "保存値"}</Text>
          )}
        </Pressable>
      )}
      {caption("状態フィルタ")}
      <View style={{ ...line, flexWrap: "wrap" }}>
        {[
          "RUN",
          "INPUT",
          "ERROR",
          "BG",
          "UNKNOWN",
          "TURN END",
          "IDLE",
          "CLOSED",
          "ARCHIVED",
        ].map((k) => {
          const count = nodes.filter((r) => r.item?.state === k).length;
          return chip(
            (k === "UNKNOWN" ? "?" : k) + " " + count,
            () => show(filter === k ? "" : k),
            filter === k,
            stateColor(k),
            (k === "UNKNOWN" ? "?" : k) + " " + count,
            count === 0,
            true,
          );
        })}
      </View>
      {(filter === "MARK" || nodes.some((r) => r.item?.hidden)) && (
        <View style={line}>
          {chip(
            "非表示 " + nodes.filter((r) => r.item?.hidden).length,
            () => show(filter === "MARK" ? "" : "MARK"),
            filter === "MARK",
            c.statusWarning,
          )}
          <Text style={{ ...hint, flex: 1 }}>一覧から再表示できます</Text>
        </View>
      )}
      {caption("ツール")}
      <View style={{ ...line, flexWrap: "wrap" }}>
        {chip(
          archiveVisible ? "保管一覧を隠す" : "保管一覧を表示",
          () =>
            archiveVisible ? setArchiveVisible(false) : void loadArchived(),
          archiveVisible,
          c.accent,
        )}
        {archiveVisible &&
          chip("更新", () => void loadArchived(), false, c.accent)}
        {chip(
          devinBusy ? "Devin 同期中…" : "Devin 同期",
          () => void refreshDevin(),
          false,
          c.accent,
        )}
        {client &&
          chip(
            "アクティビティ",
            () => {
              try {
                if (!active.workspace) throw Error();
                openActivity(client.workspaceLayout(active.workspace.id));
                report("");
              } catch {
                report("ワークスペースを開いてから押してください");
              }
            },
            false,
            c.accent,
          )}
        {chip(
          "表示設定",
          () => setOptionsOpen(!optionsOpen),
          optionsOpen,
          c.accent,
        )}
        {chip(
          "本文検索",
          () => {
            setGlobalHistoryOpen(!globalHistoryOpen);
            setGlobalMatches([]);
          },
          globalHistoryOpen,
          c.accent,
        )}
      </View>
      {!!devin && (
        <Text
          style={{
            ...hint,
            color: devin.available ? c.foregroundMuted : c.statusWarning,
          }}
        >
          {devin.available
            ? "Devin 同期: フォルダ " +
              Object.keys(devinMaps.folders).length +
              "件・親子 " +
              Object.keys(devinMaps.parents).length +
              "件を反映"
            : "Devin 同期できません: " + (devin.reason ?? "不明")}
        </Text>
      )}
      {globalHistoryOpen && (
        <View style={card}>
          <TextInput
            accessibilityLabel="横断本文検索"
            placeholder="選択または表示中の最大10件"
            placeholderTextColor={c.foregroundMuted}
            value={globalQuery}
            onChangeText={setGlobalQuery}
            style={{ ...label, ...field }}
          />
          {button(
            "検索実行",
            () => void searchBodies(),
            false,
            "検索実行",
            busy,
          )}
          {globalMatches.map((m) => (
            <Pressable
              key={m.key}
              accessibilityRole="button"
              style={{ ...smallButton, padding: 6, marginVertical: 2 }}
              onPress={() => {
                const row = rows.get(m.key);
                if (row) open(row);
              }}
            >
              <Text style={label}>
                {m.title} · {m.count}件
              </Text>
              <Text numberOfLines={2} style={hint}>
                {m.preview}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
      {optionsOpen && (
        <View
          style={{
            ...card,
            borderLeftWidth: 3,
            borderLeftColor: c.accent,
            backgroundColor: c.surface1,
          }}
        >
          <Text style={{ ...label, fontWeight: "700", fontSize: ink.title }}>
            表示設定
          </Text>
          <Text style={hint}>
            この端末のサイドバー表示のみを変更します。セッションには作用しません。
          </Text>
          {caption("表示")}
          <View style={{ ...line, flexWrap: "wrap" }}>
            {button(
              s.badges ? "情報バッジ ON" : "情報バッジ OFF",
              () => save({ badges: !s.badges }),
              s.badges,
            )}
            {button(
              s.showStateText ? "状態文字 ON" : "状態文字 OFF",
              () => save({ showStateText: !s.showStateText }),
              s.showStateText,
            )}
            {button("字下げ −", () =>
              save({ indent: Math.max(8, s.indent - 2) }),
            )}
            {button("字下げ ＋", () =>
              save({ indent: Math.min(24, s.indent + 2) }),
            )}
          </View>
          {caption("動作")}
          <View style={{ ...line, flexWrap: "wrap" }}>
            {button(
              s.autoOpen
                ? "サブエージェント自動タブ ON"
                : "サブエージェント自動タブ OFF",
              () => save({ autoOpen: !s.autoOpen }),
              s.autoOpen,
            )}
            {button(
              s.byActivity ? "最終実行順 ON" : "最終実行順 OFF",
              () => save({ byActivity: !s.byActivity }),
              s.byActivity,
            )}
            {button(
              s.syncTabOrder ? "タブ順同期 ON" : "タブ順同期 OFF",
              () => save({ syncTabOrder: !s.syncTabOrder }),
              s.syncTabOrder,
            )}
          </View>
        </View>
      )}
      {!!error && (
        <Text
          style={{
            ...label,
            color: noteOk ? c.statusSuccess : c.statusDanger,
            borderLeftWidth: 3,
            borderLeftColor: noteOk ? c.statusSuccess : c.statusDanger,
            backgroundColor: c.surface1,
            borderRadius: 6,
            padding: 6,
            marginVertical: 3,
          }}
        >
          {error}
        </Text>
      )}
      {settings.status !== "ready" || settings.saveError ? (
        <Text style={{ ...label, color: c.statusWarning }}>
          設定未取得・保存不可 {settings.saveError}
        </Text>
      ) : null}
      {tip && !(d && menuPage === "menu") && (
        <View
          pointerEvents="none"
          style={{
            pointerEvents: "none",
            position: "absolute",
            zIndex: 60,
            left: Math.max(4, Math.min(tip.x, rootSize.w - 12 - 260)),
            top: Math.min(tip.y, rootSize.h - 40),
            maxWidth: Math.min(260, rootSize.w - 8),
            backgroundColor: c.surface2,
            borderWidth: 1,
            borderColor: c.accent,
            borderRadius: 6,
            paddingHorizontal: 8,
            paddingVertical: 5,
          }}
        >
          <Text
            style={{
              color: c.foreground,
              fontSize: ink.small,
              pointerEvents: "none",
            }}
          >
            {tip.text}
          </Text>
        </View>
      )}
      {d && !review && menuPage === "menu" && (
        <>
          <Pressable
            accessibilityLabel="背景"
            onPress={closeMenu}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              zIndex: 40,
            }}
          />
          <View
            nativeID="sbe-menu"
            onLayout={(e) => setMenuH(e.nativeEvent.layout.height)}
            style={{
              ...card,
              position: "absolute",
              zIndex: 50,
              width: 232,
              left: Math.max(4, Math.min(menuAt?.x ?? 16, rootSize.w - 240)),
              top: Math.max(
                4,
                Math.min(menuAt?.y ?? 90, rootSize.h - menuH - 4),
              ),
              maxHeight: rootSize.h - 8,
              backgroundColor: c.surface1,
              borderColor: c.accent,
              padding: 4,
              shadowColor: "#000",
              shadowOpacity: 0.35,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 4 },
              elevation: 8,
            }}
          >
            <View style={{ ...line, paddingHorizontal: 8, paddingVertical: 4 }}>
              <Text
                numberOfLines={1}
                style={{
                  ...label,
                  fontWeight: "700",
                  fontSize: ink.title,
                  flex: 1,
                }}
              >
                {d.name}
              </Text>
              {button("×", closeMenu, false, "メニューを閉じる", busy)}
            </View>
            {menuRule("top")}
            <ScrollView keyboardShouldPersistTaps="handled">
              {d.item && [
                menuItem(
                  "開く",
                  () => {
                    open(d);
                    closeMenu();
                  },
                  "同じ会話を開く",
                ),
                tabs &&
                  active.workspace?.hostId === d.item.host &&
                  active.workspace.id === d.item.workspace &&
                  !d.item.hidden &&
                  menuItem("タブを隠す", () => {
                    tabs.hide(d.item?.id);
                    closeMenu();
                  }),
                menuItem(
                  "サブエージェントを作成",
                  () => void startChild(d),
                  "サブエージェントを作成",
                  busy ||
                    !!d.warning ||
                    d.item.helper ||
                    !online.has(d.item.host) ||
                    d.item.state === "UNKNOWN",
                ),
                menuRule("a"),
              ]}
              {!d.item &&
                menuItem(
                  "新規エージェント（Paseo標準画面）",
                  () => {
                    closeMenu();
                    startNative(d);
                  },
                  "新規エージェント",
                  busy || !templateFor(d),
                )}
              {!d.item &&
                menuItem(
                  "新規セッション（簡易ダイアログ）",
                  () => void startNew(d),
                  "新規セッションを開始",
                  busy || !templateFor(d),
                )}
              {d.item &&
                d.item.state === "CLOSED" &&
                !d.item.archived &&
                menuItem(
                  "セッションを再開",
                  () => void resumeRow(d),
                  "セッションを再開",
                  busy || !online.has(d.item.host),
                )}
              {menuItem(
                d.item ? "名前を変更" : "表示名・グループ",
                () => startRename(d),
                d.item ? "名前を変更" : "表示名・グループ",
              )}
              {d.item &&
                menuItem(
                  targetsOf(d).length > 1
                    ? "選択中の" + targetsOf(d).length + "件をフォルダへ移動"
                    : "フォルダへ移動",
                  () => {
                    setNewFolder("");
                    setMenuPage("folder");
                  },
                  "フォルダへ移動",
                )}
              {d.item &&
                menuItem(
                  "親（分岐元）を設定",
                  () => {
                    setParentQuery("");
                    setMenuPage("parent");
                  },
                  "親を設定",
                )}
              {menuItem(
                s.pins.includes(d.key) ? "ピン解除" : "ピン留め",
                () => {
                  save({ pins: toggle(s.pins, d.key) });
                  closeMenu();
                },
                s.pins.includes(d.key) ? "ピン解除" : "ピン留め",
                false,
                "normal",
                s.pins.includes(d.key),
              )}
              {d.item &&
                menuItem(
                  s.locks.includes(d.key) ? "保護解除" : "端末で保護",
                  () => {
                    save({ locks: toggle(s.locks, d.key) });
                    closeMenu();
                  },
                  s.locks.includes(d.key) ? "保護解除" : "端末で保護",
                  false,
                  "normal",
                  s.locks.includes(d.key),
                )}
              {d.item &&
                d.item.host === protectionHostId &&
                protectionSettings.status === "ready" &&
                menuItem(
                  protectionSettings.values.ids.includes(d.item.id)
                    ? "ホスト保護解除"
                    : "ホストで保護",
                  () => {
                    if (protectionSettings.status === "ready")
                      void protectionSettings.save(
                        {
                          ids: toggle(
                            protectionSettings.values.ids,
                            d.item!.id,
                          ),
                        },
                        protectionSettings.revision,
                      );
                    closeMenu();
                  },
                  "ホスト保護切替",
                  protectionSettings.saving,
                  "normal",
                  protectionSettings.values.ids.includes(d.item.id),
                )}
              {menuRule("b")}
              {menuItem("詳細", () => setMenuPage("details"))}
              {menuItem("上へ", () => moveRow(d, -1))}
              {menuItem("下へ", () => moveRow(d, 1))}
              {d.item && menuItem("会話履歴", () => void startHistory(d))}
              {d.item && isDevinProvider(d.item.provider) &&
                !d.item.archived &&
                menuItem(
                  "Devin 子セッションを作成",
                  () => void startDevinChild(d),
                  "Devin 子セッションを作成",
                  busy || !online.has(d.item.host),
                )}
              {d.item?.archived &&
                menuItem("復元画面を開く", () => void restoreView(d))}
              {d.item && [
                menuRule("c"),
                menuItem(
                  "アーカイブ",
                  () => void startLifecycle(d, "archive"),
                  "アーカイブ",
                  false,
                  "danger",
                ),
                menuItem(
                  "完全削除",
                  () => void startLifecycle(d, "delete"),
                  "完全削除",
                  false,
                  "danger",
                ),
              ]}
            </ScrollView>
          </View>
        </>
      )}
      {d && !review && menuPage !== "menu" && (
        <View
          nativeID={menuPage === "rename" ? "sbe-rename" : "sbe-operation-page"}
          onLayout={
            menuPage === "rename"
              ? (event) => {
                  const height = event.nativeEvent.layout.height;
                  if (height > 0 && Math.abs(height - renameH) > 1) setRenameH(height);
                }
              : undefined
          }
          style={{
            ...card,
            borderColor: controls.border,
            borderTopWidth: 3,
            borderTopColor: c.accent,
            // Pages (details, new session, summary) float over the list at full size
            // instead of being squeezed above it; a long page scrolls inside the card.
            position: "absolute",
            zIndex: 50,
            top: menuPage === "rename" ? renameTop : 4,
            left: 4,
            right: 4,
            marginVertical: menuPage === "rename" ? 0 : card.marginVertical,
            maxHeight:
              menuPage === "rename"
                ? Math.max(0, rootSize.h - 8)
                : Math.max(220, rootSize.h - 8),
            backgroundColor: controls.panel,
            shadowColor: "#000",
            shadowOpacity: 0.35,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 8,
          }}
        >
          <ScrollView keyboardShouldPersistTaps="handled">
            <View style={line}>
              <Text
                selectable
                style={{
                  ...label,
                  fontWeight: "700",
                  fontSize: ink.title,
                  flex: 1,
                }}
              >
                {menuPage === "rename" ? "名前を変更" : d.name}
              </Text>
              {button("×", closeMenu, false, "メニューを閉じる", busy)}
            </View>
            {menuPage === "folder" && d.item && (
              <>
                <Text style={panelHint}>
                  {targetsOf(d).length > 1
                    ? "選択中の" + targetsOf(d).length + "件を"
                    : "このセッションを"}
                  フォルダで分類します（この端末の表示のみ。サブエージェントも同じフォルダに入ります）。Devin
                  のフォルダは自動で反映され、ここで選ぶとこの端末の表示だけ上書きします。
                </Text>
                <View style={{ ...line, flexWrap: "wrap" }}>
                  {[...new Set(Object.values(allFolders))]
                    .sort()
                    .map((f) =>
                      button(
                        f,
                        () => moveToFolder(d, f),
                        allFolders[d.key] === f,
                        "フォルダ " + f,
                      ),
                    )}
                </View>
                <TextInput
                  accessibilityLabel="新しいフォルダ名"
                  placeholder="新しいフォルダ名"
                  placeholderTextColor={c.foregroundMuted}
                  value={newFolder}
                  onChangeText={setNewFolder}
                  onSubmitEditing={() =>
                    newFolder.trim() && moveToFolder(d, newFolder.trim())
                  }
                  style={{ ...label, ...field }}
                />
                <View style={{ ...line, marginTop: 4 }}>
                  {button(
                    "作成して移動",
                    () => moveToFolder(d, newFolder.trim()),
                    true,
                    "作成して移動",
                    !newFolder.trim(),
                  )}
                  {button(
                    "フォルダから外す",
                    () => moveToFolder(d, ""),
                    false,
                    "フォルダから外す",
                    !targetsOf(d).some((k) => s.folders[k]),
                  )}
                  {button("キャンセル", () => closeMenu())}
                </View>
              </>
            )}
            {menuPage === "parent" && d.item && (
              <>
                <Text style={panelHint}>
                  階層表示の親にするセッションを選びます（Devin
                  の分岐元など）。同じ Host のセッションのみ。
                </Text>
                <TextInput
                  accessibilityLabel="親の検索"
                  placeholder="セッション名で検索"
                  placeholderTextColor={c.foregroundMuted}
                  value={parentQuery}
                  onChangeText={setParentQuery}
                  autoFocus
                  style={{ ...label, ...field }}
                />
                {nodes
                  .filter(
                    (r) =>
                      r.item &&
                      r.item.host === d.item!.host &&
                      r.key !== d.key &&
                      !r.item.archived &&
                      !isAncestor(d, r) &&
                      r.name.toLowerCase().includes(parentQuery.toLowerCase()),
                  )
                  .slice(0, 8)
                  .map((r) =>
                    button(
                      r.name,
                      () => setParent(d, r.key),
                      s.parents[d.key] === r.key,
                      "親 " + r.key,
                    ),
                  )}
                <View style={{ ...line, marginTop: 4 }}>
                  {button(
                    "親の指定を解除",
                    () => setParent(d, ""),
                    false,
                    "親の指定を解除",
                    !targetsOf(d).some((k) => s.parents[k]),
                  )}
                  {button("キャンセル", () => closeMenu())}
                </View>
              </>
            )}
            {menuPage === "rename" && (
              <>
                <TextInput
                  accessibilityLabel="表示名"
                  autoFocus
                  selectTextOnFocus
                  value={alias}
                  onChangeText={setAlias}
                  editable={!busy}
                  onSubmitEditing={() => void commitRename(d)}
                  onKeyPress={(e) => {
                    if ((e.nativeEvent as { key?: string }).key === "Escape")
                      closeMenu();
                  }}
                  style={{ ...label, ...field }}
                />
                {!d.item && (
                  <>
                    <Text style={{ ...panelHint, marginTop: 6 }}>グループ名</Text>
                    <TextInput
                      accessibilityLabel="グループ名"
                      placeholder="グループ名（空でなし）"
                      placeholderTextColor={c.foregroundMuted}
                      value={groupName}
                      onChangeText={setGroupName}
                      onSubmitEditing={() => void commitRename(d)}
                      style={{ ...label, ...field }}
                    />
                  </>
                )}
                <View style={{ ...line, marginTop: 4 }}>
                  {button("保存", () => void commitRename(d), true, "保存", busy)}
                  {button("キャンセル", () => closeMenu(), false, "キャンセル", busy)}
                </View>
                {error && !noteOk && <Text style={{ ...panelHint, color: c.statusDanger }}>{error}</Text>}
                <Text style={panelHint}>
                  {d.item
                    ? "セッション名をPaseoと同期します。空欄では旧版の端末内表示名を解除します。"
                    : "空にすると元の名前に戻ります（この端末の表示のみ）。"}
                </Text>
              </>
            )}
            {menuPage === "history" && (
              <>
                <Text style={label}>
                  {busy
                    ? "履歴取得中"
                    : history
                      ? history.messages.length +
                        "件の会話" +
                        (history.truncated ? "（上限・部分履歴）" : "")
                      : "取得不可"}
                </Text>
                {history && (
                  <>
                    <TextInput
                      accessibilityLabel="会話本文検索"
                      placeholder="メッセージを検索"
                      placeholderTextColor={c.foregroundMuted}
                      value={bodyQuery}
                      onChangeText={setBodyQuery}
                      style={{
                        ...label,
                        ...field,
                      }}
                    />
                    <Text style={{ color: panelHint.color, fontSize: 12 }}>
                      取得したユーザー・アシスタントの本文を端末内で検索します。
                    </Text>
                    {bodyQuery.trim() &&
                      history.messages
                        .filter((m) =>
                          m.text
                            .toLowerCase()
                            .includes(bodyQuery.toLowerCase()),
                        )
                        .slice(0, 5)
                        .map((m) => (
                          <Text
                            key={m.seq}
                            numberOfLines={3}
                            style={{ ...label, marginVertical: 3 }}
                          >
                            {m.role}: {m.text}
                          </Text>
                        ))}
                    <View style={line}>
                      {button("MD保存", () =>
                        downloadText(
                          d.name,
                          exportText(d.name, d.item!.id, history, "md"),
                          "md",
                        ),
                      )}
                      {button("JSON保存", () =>
                        downloadText(
                          d.name,
                          exportText(d.name, d.item!.id, history, "json"),
                          "json",
                        ),
                      )}
                    </View>
                  </>
                )}
                {button(
                  "戻る",
                  () => {
                    setHistory(null);
                    closeMenu();
                  },
                  false,
                  "戻る",
                  busy,
                )}
              </>
            )}
            {menuPage === "details" && (
              <>
                {d.item &&
                  [
                    ["状態", d.item.state],
                    ["Host", d.item.host],
                    ["Agent ID", d.item.id],
                    ["フォルダ", d.item.cwd],
                    ["Project", d.item.project],
                    ["Workspace", d.item.workspace],
                    ["ブランチ", d.item.branch],
                    ["実行情報", d.item.info],
                  ].map(([name, value]) => (
                    <View key={name} style={{ marginBottom: 5 }}>
                      <Text
                        style={{
                          color: panelHint.color,
                          fontSize: ink.small,
                        }}
                      >
                        {name}
                      </Text>
                      <Text selectable style={label}>
                        {value ?? "未取得"}
                      </Text>
                    </View>
                  ))}
                {!!d.warning && (
                  <Text style={{ color: panelWarning }}>{d.warning}</Text>
                )}
                {d.links.map((l) =>
                  button("↗ " + l.name, () => open(l), false, l.key),
                )}
                {button("閉じる", closeMenu)}
              </>
            )}
            {menuPage === "fork" && (
              <ScrollView
                style={{ maxHeight: 400 }}
                keyboardShouldPersistTaps="handled"
              >
                <Text style={{ ...label, fontWeight: "600" }}>
                  Devin Native Fork
                </Text>
                {!forkSource ? (
                  <Text style={label}>
                    {busy
                      ? "親を確認中…"
                      : "未保管の停止済みDevinセッションのみ対応します。"}
                  </Text>
                ) : (
                  <>
                    <Text style={label}>分岐元: {forkSource.title}</Text>
                    <Text selectable style={{ ...label, fontSize: 12 }}>
                      作業フォルダ: {forkSource.cwd}
                    </Text>
                    <Text style={label}>
                      1. 対象Hostで Devin CLI を作業フォルダから開く
                    </Text>
                    <Text
                      selectable
                      style={{
                        ...label,
                        ...field,
                      }}
                    >
                      {forkSource.command} --resume {forkSource.parentNativeId}
                    </Text>
                    <Text style={label}>
                      2. /fork または /fork [step] を実行し、分岐した会話を
                      /exit で閉じる。
                    </Text>
                    <Text
                      selectable
                      style={{
                        ...label,
                        ...field,
                      }}
                    >
                      {forkSource.command} list --format json
                    </Text>
                    <Text style={label}>
                      3.
                      新しく分岐したIDを確認して入力する。元セッションのIDは利用しない。
                    </Text>
                    <TextInput
                      accessibilityLabel="Devin 分岐先ID"
                      placeholder="分岐先のネイティブID"
                      placeholderTextColor={c.foregroundMuted}
                      value={forkId}
                      onChangeText={(v) => {
                        setForkId(v);
                        setForkPlan(null);
                      }}
                      editable={!busy}
                      style={{
                        ...label,
                        ...field,
                      }}
                    />
                    {button(
                      forkConfirmed
                        ? "☑ 分岐済み・CLI終了確認"
                        : "□ 分岐済み・CLI終了確認",
                      () => {
                        setForkConfirmed(!forkConfirmed);
                        setForkPlan(null);
                      },
                      forkConfirmed,
                      "分岐済み・CLI終了確認",
                      busy,
                    )}
                    {button(
                      "分岐先を確認",
                      () => void planNativeFork(),
                      false,
                      "分岐先を確認",
                      busy || !forkConfirmed || !forkId,
                    )}
                    {forkPlan && (
                      <>
                        <Text style={{ color: panelWarning, fontSize: 12 }}>
                          新規Devinセッションを同じWorkspaceのサブエージェントとして取り込みます。Provider
                          の再開処理が実行されます。確認は60秒有効です。
                        </Text>
                        <TextInput
                          accessibilityLabel="Fork確認文字"
                          placeholder="FORK"
                          placeholderTextColor={c.foregroundMuted}
                          value={forkText}
                          onChangeText={setForkText}
                          editable={!busy}
                          style={{
                            ...label,
                            ...field,
                          }}
                        />
                        {button(
                          "Native Fork を登録",
                          () => void registerNativeFork(),
                          true,
                          "Native Fork を登録",
                          busy || forkText !== "FORK",
                        )}
                      </>
                    )}
                  </>
                )}
                {button(
                  "戻る",
                  () => {
                    setForkPlan(null);
                    setForkSource(null);
                    setMenuPage("menu");
                  },
                  false,
                  "戻る",
                  busy,
                )}
              </ScrollView>
            )}
            {menuPage === "child" && plan && (
              <>
                <Text style={{ ...label, fontWeight: "700" }}>
                  {plan.devinChild
                    ? "Devin 子セッション"
                    : plan.independent
                      ? "新規セッション（親なし）"
                      : "サブエージェント"}
                </Text>
                <Text style={label}>
                  {plan.devinChild
                    ? "親: "
                    : plan.independent
                      ? "設定の元: "
                      : "親: "}
                  {plan.parent.title}
                </Text>
                <Text style={panelHint}>
                  {plan.parent.projectName ?? plan.parent.project} ·{" "}
                  {plan.parent.branch ?? plan.parent.workspace}
                </Text>
                {!!plan.parent.cwd && (
                  <Text selectable style={panelHint}>
                    フォルダ: {plan.parent.cwd}
                  </Text>
                )}
                {plan.independent ? (
                  <>
                    {caption("Provider")}
                    <View style={{ ...line, flexWrap: "wrap" }}>
                      {(choices?.providers.length
                        ? choices.providers
                        : [plan.provider]
                      ).map((p) =>
                        chip(
                          p,
                          () => pickProvider(p),
                          !profileMode && p === plan.provider,
                          c.accent,
                        ),
                      )}
                      {chip("Paseo プロファイル", pickProfileMode, profileMode, c.accent)}
                    </View>
                    {profileMode ? (
                      <>
                        {caption("エージェントプロファイル")}
                        {!choices || profileLoading ? (
                          <Text style={panelHint}>読み込み中…</Text>
                        ) : (
                          <ScrollView style={{ maxHeight: 150 }}>
                            {choices.profiles.map((profile) => (
                              <View key={profile.id}>
                                {button(
                                  profile.name,
                                  () => void pickProfile(profile),
                                  plan.profile?.id === profile.id,
                                  "プロファイル " + profile.name,
                                  busy,
                                )}
                                <Text style={panelHint}>
                                  {profile.provider} / {profile.model?.trim() || "既定モデル"}
                                </Text>
                              </View>
                            ))}
                          </ScrollView>
                        )}
                        {choices?.profileNote && (
                          <Text style={panelHint}>{choices.profileNote}</Text>
                        )}
                        {choices && !choices.profiles.length && !choices.profileNote && (
                          <Text style={panelHint}>利用可能なエージェントプロファイルがありません</Text>
                        )}
                        {plan.profile && !profileLoading && (
                          <View style={card}>
                            <Text style={label}>{plan.provider} / {plan.model}</Text>
                            <Text style={label}>Mode: {plan.mode ?? "既定"} · Thinking: {plan.thinking ?? "既定"}</Text>
                            <Text style={panelHint}>プロファイルの設定を自動適用します。</Text>
                            {s.inlineProviders.includes(plan.provider) && plan.profile.systemPrompt?.trim() && (
                              <Text style={panelHint}>
                                このプロバイダーにはシステムプロンプトの受け口がないため、プロファイルの指示を最初のメッセージの先頭に付けます（指示が空でも、指示待ちの1ターンが発生します）。
                              </Text>
                            )}
                          </View>
                        )}
                      </>
                    ) : (
                      <>
                      {caption("Model")}
                      {!choices ? (
                        <Text style={panelHint}>読み込み中…</Text>
                      ) : (
                        <ScrollView style={{ maxHeight: 110 }}>
                          <View style={{ ...line, flexWrap: "wrap" }}>
                            {choices.models.map((m) =>
                              chip(
                                m.label,
                                () => pickModel(m.id),
                                m.id === plan.model,
                                c.accent,
                              ),
                            )}
                          </View>
                        </ScrollView>
                      )}
                      {!!choices?.note && (
                        <Text style={{ ...panelHint, color: panelWarning }}>
                          {choices.note}
                        </Text>
                      )}
                      {!!choices?.models.find((m) => m.id === plan.model)
                        ?.thinking.length && (
                        <>
                          {caption("思考の深さ")}
                          <View style={{ ...line, flexWrap: "wrap" }}>
                            {choices!.models
                              .find((m) => m.id === plan.model)!
                              .thinking.map((t) =>
                                chip(
                                  t.label,
                                  () => setPlan({ ...plan, thinking: t.id }),
                                  t.id === plan.thinking,
                                  c.accent,
                                ),
                              )}
                          </View>
                          </>
                    )}
                    {!!choices?.modes.length && (
                      <>
                        {caption("モード")}
                        <View style={{ ...line, flexWrap: "wrap" }}>
                          {choices.modes.map((m) =>
                            chip(
                              m.label,
                              () => setPlan({ ...plan, mode: m.id }),
                              m.id === plan.mode,
                              c.accent,
                            ),
                          )}
                        </View>
                      </>
                    )}
                    </>
                    )}
                  </>
                ) : (
                  <>
                    <Text style={label}>
                      Provider / Model: {plan.provider} / {plan.model}
                    </Text>
                    <Text style={label}>
                      Mode: {plan.mode ?? "既定"} · Thinking:{" "}
                      {plan.thinking ?? "既定"}
                    </Text>
                  </>
                )}
                <Text style={{ color: panelHint.color, fontSize: 12 }}>
                  {plan.devinChild
                    ? "親の要約を引き継ぐ新しいセッションを作ります（Devin の「新しい子セッション」と同じ形式）。サブエージェントではなく、ツリーでは親の下に並びます。"
                    : plan.independent
                      ? "新しい空のエージェントを、この Project の作業フォルダで作ります。指示を空にすれば、会話画面だけが開きます。"
                      : "新規会話。ホストの既定のProvider設定が使用されます。指示を入力すると実行・課金が開始される場合があります。"}
                </Text>
                {plan.devinChild && (
                  <>
                    {caption("親の要約")}
                    <Text style={panelHint}>
                      ページを開くと自動で作成します（「親の要約を作成」で作り直し）。Devin 標準と同じ方式で、親の会話を読み取り、要約専用の別セッションで要約します（親には何も送りません。要約1回分のモデル利用が発生し、数十秒かかります）。自分で書いても、空のままでも作成できます。
                    </Text>
                    <View style={line}>
                      {button(
                        summaryBusy ? "要約を作成中…" : "親の要約を作成",
                        () => void fetchSummary(),
                        false,
                        "親の要約を作成",
                        busy || summaryBusy,
                        "primary",
                      )}
                      {!!devinSummary && (
                        <Text style={panelHint}>{devinSummary.length} 文字</Text>
                      )}
                    </View>
                    <TextInput
                      accessibilityLabel="親の要約"
                      placeholder="要約（任意。ここに書いた内容を最初のメッセージに添付します）"
                      placeholderTextColor={c.foregroundMuted}
                      value={devinSummary}
                      onChangeText={setDevinSummary}
                      multiline
                      style={{
                        ...label,
                        ...field,
                        minHeight: 90,
                        maxHeight: 220,
                        marginTop: 4,
                      }}
                      editable={!busy && !summaryBusy}
                    />
                  </>
                )}
                <TextInput
                  accessibilityLabel="サブエージェント名"
                  placeholder="セッション名（任意）"
                  placeholderTextColor={c.foregroundMuted}
                  value={childTitle}
                  onChangeText={setChildTitle}
                  style={{
                    ...label,
                    ...field,
                    marginTop: 4,
                  }}
                  editable={!busy}
                />
                <TextInput
                  accessibilityLabel="サブエージェントの指示"
                  placeholder={
                    plan.devinChild
                      ? "子セッションで行うこと（最初の指示）"
                      : "最初の指示（任意）"
                  }
                  placeholderTextColor={c.foregroundMuted}
                  value={childPrompt}
                  onChangeText={setChildPrompt}
                  multiline
                  style={{
                    ...label,
                    ...field,
                    minHeight: 48,
                    marginTop: 4,
                  }}
                  editable={!busy}
                />
                <View style={line}>
                  {button("キャンセル", closeMenu, false, "キャンセル", busy)}
                  {button(
                    busy
                      ? "作成中…"
                      : plan.independent
                        ? "新規作成を確定"
                        : "作成を確定",
                    () => void confirmChild(),
                    true,
                    plan.independent ? "新規作成を確定" : "作成を確定",
                    busy ||
                      summaryBusy ||
                      retainedRequest.current ||
                      profileLoading ||
                      (plan.independent && (!plan.model || (profileMode && !plan.profile))),
                  )}
                </View>
              </>
            )}
            {(menuPage === "delete" || menuPage === "archive") && (
              <>
                <Text style={{ color: panelWarning, fontWeight: "600" }}>
                  {lifecyclePlan
                    ? "操作確認"
                    : busy
                      ? "確認中…"
                      : "操作できません"}
                </Text>
                <Text
                  style={{
                    ...label,
                    fontWeight: "700",
                    color:
                      menuPage === "delete" ? c.statusDanger : c.foreground,
                  }}
                >
                  {menuPage === "delete"
                    ? "完全削除（復元不可）"
                    : "アーカイブ"}
                </Text>
                <Text selectable style={{ ...label, fontSize: 12 }}>
                  {d.item?.host} / {d.item?.id}
                </Text>
                {blocked && (
                  <>
                    <Text
                      style={{
                        color: c.statusDanger,
                        fontSize: ink.small,
                        borderLeftWidth: 3,
                        borderLeftColor: c.statusDanger,
                        paddingLeft: 6,
                        marginVertical: 4,
                      }}
                    >
                      {blocked.message}
                    </Text>
                    {!!blocked.tabIds.length &&
                      menuPage === "delete" &&
                      d.item?.archived &&
                      blocked.workspace &&
                      button(
                        "タブを閉じて再確認",
                        () => {
                          // Archived and stopped targets only: closing the tab cannot affect a live run.
                          const layout = client?.workspaceLayout(
                            blocked.workspace!,
                          );
                          for (const id of blocked.tabIds) layout?.close(id);
                          setTimeout(
                            () => void startLifecycle(d, "delete"),
                            400,
                          );
                        },
                        false,
                        "タブを閉じて再確認",
                        busy,
                      )}
                  </>
                )}
                {lifecyclePlan && (
                  <>
                    <Text style={label}>
                      {lifecyclePlan.plan.title} · {lifecyclePlan.plan.state}
                    </Text>
                    {lifecyclePlan.plan.notes.map((n) => (
                      <Text
                        key={n}
                        style={{
                          color: c.statusDanger,
                          fontSize: ink.small,
                          borderLeftWidth: 3,
                          borderLeftColor: c.statusDanger,
                          paddingLeft: 6,
                          marginVertical: 2,
                        }}
                      >
                        {n}
                      </Text>
                    ))}
                    <Text style={{ color: panelWarning, fontSize: 12 }}>
                      対象1件。ほかの端末で同時に操作しないでください。完全削除は必要な記録を保存済みの場合のみ。確認は30秒有効です。
                    </Text>
                    <TextInput
                      accessibilityLabel="操作確認文字"
                      placeholder={lifecyclePlan.request.operation.toUpperCase()}
                      placeholderTextColor={c.foregroundMuted}
                      value={confirmation}
                      onChangeText={setConfirmation}
                      editable={!busy}
                      style={{
                        ...label,
                        ...field,
                      }}
                    />
                    {button(
                      "確定して実行",
                      () => void confirmLifecycle(),
                      false,
                      "確定して実行",
                      busy ||
                        confirmation !==
                          lifecyclePlan.request.operation.toUpperCase(),
                    )}
                  </>
                )}
                {button(
                  "戻る",
                  () => {
                    setLifecyclePlan(null);
                    closeMenu();
                  },
                  false,
                  "戻る",
                  busy,
                )}
              </>
            )}
          </ScrollView>
        </View>
      )}
      {review && (
        <View style={{ padding: 6, backgroundColor: c.surface1 }}>
          <Text style={label}>一括操作（最大10件、表示中の選択のみ）</Text>
          <View style={{ ...line, flexWrap: "wrap" }}>
            {button(
              "一括アーカイブ",
              () => void prepareBatch("archive"),
              false,
              "一括アーカイブ",
              busy,
            )}
            {button(
              "一括完全削除",
              () => void prepareBatch("delete"),
              false,
              "一括完全削除",
              busy,
              "danger",
            )}
          </View>
        </View>
      )}
      {review && (batch.length > 0 || batchOutput.length > 0) && (
        // Over the list, like the other operation pages: only the names scroll, so the
        // confirmation below them can be reached with any number of sessions.
        <View
          nativeID="sbe-batch"
          style={{
            ...card,
            position: "absolute",
            zIndex: 50,
            top: 4,
            left: 4,
            right: 4,
            marginVertical: 0,
            maxHeight: Math.max(220, rootSize.h - 8),
            borderColor: controls.border,
            borderTopWidth: 3,
            borderTopColor: c.accent,
            backgroundColor: controls.panel,
            shadowColor: "#000",
            shadowOpacity: 0.35,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 4 },
            elevation: 8,
          }}
        >
          <Text style={{ ...label, fontWeight: "700", flexShrink: 0 }}>
            {batch.length
              ? (batch[0].request.operation === "archive"
                  ? "一括アーカイブ"
                  : "一括完全削除（復元不可）") +
                " " +
                batch.length +
                "件"
              : "一括操作の結果"}
          </Text>
          <ScrollView
            style={{ flexGrow: 0, flexShrink: 1, minHeight: 0, marginVertical: 4 }}
            keyboardShouldPersistTaps="handled"
          >
            {batch.map((x) => (
              <View key={x.plan.token} style={{ paddingVertical: 3 }}>
                <Text style={label}>{x.plan.title}</Text>
                <Text selectable style={panelHint}>
                  {x.request.id}
                </Text>
                {x.plan.notes.map((n) => (
                  <Text key={n} style={{ ...panelHint, color: panelWarning }}>
                    {n}
                  </Text>
                ))}
              </View>
            ))}
            {batchOutput.map((x, i) => (
              <Text key={i} style={label}>
                {x}
              </Text>
            ))}
          </ScrollView>
          <View style={{ flexShrink: 0 }}>
            {!!batch.length && (
              <>
                <Text style={{ ...label, fontWeight: "600" }}>
                  確認文字 {batch[0].request.operation.toUpperCase()} を入力
                </Text>
                <Text style={panelHint}>確認は30秒有効です。</Text>
                <TextInput
                  accessibilityLabel="一括確認文字"
                  placeholder={batch[0].request.operation.toUpperCase()}
                  placeholderTextColor={c.foregroundMuted}
                  value={batchText}
                  onChangeText={setBatchText}
                  editable={!busy}
                  autoCapitalize="characters"
                  style={{ ...label, ...field, marginVertical: 4, minHeight: 36 }}
                />
              </>
            )}
            <View style={line}>
              {button(
                batch.length ? "キャンセル" : "閉じる",
                () => {
                  setBatch([]);
                  setBatchText("");
                  setBatchOutput([]);
                },
                false,
                batch.length ? "一括操作をキャンセル" : "一括操作の結果を閉じる",
                busy,
              )}
              {!!batch.length &&
                button(
                  busy ? "実行中…" : "一括実行",
                  () => void runBatch(),
                  false,
                  "一括実行",
                  busy || batchText !== batch[0].request.operation.toUpperCase(),
                  batch[0].request.operation === "delete" ? "danger" : "primary",
                )}
            </View>
          </View>
        </View>
      )}
      {review ? (
        <FlatList
          data={selected}
          keyExtractor={(id) => id}
          renderItem={({ item: id }) => {
            const a = rows.get(id)?.item;
            return (
              <View>
                <Text selectable style={label}>
                  {visible.has(id) ? "" : "表示外 "}
                  {id} {a?.title} {a?.project} {a?.workspace}{" "}
                  {a?.state ?? "未取得"} {rows.get(id)?.warning} 子孫{" "}
                  {Object.values(rows.get(id)?.counts ?? {}).reduce(
                    (a, b) => a + b,
                    0,
                  )}{" "}
                  {s.pins.includes(id) || s.locks.includes(id) ? "保護" : ""}{" "}
                  {checks.get(id)}
                </Text>
                {button("解除", () => {
                  const row = rows.get(id);
                  if (row) change(toggleOne, row);
                  else select(toggle(selected, id));
                })}
              </View>
            );
          }}
        />
      ) : (
        <FlatList
          data={data}
          renderItem={render}
          keyExtractor={(r) => r.key}
          ListEmptyComponent={<Text style={label}>該当なし / 未取得</Text>}
        />
      )}
      <View style={line}>
        {button(
          review
            ? "一覧へ"
            : "選択 " +
                selected.length +
                "（表示外 " +
                selected.filter((id) => !visible.has(id)).length +
                "）",
          () => preview(!review),
          review,
        )}
        {button("全解除", () => {
          stepped.current = [];
          select([]);
          preview(false);
        })}
      </View>
      <Text
        style={{
          ...hint,
          borderTopWidth: 1,
          borderTopColor: c.surface2,
          paddingVertical: 5,
        }}
      >
        操作はサブエージェントのいない対象に限定。同時操作は避けてください。復元は標準履歴から。
      </Text>
    </View>
  );
}
// Settings → Plugins → Devin Sidebar Enhanced for Paseo. Same device settings as the sidebar's 表示設定 panel.
// A button in the new-session composer: Paseo's own model picker applies a profile, but a
// provider without a system-prompt field (Devin) never receives the profile's prompt. The
// button puts it at the start of the prompt, where the user can see and edit it.
function ProfileInstructionsItem({ theme, host }: PluginComposerItemProps) {
  const c = theme.colors;
  const controls = controlColors(c);
  const composer = useComposer();
  const settings = useSettings(prefs);
  const providers =
    settings.status === "ready"
      ? settings.values.inlineProviders
      : DEFAULT_INLINE_PROVIDERS;
  const provider = composer.agent.provider;
  const active =
    composer.context !== "agent" && !!provider && providers.includes(provider);
  const [profiles, setProfiles] = useState<AgentProfile[] | null>(null);
  useEffect(() => {
    if (!active) return;
    let live = true;
    getPaseoClient(host.id)
      .config.get()
      .then(
        ({ config }) => live && setProfiles(config.agentProfiles ?? []),
        () => live && setProfiles([]),
      );
    return () => {
      live = false;
    };
  }, [active, host.id]);
  if (!active) return null;
  const same = (p: AgentProfile) =>
    (!p.model || p.model === composer.agent.model) &&
    (!p.modeId || p.modeId === composer.agent.mode) &&
    (!p.thinkingOptionId || p.thinkingOptionId === composer.agent.thinking);
  const mine = (profiles ?? [])
    .filter((p) => p.provider === provider && p.systemPrompt?.trim())
    .sort((a, b) => Number(same(b)) - Number(same(a)));
  if (!mine.length) return null;
  // One fixed-size pill per profile, with no list and no text that changes: the toolbar measures
  // its items and hides one that grows, so a popup list or a changing label made the button vanish.
  const current = (p: AgentProfile) =>
    composer.prompt.includes("Paseo agent profile '" + p.name + "' instructions");
  return (
    <View style={{ flexDirection: "row", gap: 6, flexShrink: 0 }}>
      {mine.map((p) => (
        <Pressable
          key={p.id}
          accessibilityRole="button"
          accessibilityLabel={"プロファイル指示 " + p.name}
          onPress={() =>
            composer.setPrompt(
              insertProfileInstructions(
                composer.prompt,
                profileInstructionBlock(p.name, p.systemPrompt ?? ""),
              ),
            )
          }
          style={{
            borderWidth: current(p) ? 2 : 1,
            borderColor: current(p) || same(p) ? c.accent : controls.border,
            backgroundColor: current(p) ? c.accent : controls.button,
            borderRadius: 999,
            paddingHorizontal: 10,
            paddingVertical: 4,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: current(p) ? "#ffffff" : c.foreground,
              fontSize: 12,
              fontWeight: "600",
            }}
          >
            {"指示: " + p.name}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function SettingsScreen({ theme }: PluginSurfaceProps) {
  const c = theme.colors;
  const controls = controlColors(c);
  const settings = useSettings(prefs);
  const ready = settings.status === "ready";
  const s = ready ? settings.values : schema.parse({});
  const save = (change: Partial<typeof s>) => {
    if (settings.status === "ready" && !settings.saving)
      void settings.save({ ...s, ...change }, settings.revision);
  };
  const toggleRow = (
    title: string,
    body: string,
    on: boolean,
    change: Partial<typeof s>,
  ) => (
    <View
      key={title}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingVertical: 12,
        paddingHorizontal: 14,
        borderBottomWidth: 1,
        borderBottomColor: c.surface2,
      }}
    >
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>
          {title}
        </Text>
        <Text
          style={{
            color: c.foregroundMuted,
            fontSize: 12.5,
            lineHeight: 18,
            marginTop: 2,
          }}
        >
          {body}
        </Text>
      </View>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={title}
        accessibilityState={{ checked: on }}
        disabled={!ready}
        onPress={() => save(change)}
        style={{
          width: 44,
          height: 26,
          borderRadius: 13,
          padding: 2,
          justifyContent: "center",
          backgroundColor: on ? c.accent : controls.button,
          borderWidth: 1,
          borderColor: on ? c.accent : controls.border,
          opacity: ready ? 1 : 0.65,
        }}
      >
        <View
          style={{
            width: 20,
            height: 20,
            borderRadius: 10,
            backgroundColor: "#ffffff",
            alignSelf: on ? "flex-end" : "flex-start",
          }}
        />
      </Pressable>
    </View>
  );
  const group = (title: string, children: React.ReactNode) => (
    <View style={{ marginBottom: 20 }}>
      <Text
        style={{
          color: c.foregroundMuted,
          fontSize: 12,
          fontWeight: "700",
          letterSpacing: 0.8,
          marginBottom: 6,
        }}
      >
        {title}
      </Text>
      <View
        style={{
          backgroundColor: c.surface1,
          borderWidth: 1,
          borderColor: c.surface2,
          borderRadius: 10,
          overflow: "hidden",
        }}
      >
        {children}
      </View>
    </View>
  );
  const stepper = (delta: number, label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={"字下げ " + label}
      disabled={!ready}
      onPress={() =>
        save({ indent: Math.min(24, Math.max(8, s.indent + delta)) })
      }
      style={{
        width: 30,
        height: 30,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: controls.border,
        backgroundColor: controls.button,
        opacity: ready ? 1 : 0.65,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Text style={{ color: c.foreground, fontSize: 16 }}>{label}</Text>
    </Pressable>
  );
  return (
    <ScrollView contentContainerStyle={{ padding: 24, maxWidth: 680 }}>
      <Text style={{ color: c.foreground, fontSize: 20, fontWeight: "700" }}>
        Devin Sidebar Enhanced for Paseo
      </Text>
      <Text
        style={{
          color: c.foregroundMuted,
          fontSize: 13.5,
          lineHeight: 20,
          marginTop: 4,
          marginBottom: 18,
        }}
      >
        この端末のサイドバーの表示と動作を設定します。ここでの変更はセッションや他の端末には作用しません。
      </Text>
      {!ready && (
        <Text style={{ color: c.statusWarning, marginBottom: 12 }}>
          設定を取得できません。保存できない状態です。
        </Text>
      )}
      {group(
        "表示",
        <>
          {toggleRow(
            "Workspace 階層で表示",
            "Project の下に Workspace（ブランチ）の階層を挟みます。",
            s.workspace,
            { workspace: !s.workspace },
          )}
          {toggleRow(
            "大きい文字と行高",
            "サイドバーの文字と行の高さを拡大します。",
            s.large,
            { large: !s.large },
          )}
          {toggleRow(
            "情報バッジ",
            "Provider・Model・Thinking・ブランチ・最終活動を行の下に小さく表示します。",
            s.badges,
            { badges: !s.badges },
          )}
          {toggleRow(
            "状態文字",
            "状態の色ドットの横に RUN / ERROR などの文字も表示します。",
            s.showStateText,
            { showStateText: !s.showStateText },
          )}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              padding: 14,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}
              >
                字下げ
              </Text>
              <Text
                style={{
                  color: c.foregroundMuted,
                  fontSize: 12.5,
                  marginTop: 2,
                }}
              >
                親子の階層ごとの字下げ幅（{s.indent}px）。
              </Text>
            </View>
            <View style={{ flexDirection: "row", gap: 6 }}>
              {stepper(-2, "−")}
              {stepper(2, "＋")}
            </View>
          </View>
        </>,
      )}
      {group(
        "動作",
        <>
          {toggleRow(
            "サブエージェントを自動でタブに開く",
            "現在の Workspace で作られた新しい子を背景タブで開きます。フォーカスは動きません。",
            s.autoOpen,
            { autoOpen: !s.autoOpen },
          )}
          {toggleRow(
            "セッションを最終実行順に並べる",
            "同じ階層のセッションを、最後に動いた順（新しい順）に並べます。OFF にすると手動の並び順になります。",
            s.byActivity,
            { byActivity: !s.byActivity },
          )}
          {toggleRow(
            "タブ順をツリーに同期",
            "同じ Workspace のセッション順を、既存のタブ順に合わせます（タブ→ツリーの一方向）。",
            s.syncTabOrder,
            { syncTabOrder: !s.syncTabOrder },
          )}
        </>,
      )}
      {group(
        "プロファイルの指示",
        <View style={{ padding: 14, gap: 6 }}>
          <Text style={{ color: c.foreground, fontSize: 14, fontWeight: "600" }}>
            最初のメッセージに指示を付けるプロバイダー
          </Text>
          <Text
            style={{ color: c.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}
          >
            システムプロンプトの受け口がないプロバイダーのID（カンマ区切り）。Paseo
            はプロファイルの指示を保存するだけで、これらのモデルには届きません。ここに挙げたプロバイダーでは、子セッションの作成と新規セッションの入力欄のボタンが、指示を最初のメッセージの先頭に付けます。既定は devin-acp です。
          </Text>
          <TextInput
            accessibilityLabel="指示を付けるプロバイダー"
            defaultValue={s.inlineProviders.join(", ")}
            editable={ready}
            onEndEditing={(e) => {
              const next = Array.from(
                new Set(
                  e.nativeEvent.text
                    .split(/[,\s]+/)
                    .map((x) => x.trim())
                    .filter(Boolean),
                ),
              );
              if (JSON.stringify(next) !== JSON.stringify(s.inlineProviders))
                save({ inlineProviders: next });
            }}
            style={{
              color: c.foreground,
              backgroundColor: controls.field,
              borderWidth: 1,
              borderColor: controls.border,
              borderRadius: 8,
              paddingHorizontal: 10,
              paddingVertical: 7,
              fontSize: 13,
            }}
          />
        </View>,
      )}
      <Text
        style={{ color: c.foregroundMuted, fontSize: 12.5, lineHeight: 18 }}
      >
        安全性: 会話タブの
        ×・中クリック・ショートカットは、アーカイブや停止ではなく「非表示」として扱います。破壊的操作は確認画面のあとにだけ実行されます。
      </Text>
    </ScrollView>
  );
}
const openActivity = (layout: PluginWorkspaceLayout) =>
  void layout.open(
    { panelId: "activity" },
    { placement: { type: "explorer" } },
  );
const agentOf = (t: PluginLayoutTab | undefined) =>
  t?.panelId === "paseo/agent" && typeof t.params.agentId === "string"
    ? t.params.agentId
    : "";
// The right side panel's activity tab. It follows the focused session; while a file or a terminal
// has the focus, the last session stays.
function ActivityTab({
  theme,
  host,
  workspaceId,
  navigation,
  tabs,
}: PluginWorkspacePanelProps & { tabs: Tabs }) {
  const c = theme.colors;
  const size = {
    base: theme.fontSize?.base ?? 14,
    sm: theme.fontSize?.sm ?? 12,
  };
  const layout = useWorkspaceLayout(workspaceId);
  const focused = useWorkspaceLayout(workspaceId, (l) =>
    agentOf(l.tabs.find((t) => t.id === l.focusedTabId)),
  );
  const shown = useWorkspaceLayout(workspaceId, (l) => {
    for (const p of l.panes) {
      const id = agentOf(l.tabs.find((t) => t.id === p.activeTabId));
      if (p.kind === "main" && id) return id;
    }
    return "";
  });
  const last = React.useRef("");
  if (focused) last.current = focused;
  const id = last.current || shown;
  const agent = useAgent(id, (a) =>
    JSON.stringify({
      title: a.title || a.id,
      provider: a.provider,
      cwd: a.cwd,
      running: ["RUN", "INPUT"].includes(status(a, true)),
    }),
  );
  // The parent links set in the session list count as well.
  const tree = useSettings(prefs);
  const parents = tree.status === "ready" ? tree.values.parents : {};
  const running = useAgents({
    groupBy: (a) =>
      a.ref.hostId === host.id && ["RUN", "INPUT", "BG"].includes(status(a, true))
        ? JSON.stringify([
            a.ref.id,
            a.title || a.ref.id,
            a.parentAgent?.hostId === host.id ? a.parentAgent.id : "",
          ])
        : "",
  });
  const subsessions = running.flatMap((g) => {
    if (!g.key) return [];
    const [child, title, parent] = JSON.parse(String(g.key)) as string[];
    const owner = parents[key(host.id, child)] ?? key(host.id, parent);
    return child !== id && owner === key(host.id, id)
      ? [{ id: child, title }]
      : [];
  });
  const online = useHosts().some(
    (h) => h.serverId === host.id && h.status === "online",
  );
  const doc = useSettings(activityPrefs);
  const stored: ActivityView =
    doc.status === "ready"
      ? doc.values
      : {
          tasksOpen: true,
          outputsOpen: true,
          connectionsOpen: true,
          changesOpen: false,
          rulesOpen: false,
          skillsOpen: false,
          mcpOpen: false,
          shares: {},
        };
  // Changes show at once and are saved as soon as no other save is running.
  const [local, setLocal] = useState<Partial<ActivityView>>({});
  const view = { ...stored, ...local };
  const unsaved = React.useRef(false);
  useEffect(() => {
    if (!unsaved.current || doc.status !== "ready" || doc.saving) return;
    unsaved.current = false;
    void doc.save({ ...doc.values, ...local }, doc.revision).then((ok) => {
      // Saved: the document leads again, so other workspaces' tabs stay in step.
      if (ok && !unsaved.current) setLocal({});
    });
  }, [doc, local]);
  if (!id || !agent)
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 16 }}>
        <Text style={{ color: c.foregroundMuted, fontSize: size.base, textAlign: "center" }}>
          セッションを開くと、変更・実行中のタスク・成果物などを表示します
        </Text>
      </View>
    );
  const info = JSON.parse(agent) as {
    title: string;
    provider: string;
    cwd: string | null;
    running: boolean;
  };
  return (
    <ActivityPanel
      key={key(host.id, id)}
      agent={{
        host: host.id,
        id,
        title: info.title,
        provider: info.provider,
        cwd: info.cwd ?? "",
        running: info.running,
        reportsTasks: !isDevinProvider(info.provider),
      }}
      subsessions={subsessions}
      online={online}
      view={view}
      onView={(change) => {
        unsaved.current = true;
        setLocal((old) => ({ ...old, ...change }));
      }}
      onOpenAgent={(child) => {
        navigation?.openAgent({ serverId: host.id, agentId: child });
        tabs.reveal(host.id, child);
      }}
      onOpenFile={(path) => {
        // Beside the conversation, not in whichever pane has the focus (a terminal, for one).
        const pane = layout
          .get()
          .panes.find(
            (p) =>
              p.kind === "main" &&
              p.tabIds.some(
                (t) => agentOf(layout.get().tabs.find((x) => x.id === t)) === id,
              ),
          );
        layout.open(
          { panelId: "paseo/file", params: { path } },
          pane && { placement: { type: "pane", paneId: pane.id } },
        );
      }}
      colors={c}
      size={size}
    />
  );
}
export default function contribute(client: PluginClientContext) {
  if (
    typeof client.addSidebarView !== "function" ||
    ![useAgents, useWorkspaces, useHosts, useSettings].every(
      (f) => typeof f === "function",
    )
  )
    return;

  if (
    typeof document === "undefined" ||
    typeof client.addWorkspacePanel !== "function" ||
    typeof useActionScope !== "function"
  )
    return client.addSidebarView({
      id: "sessions",
      title: "Devin Sidebar Enhanced for Paseo",
      Component: Sidebar,
    });
  const tabs = createTabs(client);
  function Protected(props: PluginSidebarViewProps) {
    const doc = useSettings(visibility);
    const rev = useSyncExternalStore(tabs.subscribe, tabs.version);
    useEffect(() => {
      if (
        doc.status !== "ready" ||
        doc.saving ||
        doc.saveError ||
        tabs.conflict()
      )
        return;
      tabs.load(doc.values.entries);
      const { entries } = visibility.schema.parse({
        entries: Array.from(tabs.hidden.values()),
      });
      if (JSON.stringify(entries) !== JSON.stringify(doc.values.entries))
        void doc.save({ entries }, doc.revision);
    }, [
      rev,
      doc.status,
      doc.status === "ready" ? doc.revision : null,
      doc.saving,
    ]);
    useActionScope("chat", {
      active: !!props.active.agent && !tabs.conflict(),
    });
    return <Sidebar {...props} tabs={tabs} client={client} />;
  }
  const cleanup = [
    ...(typeof client.addComposerItem === "function"
      ? [
          client.addComposerItem({
            id: "profile-instructions",
            Component: ProfileInstructionsItem,
          }),
        ]
      : []),
    client.addSettingsScreen({
      id: "settings",
      title: "Sidebar Enhanced",
      icon: "List",
      Component: SettingsScreen,
    }),
    client.addScreen({
      id: "restore",
      title: "保管セッションの復元",
      Component: ({ params, navigation, theme }) => (
        <View style={{ padding: 28, maxWidth: 560 }}>
          <View
            style={{
              backgroundColor: theme.colors.surface1,
              borderWidth: 1,
              borderColor: theme.colors.surface2,
              borderLeftWidth: 4,
              borderLeftColor: theme.colors.accent,
              borderRadius: 10,
              padding: 20,
            }}
          >
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 12,
                fontWeight: "700",
                letterSpacing: 0.8,
              }}
            >
              保管セッション
            </Text>
            <Text
              style={{
                color: theme.colors.foreground,
                fontSize: 22,
                fontWeight: "700",
                marginTop: 4,
              }}
            >
              {params.title}
            </Text>
            <Text
              style={{
                color: theme.colors.foregroundMuted,
                fontSize: 14,
                lineHeight: 21,
                marginVertical: 12,
              }}
            >
              本体のアーカイブ解除画面から復元します。同じセッションIDのまま戻ります。
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                navigation?.openAgent({
                  serverId: params.host,
                  agentId: params.id,
                  focusHost: true,
                })
              }
              disabled={!navigation || !params.id || !params.host}
              style={{
                alignSelf: "flex-start",
                borderWidth: 1,
                borderColor: theme.colors.accent,
                backgroundColor: controlColors(theme.colors).button,
                borderRadius: 8,
                paddingHorizontal: 14,
                paddingVertical: 8,
              }}
            >
              <Text
                style={{
                  color: theme.colors.foreground,
                  fontSize: 14,
                  fontWeight: "700",
                }}
              >
                保管済みチャットを開く
              </Text>
            </Pressable>
          </View>
        </View>
      ),
    }),
    client.addWorkspacePanel({
      id: "overview",
      title: "セッション一覧",
      icon: "List",
      locations: ["workspace"],
      params: z.object({ pane: z.string() }),
      identity: (p) => p.pane,
      Component: function Overview({ theme, workspaceId, params, host }) {
        const layout = useWorkspaceLayout(workspaceId);
        const openTabs = useWorkspaceLayout(workspaceId, (s) => s.tabs);
        useSyncExternalStore(tabs.subscribe, tabs.version);
        const available = openTabs.filter(
          (t) =>
            t.paneId === params.pane &&
            t.panelId === "paseo/agent" &&
            tabs.hidden.has(key(host.id, t.params.agentId)),
        );
        const c = theme.colors;
        return (
          <View style={{ padding: 32, flex: 1, maxWidth: 640 }}>
            <Text
              style={{
                fontSize: 12,
                fontWeight: "700",
                letterSpacing: 0.8,
                color: c.accent,
              }}
            >
              DEVIN SIDEBAR ENHANCED FOR PASEO
            </Text>
            <Text
              style={{
                fontSize: 22,
                color: c.foreground,
                fontWeight: "700",
                marginTop: 4,
              }}
            >
              {available.length ? "タブを隠しました" : "セッション一覧"}
            </Text>
            <Text
              style={{
                marginTop: 8,
                marginBottom: 18,
                fontSize: 14,
                lineHeight: 21,
                color: c.foregroundMuted,
              }}
            >
              サイドバーのセッション名を選ぶと、同じ会話に戻れます。
            </Text>
            <FlatList
              data={available}
              keyExtractor={(item) => item.id}
              renderItem={({ item }) => (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const latest = layout
                      .get()
                      .tabs.find((t) => t.id === item.id);
                    if (
                      latest?.panelId === "paseo/agent" &&
                      latest.params.agentId === item.params.agentId &&
                      latest.paneId === params.pane
                    )
                      layout.focus(item.id);
                  }}
                  style={{
                    backgroundColor: controlColors(c).button,
                    borderWidth: 1,
                    borderColor: controlColors(c).border,
                    borderLeftWidth: 3,
                    borderLeftColor: c.accent,
                    borderRadius: 8,
                    padding: 14,
                    marginBottom: 6,
                  }}
                >
                  <Text
                    style={{ color: c.foreground, fontSize: 14 }}
                    numberOfLines={1}
                  >
                    再表示　{item.title}
                  </Text>
                </Pressable>
              )}
            />
          </View>
        );
      },
    }),
    client.addWorkspacePanel({
      id: "activity",
      title: "アクティビティ",
      icon: "Activity",
      locations: ["explorer"],
      Component: (props) => <ActivityTab {...props} tabs={tabs} />,
    }),
    client.addCommandCenterItem({
      id: "open-activity",
      title: "アクティビティを右パネルに開く",
      icon: "Activity",
      context: "workspace",
      onSelect: ({ workspaceLayout }) => openActivity(workspaceLayout),
    }),
    client.addAction({
      id: "hide",
      title: "会話タブを隠す",
      context: "global",
      run: () => tabs.hide(),
    }),
    ...["Ctrl+W", "Alt+Shift+W"].map((combo, i) =>
      client.addKeybinding({
        id: "hide-" + i,
        action: "hide",
        combo,
        when: { scope: "chat" },
      }),
    ),
    client.addSidebarView({
      id: "sessions",
      title: "Devin Sidebar Enhanced for Paseo",
      Component: Protected,
    }),
    tabs.install(),
  ];
  return () => {
    for (const fn of cleanup.reverse()) void fn();
  };
}
