import type {
  PluginClientContext,
  PluginWorkspaceLayout,
  PluginLayoutTab,
  WorkspaceRef,
} from "@getpaseo/plugin/client";
import { key } from "./tree.ts";

const overview = "paseo-sidebar-enhanced/overview";
const other = () =>
  document.querySelector("style[data-paseo-safe-tabs-style]") !== null;
type Entry = {
  host: string;
  workspace: string;
  pane: string;
  tab: string;
  agent: string;
};
const isAgent = (t: PluginLayoutTab) =>
  t.panelId === "paseo/agent" && typeof t.params.agentId === "string";
export function createTabs(client: PluginClientContext) {
  const hidden = new Map<string, Entry>();
  const listeners = new Set<() => void>();
  let revision = 0,
    problem = "",
    current: WorkspaceRef | null = null,
    layout: PluginWorkspaceLayout | undefined;
  let unsubscribe: (() => void) | undefined,
    style: HTMLStyleElement | undefined;
  let busy = false,
    loaded = false;
  function emit() {
    revision++;
    if (style) {
      const rules: string[] = [];
      if (current && !other() && client.sidebarView.isActive("sessions"))
        for (const h of hidden.values()) {
          if (current.hostId !== h.host || current.id !== h.workspace) continue;
          const selector = CSS.escape("workspace-tab-agent_" + h.agent);
          rules.push(
            '[data-testid="workspace-tabs-scroll"] > div > *:has([data-testid="' +
              selector +
              '"]:not([aria-selected="true"])){display:none!important}',
          );
        }
      style.textContent = rules.join("\n");
    }
    for (const f of listeners) f();
  }
  function fail(message: string) {
    problem = message;
    emit();
  }
  function refresh() {
    if (!layout || !current || busy) return;
    const s = layout.get();
    let changed = false;
    for (const [k, h] of hidden) {
      if (h.host !== current.hostId || h.workspace !== current.id) continue;
      const t = s.tabs.find(
        (a) => a.id === h.tab && isAgent(a) && a.params.agentId === h.agent,
      );
      if (
        !t ||
        t.paneId !== h.pane ||
        s.panes.some((p) => p.activeTabId === t.id)
      ) {
        hidden.delete(k);
        changed = true;
      }
    }
    if (changed) emit();
  }
  function attach(w: WorkspaceRef | null) {
    if (current?.hostId === w?.hostId && current?.id === w?.id) return;
    unsubscribe?.();
    layout = undefined;
    current = w;
    problem = "";
    if (w)
      try {
        layout = client.workspaceLayout(w.id);
        unsubscribe = layout.subscribe(refresh);
        refresh();
      } catch {
        problem = "レイアウト取得不可";
      }
    emit();
  }
  function load(entries: Entry[]) {
    if (loaded) return;
    loaded = true;
    for (const h of entries) {
      const k = key(h.host, h.agent);
      if (!hidden.has(k)) hidden.set(k, h);
    }
    refresh();
    emit();
  }
  function hide(agent?: string) {
    if (busy) return;
    if (!layout || !current || other()) {
      fail("タブ保護を利用できません");
      return;
    }
    busy = true;
    try {
      const state = layout.get();
      const matching = state.tabs.filter(
        (t) =>
          isAgent(t) &&
          (agent ? t.params.agentId === agent : t.id === state.focusedTabId),
      );
      const tab = matching[0];
      const pane = state.panes.find(
        (p) => p.kind === "main" && p.id === tab?.paneId,
      );
      if (matching.length !== 1 || !pane || tab.modified) throw Error();
      const id = String(tab.params.agentId),
        k = key(current.hostId, id);
      if (hidden.has(k)) return;
      if (pane.activeTabId === tab.id) {
        const candidates = pane.tabIds
          .map((x) => state.tabs.find((t) => t.id === x))
          .filter(
            (t): t is PluginLayoutTab =>
              !!t &&
              t.id !== tab.id &&
              (!isAgent(t) ||
                !hidden.has(key(current!.hostId, t.params.agentId))),
          );
        const next =
          candidates.find((t) => t.panelId !== overview) ?? candidates[0];
        if (next) layout.focus(next.id);
        else
          layout.open(
            { panelId: "overview", params: { pane: pane.id } },
            { placement: { type: "pane", paneId: pane.id } },
          );
      }
      const after = layout.get();
      if (
        !after.panes.some(
          (p) => p.id === pane.id && p.activeTabId && p.activeTabId !== tab.id,
        ) ||
        after.focusedTabId === tab.id
      )
        throw Error();
      hidden.set(k, {
        host: current.hostId,
        workspace: current.id,
        pane: pane.id,
        tab: tab.id,
        agent: id,
      });
      problem = "";
      emit();
    } catch {
      fail("タブを隠せませんでした。保管操作は行っていません。");
    } finally {
      busy = false;
    }
  }
  function reveal(host: string, id: string) {
    if (hidden.delete(key(host, id))) emit();
  }
  function capture(e: MouseEvent | KeyboardEvent) {
    if (
      !client.sidebarView.isActive("sessions") ||
      other() ||
      !(e.target instanceof Element)
    )
      return;
    const node = e.target.closest(
      '[data-testid^="workspace-agent-close-"],[data-testid^="workspace-tab-context-"],[data-testid^="workspace-tab-menu-"],[data-testid^="workspace-tab-agent_"]',
    );
    const test = node?.getAttribute("data-testid") ?? "";
    const middle = e instanceof MouseEvent && e.button === 1;
    const menu = /^workspace-tab-(?:context|menu)-agent_(.+)-close$/.exec(test);
    const bulk =
      /^workspace-tab-(?:context|menu)-.+-close-(others|left|right|above|below)$/.test(
        test,
      );
    const id =
      menu?.[1] ??
      /^workspace-agent-close-(.+)$/.exec(test)?.[1] ??
      (middle ? /^workspace-tab-agent_(.+)$/.exec(test)?.[1] : undefined);
    if (!id && !bulk) return;
    if (e instanceof KeyboardEvent && e.key !== "Enter" && e.key !== " ")
      return;
    if (e instanceof MouseEvent && e.button > 1) return;
    if (bulk && !layout?.get().tabs.some(isAgent)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!["click", "auxclick", "keydown"].includes(e.type)) return;
    if (bulk) fail("一括で閉じる操作を停止しました。個別に隠してください。");
    else hide(id);
    if (menu || bulk)
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
        }),
      );
  }
  function install() {
    style = document.createElement("style");
    document.head.appendChild(style);
    const release = client.sidebarView.subscribe(() => {
      if (!client.sidebarView.isActive("sessions")) attach(null);
      emit();
    });
    const types = [
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "click",
      "auxclick",
      "keydown",
    ] as const;
    for (const name of types) window.addEventListener(name, capture, true);
    return () => {
      void release();
      for (const name of types) window.removeEventListener(name, capture, true);
      unsubscribe?.();
      style?.remove();
      style = undefined;
      current = null;
      layout = undefined;
      hidden.clear();
      listeners.clear();
    };
  }
  return {
    install,
    attach,
    load,
    hide,
    reveal,
    hidden,
    problem: () => problem,
    conflict: other,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    version: () => revision,
  };
}
export type Tabs = ReturnType<typeof createTabs>;
