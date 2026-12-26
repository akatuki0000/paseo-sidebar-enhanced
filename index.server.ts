import {
  prepareNativeFork,
  previewNativeFork,
  executeNativeFork,
  type NativeForkTarget,
} from "./shared/native-fork.ts";
import {
  checkForkSource,
  checkForkTarget,
  encodeNativeId,
  devinSessionIdOf,
  channelOf,
  nativeIdOf,
  verifySharedContext,
} from "./server/native-fork.ts";
import { listDirectory } from "./server/lifecycle.ts";
import { protection, protectionHost } from "./shared/protection.ts";
import { childCreated } from "./shared/children.ts";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { execCommand } from "@getpaseo/plugin/server";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  previewLifecycle,
  executeLifecycle,
  renameSession,
  type LifecycleRequest,
} from "./shared/lifecycle.ts";
import { validateLeaf } from "./server/lifecycle.ts";
import {
  devinAnnotations,
  devinContext,
  devinShells,
  isDevinProvider,
  summarizeParent,
} from "./shared/devin.ts";
import { readDevinAnnotations } from "./server/devin-state.ts";
import { readCachedDevinUsage, readDevinUsage } from "./server/devin-usage.ts";
import { readDevinKey } from "./server/devin-quota.ts";
import { createUsageFeed, quotaOf } from "./server/devin-feed.ts";
import { quotaChanged, refreshQuota } from "./shared/quota.ts";
import { createContextReader } from "./server/devin-context.ts";
import { createConnectionReader } from "./server/connections.ts";
import { sessionConnections, shellProcesses } from "./shared/connections.ts";
import { findMissing } from "./server/files.ts";
import { missingFiles } from "./shared/files.ts";
import {
  createShellReader,
  devinLogDirs,
  findLog,
  isAlive,
  isLogOwner,
  readLog,
  windowsBelow,
  windowsFamily,
  type DevinLog,
} from "./server/devin-shells.ts";
import { z } from "zod";
import {
  devinCommand,
  readTranscript,
  serializeTranscript,
  summarizeTranscript,
  TRANSCRIPT_LIMIT,
} from "./server/devin-summary.ts";
import {
  isSessionLocked,
  timelineMessages,
} from "./server/timeline-transcript.ts";

export default function contribute(server: PluginServerContext) {
  const pending = new Map<
    string,
    {
      request: LifecycleRequest;
      revision: string;
      affected: string[];
      expires: number;
    }
  >();
  let busy = false;
  const hostProtection = server.registerSettings(protection);
  server.handle(protectionHost, async () => {
    const home = process.env.PASEO_HOME;
    if (!home || !isAbsolute(home)) throw Error("Host unknown");
    return { host: (await readFile(join(home, "server-id"), "utf8")).trim() };
  });
  async function checkProtection(id: string) {
    const state = await hostProtection.read();
    if (state.status !== "ready" || state.values.ids.includes(id))
      throw Error("ホストで保護済み、または保護設定を取得できません");
  }
  const processes = {
    // Only Windows is supported: elsewhere no log is looked for.
    dirs: process.platform === "win32" ? devinLogDirs() : [],
    alive: isAlive,
    family: windowsFamily(execCommand),
    now: Date.now,
  };
  const readShells = createShellReader(processes);
  // Checking whose process a log is takes seconds: the answer holds for a while.
  const owned = new Map<string, { log: DevinLog; until: number }>();
  const readContext = createContextReader({
    async run([command, ...rest], args, cwd) {
      const { stdout } = await execCommand(
        command,
        // Without it Devin may start a background daemon just to answer.
        [...rest, ...args, "--process-model", "in-process"],
        { cwd, timeout: 30000, maxBuffer: 8 * 1024 * 1024 },
      );
      return String(stdout);
    },
    async log(session) {
      const known = owned.get(session);
      if (known && Date.now() < known.until && isAlive(known.log.pid))
        return known.log;
      owned.delete(session);
      const log = await findLog(processes, session);
      if (!log || !isLogOwner(log, await processes.family(log.pid)))
        return null;
      owned.set(session, { log, until: Date.now() + 300000 });
      return log;
    },
    text: readLog,
    now: Date.now,
  });
  server.handle(devinContext, async ({ agent }, { paseo }) => {
    const a = (await paseo.agents.ref(agent).refresh())?.agent;
    const session = a && devinSessionIdOf(a);
    if (!a?.cwd || !session) throw Error("Devin のセッションを特定できません");
    const command = await devinCommand(process.env.PASEO_HOME, {
      provider: a.provider,
      channel: channelOf(a),
    });
    return readContext(session, a.cwd, command);
  });
  // Paseo agent → Devin session. It does not change while the agent exists.
  const devinSessions = new Map<string, string>();
  server.handle(devinShells, async ({ agent }, { paseo }) => {
    if (process.platform !== "win32") return { available: false, shells: [] };
    let session = devinSessions.get(agent);
    if (!session) {
      const a = (await paseo.agents.ref(agent).refresh())?.agent;
      session = (a && devinSessionIdOf(a)) || undefined;
      if (!session) return { available: false, shells: [] };
      devinSessions.set(agent, session);
    }
    return { available: true, shells: await readShells(session) };
  });
  const below = windowsBelow(execCommand);
  server.handle(shellProcesses, async ({ agent, shell }) => {
    // Only a shell that was listed for this session; no process id is taken from outside.
    const session = devinSessions.get(agent);
    const root = session && readShells.process(session, shell);
    const processes = root ? await below(root) : null;
    return { available: !!processes, processes: processes ?? [] };
  });
  const readConnections = createConnectionReader((command, args, cwd) =>
    execCommand(command, args, { cwd, timeout: 15000 }),
  );
  server.handle(sessionConnections, async ({ agent }, { paseo }) => {
    const a = (await paseo.agents.ref(agent).refresh())?.agent;
    if (!a?.cwd) throw Error("セッションのフォルダを確認できません");
    return readConnections(a.cwd);
  });
  server.handle(missingFiles, async ({ paths }) => ({
    missing: await findMissing(paths),
  }));
  const subscribers = new Set<
    (event: {
      host: string;
      id: string;
      workspace: string;
      parent: string;
    }) => void
  >();
  server.handle(childCreated, (_input, { push }) => {
    subscribers.add(push);
    return () => {
      subscribers.delete(push);
    };
  });
  const removeHook = server.addHook(
    "agent.create.after",
    async ({ agent }, { paseo }) => {
      if (
        !agent.parentAgentId ||
        !agent.workspaceId ||
        agent.background ||
        !subscribers.size
      )
        return;
      try {
        const host = paseo.agents.ref(agent.id).address.serverId;
        if (!host) return;
        for (const send of subscribers)
          try {
            send({
              host,
              id: agent.id,
              workspace: agent.workspaceId,
              parent: agent.parentAgentId,
            });
          } catch {}
      } catch {}
    },
  );
  async function identity(host: string) {
    const home = process.env.PASEO_HOME;
    if (
      !home ||
      !isAbsolute(home) ||
      (await readFile(join(home, "server-id"), "utf8")).trim() !== host
    )
      throw Error("プラグインのホストを確認できません");
    return home;
  }
  async function officialCli(home: string, host: string) {
    const cli = process.env.PASEO_CLI;
    if (!cli || !isAbsolute(cli))
      throw Error("このdaemonの公式CLIを確認できません");
    const lock = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8"));
    if (
      lock.serverId !== host ||
      typeof lock.listen !== "string" ||
      !lock.listen
    )
      throw Error("CLIの接続先を確認できません");
    return cli;
  }
  async function deleteCli(home: string, host: string, id: string) {
    const cli = await officialCli(home, host);
    const result = await execCommand(
      cli,
      ["agent", "delete", id, "--home", home, "--json"],
      { timeout: 15000, maxBuffer: 65536, cwd: home },
    );
    const parsed = JSON.parse(result.stdout);
    const output = parsed.data ?? parsed;
    if (
      output.deletedCount !== 1 ||
      output.agentIds?.length !== 1 ||
      output.agentIds[0] !== id
    )
      throw Error("完全削除の応答を確認できません");
  }
  const forkPlans = new Map<
    string,
    {
      input: NativeForkTarget;
      sourceNative: string;
      revision: string;
      expires: number;
    }
  >();
  // Devin's quota, for Paseo's usage summary and for the sidebar. Paseo lists usage again only
  // every few minutes and takes no pushed value from a plugin; the sidebar follows each turn.
  const usageFeed = createUsageFeed(() => readDevinUsage());
  server.handle(quotaChanged, (_input, { push }) => usageFeed.subscribe(push));
  server.handle(refreshQuota, async () => quotaOf(await usageFeed.read()));
  const removeTurnHook = server.addHook(
    "agent.turn.after",
    async ({ agent }) => {
      if (isDevinProvider(agent.provider)) usageFeed.turnEnded();
    },
  );
  server.registerUsageSource({
    id: "devin-desktop",
    label: "Devin",
    // No provider hint: a usage source may only name providers this plugin registers.
    input: z.object({}),
    cacheTtlMs: 60000,
    async discover() {
      // Local files only: the server is asked by fetch.
      return (await readDevinKey()) ||
        (await readCachedDevinUsage()).status === "available"
        ? [
            {
              key: "devin-desktop",
              label: "Devin",
              harness: "Devin",
              input: {},
            },
          ]
        : [];
    },
    async fetch() {
      return usageFeed.read();
    },
  });
  server.handle(devinAnnotations, async (input, { paseo }) => {
    const state = await readDevinAnnotations();
    const natives: Record<string, string> = {};
    // The Devin session id of a Paseo agent is its provider handle.
    const ids = [...new Set(input.agents)];
    for (let i = 0; i < ids.length; i += 8)
      await Promise.all(
        ids.slice(i, i + 8).map(async (id) => {
          try {
            const a = (await paseo.agents.ref(id).refresh())?.agent;
            if (!a || !isDevinProvider(a.provider)) return;
            const native = devinSessionIdOf(a);
            if (native) natives[id] = native;
          } catch {
            // An agent that cannot be read simply gets no Devin classification.
          }
        }),
      );
    return state.available
      ? { available: true, annotations: state.annotations, natives }
      : { available: false, reason: state.reason, annotations: {}, natives };
  });
  server.handle(summarizeParent, async (input, { paseo }) => {
    const a = (await paseo.agents.ref(input.parent).refresh())?.agent;
    if (!a || a.workspaceId !== input.workspace)
      throw Error("親セッションを確認できません");
    if (!isDevinProvider(a.provider))
      throw Error("Devin のセッションだけが対象です");
    if (a.archivedAt) throw Error("保管済みのセッションは対象外です");
    if (a.status === "running" || a.pendingPermissions.length)
      throw Error(
        "親が実行中です（状態: " +
          a.status +
          "）。完了を待ってから実行してください",
      );
    const native = devinSessionIdOf(a);
    if (!native) throw Error("親の Devin セッションIDを特定できません");
    // The parent receives no prompt: its transcript is read with session/load and
    // summarized by a separate summarizer session, as Devin Desktop does.
    const command = await devinCommand(process.env.PASEO_HOME, {
      provider: a.provider,
      channel: channelOf(a),
    });
    let transcript: string;
    try {
      transcript = await readTranscript(command, native, a.cwd);
    } catch (e) {
      if (!isSessionLocked(e)) throw e;
      // Paseo has the parent open, so its own copy of the conversation is at hand.
      transcript = serializeTranscript(
        await timelineMessages(paseo, a.id, TRANSCRIPT_LIMIT),
      );
      if (!transcript)
        throw Error(
          "親セッションは別のプロセスで開かれており、Paseo にも会話履歴がありません。Devin Desktop などで開いている場合は閉じてから、もう一度作成してください",
        );
    }
    return { summary: await summarizeTranscript(command, transcript) };
  });
  server.handle(prepareNativeFork, async (input, { paseo }) => {
    await identity(input.host);
    const { parent, parentNativeId } = await checkForkSource(paseo, input);
    const command = await devinCommand(process.env.PASEO_HOME, {
      provider: parent.provider,
      channel: channelOf(parent),
    });
    return {
      parentNativeId,
      command: "& " + command.map((x) => "'" + x.replace(/'/g, "''") + "'").join(" "),
      cwd: parent.cwd,
      title: parent.title ?? parent.id,
    };
  });
  server.handle(previewNativeFork, async (input, { paseo }) => {
    await identity(input.host);
    if (!process.env.PASEO_CLI || !isAbsolute(process.env.PASEO_CLI))
      throw Error("このdaemonの公式CLIを確認できません");
    const { parent, parentNativeId } = await checkForkTarget(paseo, input);
    for (const [id, plan] of forkPlans)
      if (plan.expires < Date.now()) forkPlans.delete(id);
    const token = randomUUID(),
      expires = Date.now() + 60000;
    forkPlans.set(token, {
      input,
      sourceNative: parentNativeId,
      revision: parent.updatedAt,
      expires,
    });
    return { token, expires, parentNativeId, forkId: input.forkId };
  });
  server.handle(executeNativeFork, async (input, { paseo }) => {
    if (busy) throw Error("別の操作を実行中です");
    const { token, ...request } = input;
    const plan = forkPlans.get(token);
    forkPlans.delete(token);
    if (
      !plan ||
      plan.expires < Date.now() ||
      JSON.stringify(plan.input) !== JSON.stringify(request)
    )
      throw Error("確認内容が期限切れまたは変更されました");
    busy = true;
    try {
      const home = await identity(request.host);
      const { parent, parentNativeId } = await checkForkTarget(paseo, request);
      if (
        plan.expires < Date.now() ||
        parentNativeId !== plan.sourceNative ||
        parent.updatedAt !== plan.revision
      )
        throw Error("親の状態が変化しました。再確認してください");
      const cli = process.env.PASEO_CLI;
      const lock = JSON.parse(await readFile(join(home, "paseo.pid"), "utf8"));
      if (
        !cli ||
        !isAbsolute(cli) ||
        lock.serverId !== request.host ||
        !lock.listen
      )
        throw Error("CLIホストを確認できません");
      const before = await listDirectory(paseo);
      const result = await execCommand(
        cli,
        [
          "agent",
          "import",
          encodeNativeId(request.forkId, channelOf(parent)),
          "--provider",
          parent.provider,
          "--cwd",
          parent.cwd,
          "--label",
          "paseo.parent-agent-id=" + parent.id,
          "--home",
          home,
          "--json",
        ],
        { timeout: 60000, maxBuffer: 65536, cwd: parent.cwd },
      );
      const parsed = JSON.parse(result.stdout),
        output = parsed.data ?? parsed;
      if (
        typeof output.agentId !== "string" ||
        before.has(output.agentId) ||
        output.agentId === parent.id
      )
        throw Error(
          "新規登録結果が確認できません。再実行せず一覧を確認してください",
        );
      const imported = (await paseo.agents.ref(output.agentId).refresh())
        ?.agent;
      const after = (await paseo.agents.ref(parent.id).refresh())?.agent;
      if (
        !imported ||
        nativeIdOf(imported) !== request.forkId ||
        imported.workspaceId !== parent.workspaceId ||
        imported.labels["paseo.parent-agent-id"] !== parent.id ||
        !after ||
        nativeIdOf(after) !== parentNativeId ||
        after.archivedAt ||
        after.status !== parent.status
      )
        throw Error(
          "登録結果または親の状態が一致しません。自動再実行・削除は行いません",
        );
      let sharedMessages = 0;
      try {
        sharedMessages = await verifySharedContext(
          paseo,
          parent.id,
          imported.id,
        );
      } catch {}
      return {
        agentId: imported.id,
        parentId: parent.id,
        workspace: request.workspace,
        sharedContext: sharedMessages > 0,
        sharedMessages,
      };
    } finally {
      busy = false;
    }
  });
  server.handle(renameSession, async (input, { paseo }) => {
    const home = await identity(input.host);
    const handle = paseo.agents.ref(input.id);
    const before = (await handle.refresh())?.agent;
    if (
      handle.address.serverId !== input.host ||
      before?.id !== input.id ||
      before.workspaceId !== input.workspace
    )
      throw Error("セッションの同一性を確認できません");
    if (before.title === input.name) return { title: input.name };
    const cli = await officialCli(home, input.host);
    const result = await execCommand(
      cli,
      [
        "agent",
        "update",
        input.id,
        "--name=" + input.name,
        "--home",
        home,
        "--json",
      ],
      { timeout: 15000, maxBuffer: 65536, cwd: home },
    );
    const parsed = JSON.parse(result.stdout);
    const output = parsed.data ?? parsed;
    const after = (await handle.refresh())?.agent;
    if (
      output.agentId !== input.id ||
      output.name !== input.name ||
      after?.title !== input.name ||
      after.workspaceId !== input.workspace
    )
      throw Error("セッション名の更新結果を確認できません");
    return { title: input.name };
  });
  server.handle(previewLifecycle, async (input, { paseo }) => {
    await identity(input.host);
    await checkProtection(input.id);
    const notes: string[] = [],
      affected: string[] = [];
    const record = await validateLeaf(paseo, input, notes, affected);
    if (
      input.operation === "delete" &&
      (!process.env.PASEO_CLI || !isAbsolute(process.env.PASEO_CLI))
    )
      throw Error("公式CLIが利用できません");
    for (const [token, entry] of pending)
      if (entry.expires < Date.now()) pending.delete(token);
    const token = randomUUID(),
      expires = Date.now() + 30000;
    pending.set(token, {
      request: input,
      revision: record.updatedAt,
      affected,
      expires,
    });
    return {
      token,
      title: record.title ?? record.id,
      state: record.status,
      archived: !!record.archivedAt,
      notes,
      expires,
    };
  });
  server.handle(executeLifecycle, async (input, { paseo }) => {
    if (busy) throw Error("別の操作を実行中です");
    const { token, ...request } = input;
    const review = pending.get(token);
    pending.delete(token);
    if (
      !review ||
      review.expires < Date.now() ||
      JSON.stringify(review.request) !== JSON.stringify(request)
    )
      throw Error("確認内容が無効です");
    busy = true;
    try {
      const home = await identity(request.host);
      await checkProtection(request.id);
      const affected: string[] = [];
      const actual = await validateLeaf(paseo, request, [], affected);
      if (review.expires < Date.now()) throw Error("確認期限切れです");
      // A new child does not touch the session itself. Fewer are fine: a bulk operation puts
      // the children away before their parent.
      if (
        actual.updatedAt !== review.revision ||
        affected.some((id) => !review.affected.includes(id))
      )
        throw Error("状態が変化しました。再確認してください");
      if (request.operation === "archive") {
        await paseo.agents.ref(request.id).archive();
        if (!(await paseo.agents.ref(request.id).refresh())?.agent.archivedAt)
          throw Error("アーカイブ結果を確認できません");
      } else {
        await deleteCli(home, request.host, request.id);
        if (await paseo.agents.ref(request.id).refresh())
          throw Error("削除結果を確認できません");
      }
      return { done: true as const };
    } finally {
      busy = false;
    }
  });
  return () => {
    pending.clear();
    forkPlans.clear();
    subscribers.clear();
    usageFeed.close();
    void removeTurnHook();
    void removeHook();
  };
}
