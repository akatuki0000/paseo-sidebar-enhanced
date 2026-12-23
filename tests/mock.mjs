import ts from "typescript";
import React from "react";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as tree from "../client/tree.ts";
import * as selection from "../client/selection.ts";
import * as adapter from "../client/adapter.ts";
import * as policy from "../client/policy.ts";
import { z } from "zod";
export function renderMock(f) {
  const code = ts.transpileModule(readFileSync("index.client.tsx", "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  let online = true,
    view,
    disposed = false,
    opened = [];
  const group = (data, g) => data.map((a) => ({ key: g(a), items: [a.ref] }));
  const ref = (hostId, id) => ({ hostId, id });
  const agents = f.agents
    .filter((a) => !a.archived)
    .map((a) => ({
      ...a,
      ref: ref(a.host, a.id),
      workspace: ref(a.host, tree.key(a.project, a.workspace)),
      parentAgent: a.parent ? ref(a.host, a.parent) : null,
      backgroundWork: { count: 0 },
      status: { RUN: "running", CLOSED: "closed" }[a.state] || "idle",
      attentionReason:
        a.state === "INPUT"
          ? "permission"
          : a.state === "TURN END"
            ? "finished"
            : null,
    }));
  const spaces = agents.map((a) => ({
    ref: a.workspace,
    project: ref(a.host, a.project),
    projectDisplayName: f.projects.find((p) => p.id === a.project).name,
  }));
  const sdk = {
    useAgents: (q) => group(agents, q.groupBy),
    useWorkspaces: (q) => group(spaces, q.groupBy),
    useProjects: () => [],
    useHosts: () => [
      { serverId: "home-demo", status: online ? "online" : "offline" },
    ],
    useSubscription: () => ({ status: "live" }),
    useWorkspaceLayout: (_id, select) => (select ? select({ tabs: [], panes: [] }) : []),
    useRpc: () => async () => {},
    useSettings: (d) => ({ status: "ready", values: d.schema.parse({}) }),
  };
  const modules = {
    react: {
      default: {
        ...React,
        useRef: (v) => ({ current: v }),
        useCallback: (f) => f,
      },
      useLayoutEffect: () => {},
      useEffect: () => {},
      useSyncExternalStore: (_, read) => read(),
      useMemo: (f) => f(),
      useState: (v) => [v, () => {}],
    },
    "react-native": Object.fromEntries(
      ["Text", "View", "FlatList", "Pressable", "TextInput"].map((x) => [x, x]),
    ),
    "@getpaseo/plugin": { defineSettings: (x) => x },
    "@getpaseo/plugin/client": sdk,
    "@getpaseo/plugin/client/ui": { copyText: async () => {}, ProviderIcon: () => null },
    zod: { z },
    "./shared/protection.ts": {
      protection: {
        schema: z.object({ ids: z.array(z.string()).default([]) }),
      },
    },
    "./shared/children.ts": {},
    "./shared/quota.ts": {},
    "./shared/native-fork.ts": {},
    "./shared/devin.ts": { iconProvider: (p) => p, isDevinProvider: () => false, isDabProvider: (p) => ["devin-dab", "devin-dab-review"].includes(p) },
    "./client/history.ts": {},
    "./shared/lifecycle.ts": {},
    "./client/tabs.ts": {},
    "./client/activity-panel.tsx": { ActivityPanel: () => null },
    "./client/operations.ts": {},
    "./client/tree.ts": tree,
    "./client/selection.ts": selection,
    "./client/adapter.ts": adapter,
    "./client/policy.ts": policy,
  };
  const exports = {};
  new Function("require", "exports", code)((k) => {
    assert(k in modules, k);
    return modules[k];
  }, exports);
  assert.equal(exports.default({}), undefined);
  const cleanup = exports.default({
    addSidebarView: (v) => {
      view = v;
      return () => (disposed = true);
    },
  });
  const actions = new Map();
  function html(el) {
    if (Array.isArray(el)) return el.map(html).join("");
    if (el == null || typeof el === "boolean") return "";
    if (typeof el !== "object")
      return String(el).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
    const { type, props: p } = el;
    if (type === "FlatList")
      return p.data.map((item) => html(p.renderItem({ item }))).join("");
    const content = p.placeholder || html(p.children);
    if (p.onPress && !p.accessibilityLabel) actions.set(content, p.onPress);
    const css = Object.entries(p.style || {})
      .map(
        ([k, v]) =>
          k
            .replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())
            .replace("padding-horizontal", "padding-inline")
            .replace("padding-vertical", "padding-block") +
          ":" +
          v +
          (typeof v === "number" && !["flex", "opacity"].includes(k)
            ? "px"
            : ""),
      )
      .join(";");
    return (
      '<div style="' +
      (p.style?.flexDirection ? "display:flex;" : "") +
      css +
      '">' +
      content +
      "</div>"
    );
  }
  function draw() {
    actions.clear();
    return html(
      view.Component({
        active: { agent: agents[0].ref },
        navigation: { openAgent: (r) => opened.push(r) },
        theme: {
          colors: {
            surface0: "#11151c",
            surface1: "#1c222c",
            surface2: "#263448",
            accent: "#77bbff",
            foreground: "#ecf1f9",
            foregroundMuted: "#abb6c6",
            statusWarning: "#ffbe70",
            statusDanger: "#fc8080",
          },
        },
      }),
    );
  }
  const snapshot = draw();
  for (const project of f.projects) assert(snapshot.includes(project.name));
  assert(!snapshot.includes("⚠"));
  const conflict = adapter.adapt(
    group(agents, adapter.agentGroup),
    group(
      [spaces[0], { ...spaces[0], project: ref("home-demo", "other") }],
      adapter.workspaceGroup,
    ),
    new Set(["home-demo"]),
  );
  assert.equal(conflict[0].state, "UNKNOWN");
  assert.equal(conflict[0].project, null);
  assert.equal(opened.length, 0);
  const click = () => {
    const btn = [...actions.keys()].find((k) => k.includes(agents[1].title));
    assert(
      btn,
      JSON.stringify([
        agents[1].title,
        [...actions.keys()].slice(0, 4),
        snapshot.slice(-300),
      ]),
    );
    actions.get(btn)({ nativeEvent: {} });
  };
  click();
  assert.equal(opened[0], agents[1].ref);
  online = false;
  assert(draw().includes("UNKNOWN"));
  click();
  assert.equal(opened.length, 1);
  cleanup();
  assert(disposed);
  return (
    "<!doctype html><meta charset=utf-8><style>body{width:374px;margin:12px;background:#11151c;font:13px Segoe UI,sans-serif;color:#eee}div{min-width:0;overflow:hidden;text-overflow:ellipsis}</style><b>OFFLINE · SDK MOCK</b>" +
    snapshot
  );
}
