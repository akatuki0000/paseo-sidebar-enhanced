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
  assert.deepEqual(DEFAULT_INLINE_PROVIDERS, ["devin-acp"]);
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
  assert.deepEqual([...DEVIN_PROVIDER_IDS], ["devin-acp", "devin-dab", "devin-dab-review"]);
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
  const { mentionedPaths, isOutputPath, createdPath, collect, readActivity, runningSubagents } =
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
  const capped = collect(many, "C:/w").outputs;
  assert.equal(capped.length, 50);
  assert.equal(capped[0].path, "C:/w/f59.md");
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
  const { DIVIDER, sectionHeights, tasksShare } = await import("../client/activity-layout.ts");
  const h = (area, rows, share = null) => sectionHeights({ area, header: 36, rows, share }).tasks;
  assert.equal(h(800, 90), 126);
  assert.equal(h(800, 900), 320);
  assert.equal(h(800, 0), 88);
  assert.equal(h(800, 0, 0.5), 400);
  assert.equal(h(800, 0, 1), 800 - DIVIDER - 88);
  assert.equal(h(100, 500, 0.9), (100 - DIVIDER) / 2);
  assert.equal(h(0, 0), 0);
  assert.equal(tasksShare(400, 800), 0.5);
  assert.equal(tasksShare(-50, 800), 88 / 800);
  assert.equal(tasksShare(10, 0), 0);
  const { fileIcon } = await import("../client/file-icons.ts");
  assert.notEqual(fileIcon("a.MD").svg, fileIcon("a.pdf").svg);
  assert.equal(fileIcon("a.xlsx").svg, fileIcon("a.pdf").svg);
  console.log("PASS activity tab section heights and file icons");
}
