import { realpathSync, readFileSync, writeFileSync, lstatSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { cpus } from "node:os";
import { createHash } from "node:crypto";
import { key, tree, flatten } from "../client/tree.ts";
import { status } from "../client/adapter.ts";
import { preview } from "../client/policy.ts";
const home = resolve(".lab/home");
mkdirSync(home, { recursive: true });
assert.equal(realpathSync(home), home);
assert(!lstatSync(home).isSymbolicLink());
assert(
  !process.env.PASEO_HOME || resolve(process.env.PASEO_HOME) === home,
  "Unexpected PASEO_HOME",
);
process.env.PASEO_HOME = home;
console.log(home, process.version, cpus()[0].model);
const file = "fixtures/sidebar-scenarios.json",
  hash = () => createHash("sha256").update(readFileSync(file)).digest("hex"),
  before = hash();
const f = JSON.parse(readFileSync(file));
const { agents, edgeCases: e } = f;
const result = tree(agents),
  root = result.rows.get(key("home-demo", "example-sv6"));
assert.equal(result.nodes.length, 12);
assert.equal(root.children.length, 5);
assert.equal(root.counts.RUN, 2);
assert.equal(root.counts.INPUT, 1);
assert.equal(root.item.state, "IDLE");
assert.equal(tree(e[0].agents).nodes[0].links.length, 1);
assert.equal(tree(e[1].agents).nodes.length, 2);
assert(tree(e[2].agents).nodes.every((n) => n.warning));
assert.equal(tree(e[3].agents).roots[0].counts.RUN, 1);
const conflict = tree([agents[0], { ...agents[0], archived: true }]);
assert.equal(conflict.nodes[0].item.state, "UNKNOWN");
const orphan = { ...agents[0], parent: "deleted-parent" };
assert.equal(tree([orphan]).nodes[0].warning, "親不明");
assert.equal(tree([{ ...orphan, warning: "所属不明・競合" }]).nodes[0].warning, "所属不明・競合");
assert.equal(tree([orphan, { ...orphan, archived: true }]).nodes[0].warning, "重複・競合");
const [a, b] = agents,
  child = { ...b, workspace: "different" },
  grand = {
    ...child,
    id: "grand",
    parent: b.id,
    title: "needle",
    state: "ERROR",
  };
const t = tree([a, child, grand], [], false, "needle");
assert.equal(flatten(t.roots, new Set()).length, 5);
assert.equal(t.nodes[0].counts.ERROR, 1);
assert.equal(tree([a, child], [], true).nodes[0].links.length, 1);
const idle = {
  status: "idle",
  attentionReason: "finished",
  backgroundWork: { count: 0 },
};
assert.equal(status(idle, true), "TURN END");
const quiet = { requiresAttention: false, backgroundWork: { count: 0 } };
assert.equal(
  status({ ...quiet, status: "error", attentionReason: null }, true),
  "CLOSED",
);
assert.equal(
  status(
    {
      ...quiet,
      status: "error",
      attentionReason: "error",
      requiresAttention: true,
    },
    true,
  ),
  "ERROR",
);
assert.equal(
  status({ ...quiet, status: "closed", attentionReason: "error" }, true),
  "CLOSED",
);
assert.equal(status(idle, false), "UNKNOWN");
assert.equal(status({ ...idle, attentionReason: null }, true), "IDLE");
// Never-opened sessions keep lifecycle "error" but are not unread: CLOSED, not ERROR.
const failed = {
  status: "error",
  attentionReason: null,
  requiresAttention: false,
  backgroundWork: { count: 0 },
};
assert.equal(status(failed, true), "CLOSED"); // never opened
assert.equal(
  status(
    { ...failed, attentionReason: "error", requiresAttention: true },
    true,
  ),
  "ERROR",
);
assert.equal(
  status(
    {
      ...failed,
      status: "closed",
      attentionReason: "error",
      requiresAttention: false,
    },
    true,
  ),
  "CLOSED",
);
const ids = agents.map((a) => key(a.host, a.id)),
  visible = new Set(ids);
for (const example of f.deleteExamples) {
  const selection = example.selected.map((a) => key(a.host, a.id));
  const blocked = preview(agents, selection, visible, new Set());
  assert(blocked.length && blocked.every((r) => !r.allowed));
  console.log(example.case, "BLOCKED", blocked[0].reasons.join("/"));
}
assert(
  preview(agents, [ids[0]], visible, new Set())[0].reasons.includes("子あり"),
);
assert(
  preview(agents, [ids[10], ids[10]], new Set(), new Set())[0].reasons.includes(
    "表示外",
  ),
);
assert(
  preview(
    agents.map((x) => ({ ...x, runtime: "running" })),
    [ids[10]],
    visible,
    new Set(),
  )[0].reasons.length > 1,
);
assert.equal(hash(), before);
console.log("fixture unchanged", before);
for (const n of [100, 1000, 5000]) {
  const data = Array.from({ length: n }, (_, i) => ({
    ...a,
    host: "h" + (Math.floor(i / 20) % 3),
    id: String(i),
    parent: i % 20 ? String(i - 1) : null,
  }));
  const times = [],
    start = process.memoryUsage().heapUsed;
  for (let i = 0; i < 101; i++) {
    data[0].state = i % 2 ? "RUN" : "IDLE";
    const now = performance.now(),
      r = tree(data, [], false, i % 2 ? "phase" : ""),
      flat = flatten(r.roots, new Set());
    if (i) times.push(performance.now() - now);
    assert.equal(r.nodes.length, n);
    assert(flat.length >= n);
  }
  console.log(
    n,
    "100 updates p95 ms",
    times.sort((a, b) => a - b)[94].toFixed(2),
    "heap delta MiB",
    ((process.memoryUsage().heapUsed - start) / 1048576).toFixed(2),
  );
}
const { renderMock } = await import("./mock.mjs");
writeFileSync(resolve(home, "mock.html"), renderMock(f));
console.log("PASS synthetic only");
import { assertPluginCompatibility } from "@getpaseo/protocol/plugin-requirements";
const manifest = JSON.parse(readFileSync("paseo-plugin.json"));
for (const runtime of ["daemon", "app"]) {
  const verify = (version) =>
    assertPluginCompatibility({ ...manifest, runtime, version });
  verify("0.21.6");
  verify("0.22.1");
  for (const version of [null, "0.21.5", "0.23.0"])
    assert.throws(() => verify(version));
}
console.log("PASS protocol version checks");

import { readConversation, exportText } from "../client/history.ts";
const projectKey = key("project", agents[0].host, false, agents[0].project);
const customized = tree(
  agents,
  [],
  false,
  "",
  "",
  { [projectKey]: "Alias" },
  { [projectKey]: "Custom Group" },
);
assert.equal(customized.rows.get(projectKey).name, "Alias");
assert.equal(customized.rows.get(projectKey).parent.name, "Custom Group");
const fakeTimeline = {
  agents: {
    ref: () => ({
      timeline: {
        refetch: async ({ cursor }) => ({
          agentId: "x",
          epoch: "e",
          hasOlder: !cursor,
          startCursor: cursor ? null : { epoch: "e", seq: 2 },
          entries: cursor
            ? [
                {
                  item: { type: "user_message", text: "first" },
                  timestamp: "t",
                  seqStart: 1,
                },
              ]
            : [
                {
                  item: { type: "assistant_message", text: "second" },
                  timestamp: "t",
                  seqStart: 2,
                },
                {
                  item: { type: "reasoning", text: "private" },
                  timestamp: "t",
                  seqStart: 3,
                },
              ],
        }),
      },
    }),
  },
};
const conversation = await readConversation(fakeTimeline, "x");
assert.deepEqual(
  conversation.messages.map((m) => m.text),
  ["first", "second"],
);
assert(!conversation.truncated);
assert(!exportText("test", "x", conversation, "json").includes("private"));
console.log("PASS alias grouping and paginated text-only export");
import { parseAnnotations } from "../server/devin-state.ts";
import { usageFromPlan } from "../server/devin-usage.ts";
{
  const r = usageFromPlan({
    planName: "Pro",
    quota: { dailyRemainingPercent: 30, weeklyRemainingPercent: 90, overageBalanceMicros: 0, dailyResetAtUnix: 1800000000, weeklyResetAtUnix: 1800400000, hideDailyQuota: false, hideWeeklyQuota: true },
  });
  assert.equal(r.status, "available");
  assert.deepEqual(r.windows.map((w) => [w.id, w.usedPct, w.tone]), [["daily", 70, "ok"]]);
  assert.equal(r.windows[0].resetsAt, new Date(1800000000000).toISOString());
  assert.equal(r.balances, undefined);
  assert.equal(usageFromPlan({ planName: "Free" }), null);
  assert.equal(usageFromPlan(null), null);
  console.log("PASS devin usage from cached plan");
}
{
  const P = "devin-acp/devin-cli/";
  const rows = [
    {
      key: "devin.desktopShell.localSessionAnnotations.org-x",
      value: JSON.stringify({
        [P + "child-aaaa1111"]: { folder: "PC関連", archived: false, done: true, parent: P + "root-bbbb2222" },
        [P + "root-bbbb2222"]: { folder: null, archived: false, done: false, parent: null },
        "other/provider/x": { folder: "x" },
      }),
    },
    {
      key: "devin.desktopShell.localSessionAnnotations.no-devin-account",
      value: Buffer.from(JSON.stringify({ [P + "child-aaaa1111"]: { folder: "OLD", parent: null } })),
    },
    { key: "devin.desktopShell.localSessionAnnotations.broken", value: "{" },
    { key: "unrelated", value: "{}" },
  ];
  const out = parseAnnotations(rows);
  assert.deepEqual(Object.keys(out).sort(), ["child-aaaa1111", "root-bbbb2222"]);
  assert.equal(out["child-aaaa1111"].folder, "PC関連"); // larger account wins
  assert.equal(out["child-aaaa1111"].parent, "root-bbbb2222");
  assert.equal(out["child-aaaa1111"].done, true);
  assert.equal(out["root-bbbb2222"].folder, null);
  // Same-level sessions: newest activity first; the saved order only applies when off.
  const mk = (id, at) => ({
    host: "h", id, project: "/p", workspace: "w", parent: null, title: id,
    state: "IDLE", projectName: "P", lastActivityAt: at,
  });
  const items = [mk("old", "2026-01-01T00:00:00Z"), mk("new", "2026-03-01T00:00:00Z"), mk("mid", "2026-02-01T00:00:00Z")];
  const names = (r) => [...r.rows.values()].filter((x) => x.item).map((x) => x.name);
  const proj = (r) => [...r.rows.values()].find((x) => x.name === "P").children.map((x) => x.name);
  assert.deepEqual(proj(tree(items)), ["new", "mid", "old"]);
  assert.deepEqual(
    proj(tree(items, [], false, "", "", {}, {}, ["old", "mid", "new"].map((i) => key("h", i)), {}, {}, false)),
    ["old", "mid", "new"],
  );
  // A Devin folder and a Devin parent are applied like the local ones.
  const kids = [{ ...mk("a", "2026-03-01T00:00:00Z") }, { ...mk("b", "2026-02-01T00:00:00Z") }];
  const hier = tree(kids, [], false, "", "", {}, {}, [], { [key("h", "a")]: "PC関連" }, { [key("h", "b")]: key("h", "a") });
  assert.equal(hier.rows.get(key("h", "b")).parent.name, "a");
  assert.equal(hier.rows.get(key("h", "a")).parent.name, "PC関連");
  console.log("PASS devin annotations, activity order, folder/parent mapping");
  // Sub-agents (Paseo parent) are counted for their parent; Devin child sessions are not.
  {
    const main = { ...mk("main", "2026-03-05T00:00:00Z"), state: "TURN END" };
    const subs = ["s1", "s2"].map((id) => ({ ...mk(id, "2026-03-04T00:00:00Z"), parent: "main", state: id === "s1" ? "RUN" : "IDLE" }));
    const kid = { ...mk("kid", "2026-03-03T00:00:00Z"), state: "RUN" };
    const grand = { ...mk("grand", "2026-03-02T00:00:00Z"), state: "RUN" };
    const t = tree([main, ...subs, kid, grand], [], false, "", "", {}, {}, [], {}, {
      [key("h", "kid")]: key("h", "main"),
      [key("h", "grand")]: key("h", "kid"),
    });
    const m = t.rows.get(key("h", "main"));
    assert.equal(Object.values(m.subCounts).reduce((x, y) => x + y, 0), 2, "only real sub-agents");
    assert.equal(m.subCounts.RUN, 1);
    assert.equal(Object.values(m.counts).reduce((x, y) => x + y, 0), 4, "all descendants for groups");
    assert.equal(Object.values(t.rows.get(key("h", "kid")).subCounts).length, 0);
    console.log("PASS sub-agent counters exclude Devin child sessions");
  }
}
{
  const { devinSessionIdOf, encodeNativeId } = await import("../server/native-fork.ts");
  const mk = (provider, persistence) => ({ provider, persistence });
  const slug = "sample-slug";
  // nativeHandle present
  assert.equal(devinSessionIdOf(mk("devin-acp", { provider: "devin-acp", sessionId: slug, nativeHandle: slug })), slug);
  // older agent: no nativeHandle, plain sessionId is the Devin slug
  assert.equal(devinSessionIdOf(mk("devin-acp", { provider: "devin-acp", sessionId: "legacy-slug" })), "legacy-slug");
  // plugin-wrapped sessionId
  assert.equal(devinSessionIdOf(mk("devin-acp", { provider: "devin-acp", sessionId: encodeNativeId("wrapped-slug") })), "wrapped-slug");
  // not Devin, no persistence, or garbage
  assert.equal(devinSessionIdOf(mk("claude", { provider: "claude", sessionId: slug })), null);
  assert.equal(devinSessionIdOf(mk("devin-acp", undefined)), null);
  assert.equal(devinSessionIdOf(mk("devin-acp", { provider: "devin-acp", sessionId: "bad id!" })), null);
  assert.equal(devinSessionIdOf(mk("devin-acp", { provider: "devin-acp", sessionId: "plugin:{bad" })), null);
  console.log("PASS Devin session id from every stored form");
}
{
  const { withProfileInstructions } = await import("../client/operations.ts");
  const plan = (provider, systemPrompt) => ({ provider, profile: { id: "p", name: "Orchestrator", provider, systemPrompt } });
  const out = withProfileInstructions(plan("devin-acp", "  Call the implementer and reviewer.  "), "do the task");
  assert(out.startsWith("<system_prompt"), "profile instructions lead the first message");
  assert(out.includes("Orchestrator") && out.includes("Call the implementer and reviewer."));
  assert(out.endsWith("</system_prompt>\n\ndo the task"), "the task follows the instructions");
  assert(withProfileInstructions(plan("devin-acp", "x"), "").includes("最初のタスクはまだありません"));
  assert.equal(withProfileInstructions(plan("codex", "x"), "task"), "task", "providers with a native field are untouched");
  assert.equal(withProfileInstructions(plan("devin-acp", "  "), "task"), "task");
  assert.equal(withProfileInstructions({ provider: "devin-acp" }, "task"), "task");
  console.log("PASS profile instructions reach Devin through the first message");
}
{
  const { withProfileInstructions, insertProfileInstructions, profileInstructionBlock, DEFAULT_INLINE_PROVIDERS } = await import("../client/operations.ts");
  assert.deepEqual(DEFAULT_INLINE_PROVIDERS, ["devin-acp", "devin-cli", "devin-cli-swe-check", "devin-cli-codemap"]);
  const plan = (provider) => ({ provider, profile: { id: "p", name: "Planner", provider, systemPrompt: "Plan first." } });
  // The provider list is a setting: another provider can be added, or Devin removed.
  assert(withProfileInstructions(plan("other-acp"), "task", ["devin-acp", "other-acp"]).startsWith("<system_prompt"));
  assert.equal(withProfileInstructions(plan("devin-acp"), "task", []), "task");
  // The composer button puts the block first and replaces a block that is already there.
  const block = profileInstructionBlock("Planner", " Plan first. ");
  assert(block.endsWith("Plan first.\n</system_prompt>"));
  assert.equal(insertProfileInstructions("", block), block);
  assert.equal(insertProfileInstructions("my task", block), block + "\n\nmy task");
  const again = insertProfileInstructions(insertProfileInstructions("my task", block), profileInstructionBlock("Other", "Other rules."));
  assert(again.includes("Other rules.") && !again.includes("Plan first."), "a profile block is replaced, not stacked");
  assert(again.endsWith("\n\nmy task"));
  console.log("PASS profile instruction providers setting and composer insertion");
}
{
  // Devin ACP Bridge providers (devin-dab, devin-dab-review) are Devin providers too.
  const { isDevinProvider, DEVIN_PROVIDER_IDS } = await import("../shared/devin.ts");
  const { devinSessionIdOf, encodeNativeId } = await import("../server/native-fork.ts");
  assert(isDevinProvider("devin-acp") && isDevinProvider("devin-dab") && isDevinProvider("devin-dab-review"));
  assert(!isDevinProvider("codex") && !isDevinProvider("") && !isDevinProvider(undefined) && !isDevinProvider(null));
  assert.deepEqual([...DEVIN_PROVIDER_IDS], ["devin-acp", "devin-cli", "devin-cli-swe-check", "devin-cli-codemap", "devin-dab", "devin-dab-review"]);
  const mk = (provider, persistence) => ({ provider, persistence });
  for (const provider of ["devin-dab", "devin-dab-review"]) {
    assert.equal(devinSessionIdOf(mk(provider, { provider, sessionId: "sample-slug", nativeHandle: "sample-slug" })), "sample-slug");
    assert.equal(devinSessionIdOf(mk(provider, { provider, sessionId: "legacy-slug" })), "legacy-slug");
    assert.equal(devinSessionIdOf(mk(provider, { provider, sessionId: encodeNativeId("wrapped-slug") })), "wrapped-slug");
  }
  // The persisted provider must match the agent's own provider.
  assert.equal(devinSessionIdOf(mk("devin-dab", { provider: "devin-acp", sessionId: "legacy-slug" })), null);
  assert.equal(devinSessionIdOf(mk("codex", { provider: "codex", sessionId: "legacy-slug" })), null);
  // Without a devin-acp provider, the Devin executable comes from the bridge's own config.
  const { devinCommand } = await import("../server/devin-command.ts");
  const { mkdtempSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const state = mkdtempSync(join(tmpdir(), "sbe-dab-"));
  const savedState = process.env.DAB_STATE_DIR, savedCmd = process.env.PASEO_SBE_DEVIN_CMD;
  try {
    delete process.env.PASEO_SBE_DEVIN_CMD;
    process.env.DAB_STATE_DIR = state;
    writeFileSync(join(state, "dab.json"), JSON.stringify({ agent: { exe: "X:\\sample\\devin.exe", args: ["acp"] } }));
    assert.deepEqual(await devinCommand(undefined), ["X:\\sample\\devin.exe"]);
    writeFileSync(join(state, "dab.json"), "{ broken");
    const fallback = await devinCommand(undefined).catch(() => null);
    assert(fallback === null || !fallback[0].startsWith("X:"));
  } finally {
    if (savedState === undefined) delete process.env.DAB_STATE_DIR; else process.env.DAB_STATE_DIR = savedState;
    if (savedCmd !== undefined) process.env.PASEO_SBE_DEVIN_CMD = savedCmd;
    rmSync(state, { recursive: true, force: true });
  }
  console.log("PASS Devin Bridge providers are treated as Devin");
}
{
  // Sessions of the "Devin CLI" plugin use the CLI of the channel they were created with.
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { devinCliExe, selectedChannel } = await import("../server/devin-cli.ts");
  const { devinCommand } = await import("../server/devin-command.ts");
  const { readDevinKey } = await import("../server/devin-quota.ts");
  const { channelOf, encodeNativeId, nativeIdOf } = await import("../server/native-fork.ts");
  const dir = mkdtempSync(join(tmpdir(), "sbe-cli-"));
  const names = ["PASEO_SBE_DEVIN_CMD", "PASEO_DEVIN_CLI_STATE_DIR", "PASEO_DEVIN_CLI_BASE", "DAB_STATE_DIR"];
  const old = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  try {
    delete process.env.PASEO_SBE_DEVIN_CMD;
    for (const n of names.slice(1)) process.env[n] = dir;
    const place = (channel, version) => {
      const bin = join(dir, "devin", channel, "_versions", version, "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "devin.exe"), "");
      return join(bin, "devin.exe");
    };
    const session = (channel) => ({ provider: "devin-cli", channel });
    await assert.rejects(devinCommand(dir, session("next")), /NEXT/);
    assert.equal(selectedChannel(), "next");
    const next9 = place("cli-next", "3000.9.1"), next10 = place("cli-next", "3000.10.0"), stable = place("cli", "3000.17.27");
    assert.equal(devinCliExe("next"), next10);
    writeFileSync(join(dir, "state.json"), JSON.stringify({ channel: "stable", channels: { next: { exe: next9 }, stable: { exe: join(dir, "gone.exe") } } }));
    assert.deepEqual([selectedChannel(), devinCliExe("next"), devinCliExe("stable")], ["stable", next9, stable]);
    assert.deepEqual(await devinCommand(dir, session("next")), [next9]);
    assert.deepEqual(await devinCommand(dir, session(null)), [stable]);
    // Each other provider keeps its own executable.
    writeFileSync(join(dir, "dab.json"), JSON.stringify({ agent: { exe: "X:\\dab.exe", args: ["acp", "--process-model", "in-process"] } }));
    writeFileSync(join(dir, "config.json"), JSON.stringify({ agents: { providers: { "devin-acp": { command: ["X:\\acp.exe", "acp"] } } } }));
    assert.deepEqual(await devinCommand(dir, { provider: "devin-dab" }), ["X:\\dab.exe"]);
    assert.deepEqual(await devinCommand(dir, { provider: "devin-acp" }), ["X:\\acp.exe"]);
    assert.deepEqual(await devinCommand(dir, session("next")), [next9]);
    for (const [d, key] of [["cli-next", "key-next"], ["cli", "key-stable"]]) writeFileSync(join(dir, "devin", d, "credentials.toml"), 'api_server_url = "https://server.codeium.com"\nwindsurf_api_key = "' + key + '"\n');
    assert.equal(await readDevinKey({ APPDATA: dir, PASEO_DEVIN_CLI_STATE_DIR: dir }), "key-stable");
    const agent = (sessionId) => ({ provider: "devin-cli", persistence: { provider: "devin-cli", sessionId } });
    const saved = agent(encodeNativeId("sample-slug", "stable"));
    assert.deepEqual([nativeIdOf(saved), channelOf(saved)], ["sample-slug", "stable"]);
    assert.equal(channelOf(agent(encodeNativeId("sample-slug"))), null);
    assert.equal(nativeIdOf(agent('plugin:{"version":1,"data":{"sessionId":"sample-slug","channel":"other"}}')), null);
  } finally {
    for (const n of names) if (old[n] === undefined) delete process.env[n]; else process.env[n] = old[n];
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("PASS Devin CLI by channel, shared with the Devin CLI plugin");
}
{
  // Parent already open in Paseo: the transcript comes from Paseo's own timeline.
  const { isSessionLocked, timelineMessages } = await import("../server/timeline-transcript.ts");
  assert(isSessionLocked(Error("Session 'sample-slug' is already open in another process. Close the other instance before opening it here.")));
  assert(!isSessionLocked(Error("session/load が時間内に終わりませんでした")));
  const e = (type, text) => ({ item: { type, text } });
  const pages = [
    { agentId: "a", hasOlder: true, startCursor: { epoch: "e", seq: 5 }, entries: [e("assistant_message", "a2"), e("tool_call"), e("assistant_message", "a3")] },
    { agentId: "a", hasOlder: false, startCursor: null, entries: [e("user_message", "u1"), e("assistant_message", "a1"), e("user_message", "u2")] },
  ];
  const calls = [];
  const api = (list) => ({ agents: { ref: () => ({ timeline: { refetch: async (o) => (calls.push(o), list[calls.length - 1]) } }) } });
  assert.deepEqual(await timelineMessages(api(pages), "a", 1000), [
    { role: "User", text: "u1" }, { role: "Assistant", text: "a1" }, { role: "User", text: "u2" }, { role: "Assistant", text: "a2\n\na3" },
  ]);
  assert.deepEqual(calls.map((c) => c.direction), ["tail", "before"]);
  calls.length = 0;
  await timelineMessages(api(pages), "a", 3);
  assert.equal(calls.length, 1, "stops once the limit is filled");
  calls.length = 0;
  await assert.rejects(timelineMessages(api([{ agentId: "a", error: "x", entries: [] }]), "a", 10), /会話履歴を読み取れません/);
  console.log("PASS transcript from the Paseo history when the parent is open");
}
{
  // Activity panel: which files of a session count as its outputs.
  const { mentionedPaths, isOutputPath, createdPath, collect, presentOutputs, readActivity, runningSubagents } =
    await import("../client/activity.ts");
  assert.deepEqual(
    mentionedPaths(
      "[a](file:///C:/work/a%20b.md) [b](docs/b.md:12) [c](<out/c d.pdf>) [w](https://x.test/w.md) `docs/d.md` `README.md` `npm run x/y.md` `src/*.md`\n```\n[no](no/code.md) `no/code2.md`\n```\n[z](z/e(1).md#top)",
    ),
    ["C:/work/a b.md", "docs/b.md", "out/c d.pdf", "docs/d.md", "z/e(1).md"],
  );
  assert(isOutputPath("C:/w/report.md") && isOutputPath("C:/w/.artifacts/r.HTML"));
  for (const p of ["C:/w/a.ts", "C:/w/node_modules/x/README.md", "C:/w/.git/a.md", "/tmp/a.md", "C:/u/.claude/plans/a.md", "C:/w/CLAUDE.md", "C:/w/.md"])
    assert(!isOutputPath(p), p);
  const call = (detail, status = "completed", callId = "c") => ({ type: "tool_call", callId, name: "t", status, detail });
  assert.equal(createdPath(call({ type: "write", filePath: "a.md" })), "a.md");
  assert.equal(createdPath(call({ type: "edit", filePath: "a.md", newString: "x" })), "a.md");
  assert.equal(createdPath(call({ type: "edit", filePath: "a.md", oldString: "y", newString: "x" })), null);
  assert.equal(createdPath(call({ type: "edit", filePath: "a.md" })), null);
  assert.equal(createdPath(call({ type: "write", filePath: "a.md" }, "failed")), null);
  const rows = [
    { seq: 1, item: call({ type: "write", filePath: "C:\\w\\one.md" }) },
    { seq: 2, item: call({ type: "write", filePath: "C:\\w\\src\\x.ts" }) },
    { seq: 3, item: call({ type: "write", filePath: "two.csv" }) },
    { seq: 4, item: { type: "assistant_message", text: "[1](file:///c:/w/ONE.md)" } },
    { seq: 5, item: { type: "user_message", text: "[u](docs/user.md)" } },
    { seq: 6, item: call({ type: "sub_agent", description: "調査" }, "running", "s1") },
  ];
  const first = collect(rows, "C:\\w");
  assert.deepEqual(first.outputs, [{ path: "C:/w/one.md", seq: 4 }, { path: "C:/w/two.csv", seq: 3 }]);
  assert.deepEqual(runningSubagents({ ...first }), [{ id: "s1", name: "調査" }]);
  assert.deepEqual(runningSubagents({ ...collect([{ seq: 7, item: call({ type: "sub_agent" }, "completed", "s1") }], "C:\\w", first) }), []);
  const many = Array.from({ length: 60 }, (_, i) => ({ seq: i, item: call({ type: "write", filePath: `f${i}.md` }) }));
  const kept = collect(many, "C:/w").outputs;
  const capped = presentOutputs(kept, new Set());
  assert.equal(capped.length, 50);
  assert.equal(capped[0].path, "C:/w/f59.md");
  // Files that are gone leave their rows to older ones that exist.
  const present = presentOutputs(kept, new Set(["C:/w/f59.md", "C:/w/f57.md"]));
  assert.deepEqual([present.length, present[0].path, present[1].path, present[49].path], [50, "C:/w/f58.md", "C:/w/f56.md", "C:/w/f8.md"]);
  {
    const { findMissing } = await import("../server/files.ts");
    const here = resolve("package.json"), gone = resolve("no-such-file.md"), below = resolve("package.json/x.md");
    assert.deepEqual(await findMissing([here, gone, below, "relative.md"]), [gone, below]);
    const asked = [];
    const check = async (p) => {
      asked.push(p);
      if (p.endsWith("slow.md")) return new Promise(() => {});
      throw Object.assign(Error("x"), { code: p.endsWith("denied.md") ? "EACCES" : "ENOENT" });
    };
    const [slow, denied, lost] = ["slow.md", "denied.md", "lost.md"].map((n) => resolve(n));
    assert.deepEqual(await findMissing([slow, denied, lost, "//server/share/a.md", "\\\\server\\share\\a.md"], check, 20), [lost]);
    assert.deepEqual(asked, [slow, denied, lost], "network paths are not touched");
    console.log("PASS outputs whose file is gone are left out");
  }
  // Paging: back to the start the first time, only to the known part afterwards.
  const history = Array.from({ length: 250 }, (_, i) => ({ seqStart: i + 1, seqEnd: i + 1, item: call({ type: "write", filePath: `h${i + 1}.md` }) }));
  let calls = 0, epoch = "e";
  const api = { agents: { ref: () => ({ timeline: { refetch: async ({ cursor, limit }) => {
    calls++;
    const older = history.filter((x) => !cursor || x.seqStart < cursor.seq);
    const entries = older.slice(-limit);
    return { epoch, entries, hasOlder: older.length > entries.length, startCursor: { epoch, seq: entries[0].seqStart }, error: null, staleCursor: false };
  } } }) } };
  const full = await readActivity(api, "a", "C:/w");
  assert.equal(calls, 3);
  assert.deepEqual([full.lastSeq, full.truncated, full.outputs[0].path], [250, false, "C:/w/h250.md"]);
  history.push({ seqStart: 251, seqEnd: 251, item: call({ type: "write", filePath: "new.md" }) });
  calls = 0;
  const next = await readActivity(api, "a", "C:/w", full);
  assert.equal(calls, 1);
  assert.deepEqual([next.lastSeq, next.truncated, next.outputs[0].path, next.outputs[1].path], [251, false, "C:/w/new.md", "C:/w/h250.md"]);
  epoch = "e2";
  history.length = 1;
  assert.deepEqual((await readActivity(api, "a", "C:/w", next)).outputs.map((o) => o.path), ["C:/w/h1.md"]);
  console.log("PASS activity panel outputs and running sub-agents");
}
{
  // Activity tab: heights of the two sections.
  const { sectionHeights, resize } = await import("../client/activity-layout.ts");
  const sec = (id, natural, share) => ({ id, natural, share });
  const sum = (h) => Object.values(h).reduce((x, y) => x + y, 0);
  assert.deepEqual(sectionHeights([], 800, "outputs"), {});
  assert.deepEqual(sectionHeights([sec("tasks", 126), sec("outputs", 999)], 800, "outputs"), { tasks: 126, outputs: 674 });
  assert.equal(sectionHeights([sec("tasks", 900), sec("outputs", 9)], 800, "outputs").tasks, 320);
  assert.equal(sectionHeights([sec("tasks", 0), sec("outputs", 9)], 800, "outputs").tasks, 88);
  assert.equal(sectionHeights([sec("tasks", 0, 0.5), sec("outputs", 9)], 800, "outputs").tasks, 400);
  // Without the filler the last open section takes the rest.
  assert.deepEqual(sectionHeights([sec("tasks", 100), sec("mcp", 100)], 500, "outputs"), { tasks: 100, mcp: 400 });
  // Everything wants everything: all keep their least room and fit.
  const six = ["changes", "tasks", "outputs", "rules", "skills", "mcp"].map((id) => sec(id, 900, 1));
  const full = sectionHeights(six, 700, "outputs");
  assert.ok(Math.abs(sum(full) - 700) < 1e-6 && Object.values(full).every((x) => x >= 88 - 1e-6));
  assert.equal(sectionHeights(six, 300, "outputs").mcp, 50);
  assert.equal(sectionHeights(six, -5, "outputs").mcp, 0);
  // A divider changes the two sections beside it only, and the shares give the same heights back.
  const from = { changes: 200, tasks: 200, outputs: 400 };
  assert.deepEqual(resize(from, 800, "changes", "tasks", 50), { changes: 250 / 800, tasks: 150 / 800, outputs: 0.5 });
  assert.equal(resize(from, 800, "changes", "tasks", 999).changes, 312 / 800);
  assert.equal(resize(from, 800, "tasks", "outputs", -999).tasks, 88 / 800);
  assert.deepEqual(resize(from, 0, "changes", "tasks", 5), {});
  const back = resize(from, 800, "changes", "tasks", 50);
  assert.deepEqual(sectionHeights(Object.keys(from).map((id) => sec(id, 1, back[id])), 800, "outputs"), { changes: 250, tasks: 150, outputs: 400 });
  const { fileIcon } = await import("../client/file-icons.ts");
  assert.notEqual(fileIcon("a.MD").svg, fileIcon("a.pdf").svg);
  assert.equal(fileIcon("a.xlsx").svg, fileIcon("a.pdf").svg);
  console.log("PASS activity tab section heights and file icons");
}
{
  // Devin shells: listed only while their process exists.
  const { mkdtempSync, appendFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { createShellReader, commandOf, parseStarts } = await import("../server/devin-shells.ts");
  assert.equal(commandOf('"C:\\Git\\bash.exe" -lc "npm run \\"dev\\"\n x"'), 'npm run "dev" x');
  assert.equal(commandOf("bash.exe"), "");
  const dir = mkdtempSync(join(tmpdir(), "sbe-shells-"));
  try {
    const began = new Date(2026, 11, 23, 10, 0, 0).getTime();
    const file = join(dir, "devin-next_20261223-100000_500.log");
    const start = (id, at) =>
      `${new Date(at).toISOString()}  INFO toolbox::tools::exec::session_manager: session_id=${id} [create_session] creating RawExec session\n`;
    // The inventory line names other sessions and must not match.
    appendFileSync(join(dir, "devin-next_20261223-100001_501.log"), "ids=calm-owl,x\nSaved for session calm-owl-two\n");
    appendFileSync(file, "Saved 1 message nodes for session calm-owl\n");
    let now = began + 10000, queries = 0, broken = false;
    const alive = new Set([500, 501]);
    let family = [{ pid: 500, parent: 1, name: "devin.exe", born: began + 300, command: "devin acp" }];
    const spawn = (pid, born, name = "bash.exe", command = `bash.exe -c "job ${pid}"`) => {
      alive.add(pid);
      family.push({ pid, parent: 500, name, born, command });
    };
    const end = (pid) => { alive.delete(pid); family = family.filter((p) => p.pid !== pid); };
    const read = createShellReader({
      dirs: [dir, join(dir, "missing")], alive: (p) => alive.has(p), now: () => now,
      family: async () => { queries++; if (broken) throw Error("no answer"); return family; },
    });
    const ids = async () => (await read("calm-owl")).map((s) => s.id + ":" + s.command);
    assert.deepEqual(await ids(), []);
    assert.equal(queries, 0);
    // A short command: already gone when the processes are queried.
    appendFileSync(file, start("aaa111", now));
    // A long one, beside an MCP server that started at the same moment.
    spawn(600, now + 520); spawn(601, now + 505, "node.exe", "node mcp.js");
    appendFileSync(file, start("bbb222", now + 500));
    now += 1000;
    assert.deepEqual(await ids(), []);
    now += 3000;
    const shown = await ids();
    assert.equal(shown.length, 1);
    assert.equal(shown[0], "bbb222:job 600");
    const before = queries;
    now += 4000;
    assert.equal((await ids()).length, 1);
    assert.equal(queries, before);
    end(600);
    assert.deepEqual(await ids(), []);
    // The id of an ended shell goes to another program: found at the next check.
    appendFileSync(file, start("ccc333", now)); spawn(700, now + 10);
    now += 3000;
    assert.deepEqual(await ids(), ["ccc333:job 700"]);
    end(700); alive.add(700);
    now += 31000;
    assert.deepEqual(await ids(), []);
    // A line still being written waits; a failed query rejects instead of listing something.
    const half = start("ddd444", now);
    appendFileSync(file, half.slice(0, 60)); spawn(800, now + 10);
    now += 3000;
    assert.deepEqual(await ids(), []);
    appendFileSync(file, half.slice(60));
    broken = true;
    await assert.rejects(ids(), /no answer/);
    broken = false;
    assert.deepEqual(await ids(), ["ddd444:job 800"]);
    // Two at once keep their own ids, whatever order the system lists them in.
    appendFileSync(file, start("eee001", now) + start("eee002", now + 900));
    spawn(902, now + 910, "bash.exe", 'bash.exe -c "two"'); spawn(901, now + 10, "bash.exe", 'bash.exe -c "one"');
    now += 4000;
    assert.deepEqual((await ids()).sort(), ["ddd444:job 800", "eee001:one", "eee002:two"]);
    // Opened again by a new Devin, while the old process id lives on in another program.
    alive.add(510);
    const again = join(dir, "devin-next_20261223-110000_510.log");
    appendFileSync(again, "Saved 1 message nodes for session calm-owl\n");
    const old = family;
    now += 31000;
    family = [{ pid: 510, parent: 1, name: "devin.exe", born: new Date(2026, 11, 23, 11, 0, 0).getTime(), command: "" }];
    appendFileSync(again, start("fff666", now));
    alive.add(950);
    family.push({ pid: 950, parent: 510, name: "bash.exe", born: now + 10, command: 'bash.exe -c "again"' });
    now += 3000;
    assert.deepEqual(await ids(), ["fff666:again"]);
    alive.delete(510);
    family = old;
    // Devin itself is gone.
    alive.delete(500);
    assert.deepEqual(await ids(), []);
    assert.equal(parseStarts("x\n\x1b[2m" + start("eee555", began).replace("  INFO", "\x1b[0m  INFO")).length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("PASS Devin shells are listed only while their process exists");
}
{
  // Changes and uses in a session's history.
  const { countDiff, countUnified, fileChanges } = await import("../client/activity-changes.ts");
  assert.deepEqual(countDiff("a\nb\nc\n", "a\nX\nc\nd\n"), { added: 2, removed: 1 });
  assert.deepEqual(countDiff("a\r\nb", "a\nb\n"), { added: 0, removed: 0 });
  assert.deepEqual(countDiff("", "a\nb"), { added: 2, removed: 0 });
  assert.deepEqual(countDiff("a\nb\nc", "b"), { added: 0, removed: 2 });
  assert.deepEqual(countUnified("--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old\n+new\n+++ more\n same"), { added: 2, removed: 1 });
  const same = (p) => p.toLowerCase();
  const n = (added, removed) => ({ added, removed });
  const [b2, a2] = fileChanges([
    { seq: 1, path: "A", whole: true, lines: n(10, 0) }, { seq: 2, path: "a", whole: false, lines: n(3, 1) },
    { seq: 3, path: "B", whole: false, lines: n(5, 2) }, { seq: 4, path: "B", whole: false, lines: n(1, 4) },
  ], same);
  assert.deepEqual([a2.path, a2.created, a2.added, a2.removed], ["A", true, 12, 0]);
  assert.deepEqual([b2.created, b2.added, b2.removed, b2.partial], [false, 6, 6, false]);
  // A rewrite of a file the session made counts what is there now; of another file it is unknown.
  assert.equal(fileChanges([{ seq: 1, path: "A", whole: true, lines: n(10, 0) }, { seq: 2, path: "A", whole: true, lines: n(4, 0) }], same)[0].added, 4);
  assert.equal(fileChanges([{ seq: 1, path: "A", whole: false, lines: n(1, 1) }, { seq: 2, path: "A", whole: true, lines: n(4, 0) }], same)[0].partial, true);
  assert.equal(fileChanges([{ seq: 1, path: "A", whole: false, lines: null }], same)[0].partial, true);
  const { collect, changesOf, usesOf } = await import("../client/activity.ts");
  const call = (callId, name, detail, status = "completed") => ({ type: "tool_call", callId, name, status, detail });
  const rows = [
    call("1", "Wrote x", { type: "write", filePath: "src\\new.ts", content: "a\nb\n" }),
    call("2", "Edit", { type: "edit", filePath: "C:/P/old.ts", oldString: "a", newString: "b\nc" }),
    call("3", "Edit", { type: "edit", filePath: "C:/P/old.ts", oldString: "a", newString: "b" }, "failed"),
    call("4", "Wrote t", { type: "write", filePath: "C:/Users/x/AppData/Local/Temp/t.ts", content: "a" }),
    call("5", "Invoked skill claude:xlcom", { type: "unknown" }), call("6", "Called run_op from xlcom", { type: "unknown" }),
    call("7", "Listed MCP tools for xlcom", { type: "unknown" }),
  ].map((item, i) => ({ item, seq: i + 1 }));
  const once = collect(rows, "C:/P");
  // The last known rows are read again: they must not count twice.
  const twice = collect(rows, "C:/P", once);
  for (const x of [once, twice]) {
    assert.deepEqual(changesOf(x).map((f) => [f.path, f.created, f.added, f.removed]), [["C:/P/old.ts", false, 2, 1], ["C:/P/src/new.ts", true, 2, 0]]);
    assert.deepEqual([...usesOf(x, "skill"), ...usesOf(x, "mcp")], [["xlcom", 1], ["xlcom", 1]]);
  }
  console.log("PASS session changes and uses of skills and MCP servers");
}
{
  // Rules, skills and MCP servers from Devin's lists and log.
  const { createContextReader, parseMcpLog } = await import("../server/devin-context.ts");
  const lists = {
    rules: "Rules  2 available\n\n  AGENTS  Standard  always-on · C:\\p q\\AGENTS.md\n  long name  Claude    glob: *.ts · C:\\r.md\n",
    skills: "Skills  4 available\n\n  /claude:xlcom           user, model  Excel  fast\n  /windsurf-next:xlcom    user, model  Excel\n  /C:\\p:own              user, model  Own\n  devin-cli               model        Docs\n",
    mcp: "Configured MCP servers\n\n  ✗ off one  (disabled)\n    URL: http://x/?key=SECRET\n\n  • good\n    Command: x --token SECRET\n    Source: y\n\n  • bad\n\n  • late\n",
  };
  const line = (s) => "2026-12-23T07:00:00.0Z  INFO toolbox::tools::mcp: output_channel=\"MCP: x\" " + s + "\n";
  const text = line("Connecting to MCP server 'good'") + line("MCP server 'good' connected successfully") + line("Connecting to MCP server 'bad'") +
    line("MCP server 'bad' connection failed: closed") + line("MCP server 'paseo' connected successfully") + line("Connecting to MCP server 'slow'") +
    "2026-12-23T07:00:00.0Z  INFO other: MCP server 'good' connection failed\n";
  assert.equal(parseMcpLog("").size, 0);
  let now = 0, runs = 0, log = { file: "f", pid: 1, began: 0 }, broken = false;
  const read = createContextReader({
    run: async (_command, [what]) => { runs++; if (broken) throw Error("no devin"); return lists[what]; },
    log: async () => log, text: async () => text, now: () => now,
  });
  const r = await read("s", "C:/p", ["devin"]);
  assert.deepEqual(r.rules.map((x) => [x.name, x.when, x.path]), [["AGENTS", "always-on", "C:\\p q\\AGENTS.md"], ["long name", "glob: *.ts", "C:\\r.md"]]);
  assert.deepEqual(r.skills.map((x) => [x.name, x.sources, x.description]), [["devin-cli", [], "Docs"], ["own", ["C:\\p"], "Own"], ["xlcom", ["claude", "windsurf-next"], "Excel  fast"]]);
  assert.deepEqual(Object.fromEntries(r.mcp.map((x) => [x.name, x.state])), { "off one": "disabled", good: "connected", bad: "failed", late: "unused", paseo: "connected", slow: "connecting" });
  assert.ok(!JSON.stringify(r).includes("SECRET"));
  await read("s", "C:/p", ["devin"]);
  assert.equal(runs, 3);
  // The session is not open: only the settings are known.
  log = null; now = 31000;
  const closed = await read("s", "C:/p", ["devin"]);
  assert.equal(runs, 6);
  assert.equal(closed.open, false);
  assert.equal(closed.mcp.find((x) => x.name === "good").state, "configured");
  const lost = createContextReader({ run: async (_command, [w]) => lists[w], log: async () => { throw Error("busy"); }, text: async () => "", now: () => 0 });
  assert.equal((await lost("s", "C:/p", ["devin"])).open, null);
  // An empty answer about a process is asked again, and is never taken for an ended one.
  const { windowsFamily } = await import("../server/devin-shells.ts");
  const answers = ["", '{"pid":5,"parent":1,"name":"devin.exe","born":1,"command":""}', "", "[]"];
  const family = windowsFamily(async () => ({ stdout: answers.shift() }));
  assert.equal((await family(5)).length, 1);
  await assert.rejects(family(5), /取得できません/);
  assert.equal(answers.length, 0);
  broken = true; now = 90000;
  await assert.rejects(read("s", "C:/p", ["devin"]), /no devin/);
  broken = false;
  assert.equal((await read("s", "C:/p", ["devin"])).rules.length, 2);
  console.log("PASS Devin rules, skills and MCP states without their commands");
}
{
  // Checkbox of a parent: all under it, itself only, those under it only, none.
  const { cycle, family, toggleOne } = await import("../client/selection.ts");
  const s = (id, parent = null, state = "IDLE") => ({ host: "h", id, project: "p", workspace: "w", parent, title: id, state });
  const items = [s("top"), s("kid", "top"), s("kid2", "top", "RUN"), s("grand", "kid"), s("great", "grand"), s("other")];
  const { rows } = tree(items);
  const k = (id) => key("h", id), row = (id) => rows.get(k(id));
  const names = (x) => x.selected.map((v) => JSON.parse(v)[1]).sort().join();
  const all = "grand,great,kid,kid2,top";
  let x = { selected: [k("other")], stepped: [] };
  x = cycle(row("top"), x); assert.equal(names(x), "grand,great,kid,kid2,other,top");
  x = cycle(row("top"), x); assert.equal(names(x), "other,top");
  x = cycle(row("top"), x); assert.equal(names(x), "grand,great,kid,kid2,other");
  x = cycle(row("top"), x); assert.equal(names(x), "other");
  x = cycle(row("top"), x); assert.equal(names(x), "grand,great,kid,kid2,other,top");
  // Unchecking one below starts again at "all".
  x = cycle(row("kid2"), x); assert.equal(names(x), "grand,great,kid,other,top");
  x = cycle(row("top"), x); assert.equal(names(x), "grand,great,kid,kid2,other,top");
  // Even when only the parent is left that way, or a row below was checked in between.
  const start = { selected: [], stepped: [] };
  let y = cycle(row("grand"), start); assert.equal(names(y), "grand,great");
  y = cycle(row("great"), y); assert.equal(names(y), "grand");
  y = cycle(row("grand"), y); assert.equal(names(y), "grand,great");
  y = cycle(row("grand"), y); assert.equal(names(y), "grand");
  y = cycle(row("great"), cycle(row("great"), y)); assert.equal(names(y), "grand");
  assert.equal(names(cycle(row("grand"), y)), "grand,great");
  // Those under it only, reached by hand: starts at "all"; changed after the step: the same.
  assert.equal(names(cycle(row("top"), toggleOne(row("top"), cycle(row("top"), start)))), all);
  y = cycle(row("top"), cycle(row("top"), cycle(row("top"), start))); assert.equal(names(y), "grand,great,kid,kid2");
  assert.equal(names(cycle(row("top"), cycle(row("great"), y))), all);
  // One session under it: the row, then the one below, then none.
  y = cycle(row("grand"), cycle(row("grand"), start)); assert.equal(names(y), "grand");
  y = cycle(row("grand"), y); assert.equal(names(y), "great");
  assert.equal(names(cycle(row("grand"), y)), "");
  // A parent in the middle leaves the rest stepped; a parent checked by itself first goes to "all".
  assert.equal(names(cycle(row("kid"), cycle(row("top"), start))), "kid,kid2,top");
  assert.equal(names(cycle(row("top"), toggleOne(row("top"), start))), all);
  // Rows the filter leaves out are not checked.
  assert.deepEqual(family(tree(items, [], false, "", "RUN").rows.get(k("top"))), [k("top"), k("kid2")]);
  console.log("PASS parent checkbox: all, itself, those under it, none");
}
{
  // Quota from Devin's server, with the saved values as the fallback.
  const { planFromStatus, fetchDevinPlan, readDevinKey } = await import("../server/devin-quota.ts");
  const { readDevinUsage } = await import("../server/devin-usage.ts");
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const status = (plan, info = {}) => ({ userStatus: { planStatus: { planInfo: { planName: "Pro", billingStrategy: "BILLING_STRATEGY_QUOTA", ...info }, ...plan } } });
  const full = status({ dailyQuotaRemainingPercent: 88, weeklyQuotaRemainingPercent: 94, overageBalanceMicros: "2500000", dailyQuotaResetAtUnix: "1800000000", weeklyQuotaResetAtUnix: "1800400000" });
  const KEY = "synthetic-key";
  const saved = async () => ({ status: "available", planLabel: "Pro", windows: [{ id: "daily", label: "Daily", usedPct: 9 }] });
  const live = await readDevinUsage({ key: async () => KEY, plan: async () => planFromStatus(full), cached: saved });
  assert.deepEqual(live.windows.map((w) => [w.id, w.remainingPct]), [["daily", 88], ["weekly", 94]]);
  assert.equal(live.windows[0].resetsAt, new Date(1800000000000).toISOString());
  assert.equal(live.balances[0].remaining, 2.5);
  assert.equal(live.planLabel, "Pro");
  assert(live.observedAt && !live.details);
  // A used-up quota is left out of the answer.
  assert.equal(planFromStatus(status({ weeklyQuotaRemainingPercent: 40 })).quota.dailyRemainingPercent, 0);
  assert.equal(planFromStatus(status({}, { billingStrategy: "BILLING_STRATEGY_CREDITS" })), null);
  assert.equal(planFromStatus({}), null);
  // One request, to the fixed address, without following redirects.
  const calls = [];
  const answer = (code, body) => async (url, init) => (calls.push([url, init]), new Response(JSON.stringify(body), { status: code }));
  assert.equal((await fetchDevinPlan(KEY, answer(200, full))).quota.dailyRemainingPercent, 88);
  assert.equal(calls[0][0], "https://server.codeium.com/exa.seat_management_pb.SeatManagementService/GetUserStatus");
  assert.equal(calls[0][1].redirect, "error");
  // Failures fall back to the saved values, and never repeat the key.
  for (const [request, expected] of [
    [answer(401, { message: KEY }), /ログインが無効/],
    [answer(500, { message: KEY }), /500/],
    [answer(200, {}), /残量がありません/],
    [async () => { throw Error("failed with " + KEY); }, /接続できません/],
  ]) {
    const r = await readDevinUsage({ key: async () => KEY, plan: (k) => fetchDevinPlan(k, request), cached: saved });
    assert.equal(r.status, "available");
    assert.equal(r.planLabel, "Pro · 保存値");
    assert.match(r.details[0].value, expected);
    assert(!JSON.stringify(r).includes(KEY));
  }
  const none = await readDevinUsage({ key: async () => null, cached: async () => ({ status: "error", error: "x" }) });
  assert.equal(none.status, "error");
  // Only a login for the official server is used.
  const dir = mkdtempSync(join(tmpdir(), "sbe-key-"));
  try {
    mkdirSync(join(dir, "devin", "cli-next"), { recursive: true });
    const file = join(dir, "devin", "cli-next", "credentials.toml");
    const write = (url) => writeFileSync(file, 'windsurf_api_key = "' + KEY + '"\napi_server_url = "' + url + '"\n');
    assert.equal(await readDevinKey({ APPDATA: join(dir, "none") }), null);
    write("https://server.codeium.com");
    assert.equal(await readDevinKey({ APPDATA: dir }), KEY);
    write("https://example.invalid");
    assert.equal(await readDevinKey({ APPDATA: dir }), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log("PASS devin usage from the server, saved values as the fallback");
}
{
  // Pressing Refresh repeatedly does not repeat the request.
  const { limitInterval, MIN_INTERVAL_MS } = await import("../server/devin-usage.ts");
  assert.equal(MIN_INTERVAL_MS, 30000);
  let clock = 1000, count = 0, release;
  const read = limitInterval(() => (count++, new Promise((ok) => (release = ok))), MIN_INTERVAL_MS, () => clock);
  const burst = Array.from({ length: 20 }, () => read());
  clock += 60000;
  const late = read();
  assert.equal(count, 1, "one request while it runs, even past the interval");
  release("first");
  assert.deepEqual([...new Set(await Promise.all([...burst, late]))], ["first"]);
  clock = 1000 + MIN_INTERVAL_MS - 1;
  assert.equal(await read(), "first");
  assert.equal(count, 1);
  clock = 1000 + MIN_INTERVAL_MS;
  const next = read();
  release("second");
  assert.equal(await next, "second");
  assert.equal(count, 2);
  // A failure is held for the interval too, then tried again.
  let fails = 0;
  const failing = limitInterval(async () => { fails++; throw Error("x"); }, 10, () => clock);
  await assert.rejects(failing());
  await assert.rejects(failing());
  assert.equal(fails, 1);
  clock += 10;
  await assert.rejects(failing());
  assert.equal(fails, 2);
  console.log("PASS devin usage request interval");
}
{
  // The sidebar's Devin quota follows the end of each turn, within the minimum interval.
  const { createUsageFeed, quotaOf, SETTLE_MS } = await import("../server/devin-feed.ts");
  const { MIN_INTERVAL_MS } = await import("../server/devin-usage.ts");
  const { quotaText } = await import("../shared/quota.ts");
  let clock = 0, reads = 0, left = 90, timer = null;
  const timers = {
    now: () => clock,
    set: (run, ms) => (timer = { run, at: clock + ms }),
    clear: () => (timer = null),
  };
  const settle = () => new Promise((ok) => setImmediate(ok));
  const pass = async (ms) => {
    const end = clock + ms;
    while (timer && timer.at <= end) {
      const t = timer;
      timer = null;
      clock = t.at;
      t.run();
      await settle();
    }
    clock = end;
    await settle();
  };
  const available = (n) => ({ status: "available", windows: [{ id: "daily", label: "Daily", remainingPct: n }] });
  const feed = createUsageFeed(async () => (reads++, available(left)), timers);
  // No sidebar open: a turn asks nothing.
  feed.turnEnded();
  await pass(60000);
  assert.equal(reads, 0);
  const seen = [];
  const off = feed.subscribe((q) => seen.push(quotaText(q)));
  await settle();
  assert.equal(reads, 1);
  assert.equal(seen.at(-1), "日 90%");
  // Well after the last read: one read once the turn has settled.
  await pass(60000);
  left = 80;
  feed.turnEnded();
  await pass(SETTLE_MS - 1);
  assert.equal(reads, 1);
  await pass(1);
  assert.equal(reads, 2);
  assert.equal(seen.at(-1), "日 80%");
  // Turns within the interval: a single read, when the interval is over.
  left = 70;
  for (let i = 0; i < 5; i++) {
    feed.turnEnded();
    await pass(1000);
  }
  await pass(MIN_INTERVAL_MS - 5001);
  assert.equal(reads, 2);
  await pass(1);
  assert.equal(reads, 3);
  assert.equal(seen.at(-1), "日 70%");
  await pass(120000);
  assert.equal(reads, 3, "nothing is asked without a turn");
  // A turn that ends just before the due read is read after it has settled.
  feed.turnEnded();
  await pass(SETTLE_MS - 1000);
  feed.turnEnded();
  await pass(SETTLE_MS - 1);
  assert.equal(reads, 3);
  await pass(1);
  assert.equal(reads, 4);
  // Closed sidebar, closed plugin.
  off();
  feed.turnEnded();
  await pass(120000);
  assert.equal(reads, 4);
  feed.subscribe(() => {});
  await settle();
  feed.turnEnded();
  feed.close();
  assert.equal(timer, null);
  // Saved values and failures say so.
  const old = quotaOf({ ...available(55), details: [{ id: "stale", label: "x", value: "理由" }] });
  assert.deepEqual([old.live, old.reason], [false, "理由"]);
  assert.deepEqual(quotaOf({ status: "error", error: "e" }), { live: false, reason: "e", windows: [] });
  console.log("PASS devin quota follows the end of a turn");
}
{
  // Connections: accounts and addresses only.
  const { hideSecrets, plainAddress } = await import("../shared/redact.ts");
  const { createConnectionReader, parseGhJson, parseGhText, parseRemotes } = await import("../server/connections.ts");
  const { parseDatabases } = await import("../server/devin-context.ts");
  for (const text of [
    "x --token S3CRET y", "x --api-key=S3CRET", "DB_PASSWORD='S3CRET' run", '{"api_key": "S3CRET"}',
    "psql postgres://me:S3CRET@db/x", 'curl -H "Authorization: Bearer S3CRET-S3CRET"', "echo ghp_S3CRETS3CRET",
  ]) assert(!hideSecrets(text).includes("S3CRET"), text);
  for (const text of ["npm run token test", "node build.js --watch", "git log -n 3"]) assert.equal(hideSecrets(text), text);
  assert.equal(plainAddress("https://me:S3CRET@github.com/o/r.git?x=1"), "https://github.com/o/r.git");
  assert.equal(plainAddress("git@github.com:o/r.git"), "github.com:o/r.git");
  assert.equal(plainAddress("C:\\repo\\a"), "C:\\repo\\a");
  const json = JSON.stringify({ hosts: { "github.com": [
    { state: "success", active: true, login: "one", token: "S3CRET" }, { state: "error", active: false, login: "two" }] } });
  const accounts = [{ host: "github.com", name: "one", active: true, valid: true }, { host: "github.com", name: "two", active: false, valid: false }];
  assert.deepEqual(parseGhJson(json), { state: "ok", accounts });
  assert.equal(parseGhJson('{"hosts":{}}').state, "none");
  assert.deepEqual(parseGhText("github.com\n  ✓ Logged in to github.com account one (keyring)\n  - Active account: true\n  X Failed to log in to github.com account two (x)\n  - Active account: false\n"), { state: "ok", accounts });
  assert.equal(parseGhText("You are not logged into any GitHub hosts.").state, "none");
  assert.equal(parseGhText("").state, "unknown");
  assert.deepEqual(parseRemotes("origin\thttps://u:S3CRET@h/r (fetch)\norigin\thttps://u:S3CRET@h/r (push)\n"), [{ name: "origin", address: "https://h/r" }]);
  let now = 0, ghRuns = 0;
  const fail = (o) => Promise.reject(Object.assign(Error("x"), o));
  const reader = createConnectionReader((command, args) => {
    if (command === "gh") return ghRuns++, Promise.resolve({ stdout: json, stderr: "" });
    return Promise.resolve({ stdout: args[0] === "branch" ? "main\n" : "origin\tgit@h:o/r (fetch)\n", stderr: "" });
  }, () => now);
  const got = await reader("C:/p");
  assert.deepEqual(got.git, { state: "ok", branch: "main", remotes: [{ name: "origin", address: "h:o/r" }] });
  assert(!JSON.stringify(got).includes("S3CRET"));
  await reader("C:/q");
  assert.equal(ghRuns, 1);
  now = 300000;
  await reader("C:/q");
  assert.equal(ghRuns, 2);
  const bare = await createConnectionReader((command) =>
    command === "gh" ? fail({ code: "ENOENT" }) : fail({ code: 128, stderr: "fatal: not a git repository" }))("C:/p");
  assert.deepEqual([bare.github.state, bare.git.state], ["unknown", "none"]);
  const odd = await createConnectionReader(() => fail({ code: 128, stderr: "fatal: dubious ownership" }))("C:/p");
  assert.equal(odd.git.state, "unknown");
  const databases = parseDatabases(
    "Configured MCP servers\n\n  ✗ MariaDB_MCP  (disabled)\n    URL: http://127.0.0.1:9001/S3CRET?key=S3CRET\n\n  • notes\n    Command: x --token S3CRET\n\n" +
    "  • pg\n    Command: npx server-postgres postgres://me:S3CRET@db.test:5432/shop?ssl=S3CRET\n    Source: y\n\n  • lite\n    Command: sqlite-mcp --key S3CRET\n");
  assert.deepEqual(databases, [
    { name: "MariaDB_MCP", address: "http://127.0.0.1:9001" }, { name: "pg", address: "postgres://db.test:5432/shop" }, { name: "lite", address: "" }]);
  console.log("PASS connections: accounts and addresses without logins");
}
{
  // Running calls, the programs below a shell, and the id Paseo has Devin's icon for.
  const { activeCalls, collect, runningCall } = await import("../client/activity.ts");
  const { processTree } = await import("../server/devin-shells.ts");
  const { iconProvider } = await import("../shared/devin.ts");
  const call = (detail, status = "running", callId = "c", name = "t") => ({ type: "tool_call", callId, name, status, detail });
  assert.deepEqual(runningCall(call({ type: "edit", filePath: "C:\\w\\a.ts" })), { kind: "edit", label: "a.ts", path: "C:\\w\\a.ts" });
  assert.equal(runningCall(call({ type: "fetch", url: "https://u:p@h.test/a?key=S3CRET" })).label, "https://h.test/a");
  assert.deepEqual(runningCall(call({ type: "unknown" }, "running", "c", "Called find from serena")), { kind: "mcp", label: "serena · find" });
  assert.equal(runningCall(call({ type: "shell", command: "x" }, "completed")), null);
  assert.equal(runningCall(call({ type: "sub_agent" })), null);
  assert.equal(runningCall(call({ type: "shell", command: "x --token S3CRET" })).label, "x --token ***");
  // A command stays visible until a shell is found for it.
  const open = { a: runningCall(call({ type: "shell", command: "sleep 60" })), b: runningCall(call({ type: "read", filePath: "C:/w/a.ts" })), c: null };
  assert.deepEqual(activeCalls(open, false).map((x) => x.callId), ["a", "b"]);
  assert.deepEqual(activeCalls(open, true).map((x) => x.callId), ["b"]);
  const first = collect([{ seq: 1, item: call({ type: "search", query: "foo" }) }], "C:/w");
  assert.equal(first.calls.c.label, "foo");
  assert.equal(collect([{ seq: 2, item: call({ type: "search", query: "foo" }, "completed") }], "C:/w", first).calls.c, null);
  const p = (pid, parent, born, name, command = name) => ({ pid, parent, born, name, command });
  const below = processTree(
    [p(1, 0, 10, "bash.exe"), p(3, 2, 30, "python.exe", "python  a.py --token S3CRET"), p(2, 1, 20, "node.exe"), p(4, 1, 5, "old.exe"), p(5, 1, 21, "conhost.exe"), p(9, 8, 40, "other.exe")],
    { pid: 1, born: 10 });
  assert.deepEqual(below, [
    { pid: 2, name: "node", command: "node.exe", depth: 0 }, { pid: 3, name: "python", command: "python a.py --token ***", depth: 1 }]);
  assert.deepEqual(["devin-acp", "devin-dab", "codex"].map(iconProvider), ["devin", "devin", "codex"]);
  console.log("PASS running calls, programs below a shell, Devin icon id");
}
{
  // Background sessions can be put away; Paseo's internal ones and protected ones cannot.
  const { validateLeaf } = await import("../server/lifecycle.ts");
  const agent = (o) => ({ id: "a", workspaceId: "w", updatedAt: "1", status: "idle", archivedAt: null, labels: {}, pendingPermissions: [], ...o });
  const api = (a) => ({ agents: {
    list: async () => ({ entries: [{ agent: a }], pageInfo: { hasMore: false, nextCursor: null } }),
    ref: () => ({ address: { serverId: "h" }, refresh: async () => ({ agent: a }) }),
  } });
  const input = { host: "h", id: "a", workspace: "w", operation: "archive", protected: false, open: false };
  let notes = [];
  await validateLeaf(api(agent({})), input, notes);
  assert.deepEqual(notes, []);
  assert.equal((await validateLeaf(api(agent({ background: true })), input, notes)).id, "a");
  assert(notes.length === 1 && notes[0].includes("バックグラウンド"));
  await assert.rejects(validateLeaf(api(agent({ background: true, internal: true })), input), /内部/);
  await assert.rejects(validateLeaf(api(agent({ background: true })), { ...input, protected: true }), /保護/);
  await assert.rejects(validateLeaf(api(agent({ background: true })), { ...input, workspace: "x" }), /同一性/);
  console.log("PASS background sessions can be archived, internal ones cannot");
}
