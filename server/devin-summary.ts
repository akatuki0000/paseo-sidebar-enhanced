// Devin "child session" summary, built the way Devin Desktop builds it, with standard ACP
// only: (1) read the parent's transcript through session/load in one `devin acp` process,
// (2) hand it to a separate `devin acp --agent-type summarizer` session. The parent session
// itself never receives a prompt.
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const MESSAGE_LIMIT = 8000;
export const TRANSCRIPT_LIMIT = 200000;
export const SUMMARY_LIMIT = 16000;

type Update = {
  sessionUpdate?: string;
  content?: { type?: string; text?: string };
};
type Notify = (sessionId: string, update: Update) => void;

/** The `devin` command: the Paseo provider's own command, an override for tests, or the default install. */
export async function devinCommand(
  home: string | undefined,
): Promise<string[]> {
  const override = process.env.PASEO_SBE_DEVIN_CMD;
  if (override) {
    const parsed = JSON.parse(override);
    if (
      Array.isArray(parsed) &&
      parsed.every((x) => typeof x === "string") &&
      parsed.length
    )
      return parsed;
    throw Error("PASEO_SBE_DEVIN_CMD が不正です");
  }
  try {
    if (home) {
      const config = JSON.parse(
        await readFile(join(home, "config.json"), "utf8"),
      );
      const command = config?.agents?.providers?.["devin-acp"]?.command;
      if (
        Array.isArray(command) &&
        command.length &&
        command.every((x: unknown) => typeof x === "string")
      )
        // Without the trailing "acp": the caller adds its own arguments.
        return command[command.length - 1] === "acp"
          ? command.slice(0, -1)
          : command;
    }
  } catch {
    // fall through to the default install
  }
  const local = process.env.LOCALAPPDATA;
  if (!local) throw Error("Devin の実行ファイルを特定できません");
  return [
    join(
      local,
      "Programs",
      "Devin Next",
      "resources",
      "app",
      "extensions",
      "windsurf",
      "devin",
      "bin",
      "devin.exe",
    ),
  ];
}

class AcpProcess {
  private next = 1;
  private waiting = new Map<
    number,
    { ok: (v: any) => void; fail: (e: Error) => void }
  >();
  private buffer = "";
  private dead: Error | null = null;
  private child;
  constructor(
    command: string[],
    args: string[],
    private onUpdate: Notify,
  ) {
    this.child = spawn(command[0], [...command.slice(1), ...args], {
      stdio: ["pipe", "pipe", "ignore"],
      windowsHide: true,
      env: process.env,
    });
    this.child.on("error", (e) => this.fail(e));
    this.child.on("exit", (code) =>
      this.fail(Error("Devin が終了しました（コード " + code + "）")),
    );
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let i: number;
      while ((i = this.buffer.indexOf("\n")) >= 0) {
        const line = this.buffer.slice(0, i).trim();
        this.buffer = this.buffer.slice(i + 1);
        if (line) this.receive(line);
      }
    });
  }
  private fail(e: Error) {
    if (this.dead) return;
    this.dead = e;
    for (const w of this.waiting.values()) w.fail(e);
    this.waiting.clear();
  }
  private send(message: unknown) {
    if (!this.dead) this.child.stdin.write(JSON.stringify(message) + "\n");
  }
  private receive(line: string) {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return;
    }
    if (
      m.id !== undefined &&
      (m.result !== undefined || m.error) &&
      !m.method
    ) {
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      if (m.error) w.fail(Error(m.error.message ?? "ACP error"));
      else w.ok(m.result);
      return;
    }
    if (m.method === "session/update" && m.params)
      this.onUpdate(m.params.sessionId, m.params.update ?? {});
    else if (m.id !== undefined && m.method) {
      // A request from the agent. A summary needs no tools, files or permissions.
      if (m.method === "session/request_permission")
        this.send({
          jsonrpc: "2.0",
          id: m.id,
          result: { outcome: { outcome: "cancelled" } },
        });
      else
        this.send({
          jsonrpc: "2.0",
          id: m.id,
          error: { code: -32601, message: "not supported" },
        });
    }
  }
  request(method: string, params: unknown, timeoutMs: number): Promise<any> {
    if (this.dead) return Promise.reject(this.dead);
    const id = this.next++;
    return new Promise((ok, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        fail(Error(method + " が時間内に終わりませんでした"));
      }, timeoutMs);
      this.waiting.set(id, {
        ok: (v) => (clearTimeout(timer), ok(v)),
        fail: (e) => (clearTimeout(timer), fail(e)),
      });
      this.send({ jsonrpc: "2.0", id, method, params });
    });
  }
  close() {
    this.dead ??= Error("closed");
    try {
      this.child.stdin.end();
    } catch {}
    try {
      this.child.kill();
    } catch {}
  }
}

async function start(command: string[], args: string[], onUpdate: Notify) {
  const acp = new AcpProcess(command, args, onUpdate);
  try {
    const init = await acp.request(
      "initialize",
      { protocolVersion: 1, clientCapabilities: {} },
      30000,
    );
    return { acp, init };
  } catch (e) {
    acp.close();
    throw e;
  }
}

/** "=== MESSAGE N - Role ===" blocks, 8 KB per message, newest messages kept within 200 KB. */
export function serializeTranscript(
  messages: { role: string; text: string }[],
): string {
  const blocks = messages
    .map((m, i) => ({ i, text: m.text.trim() }))
    .filter((m) => m.text)
    .map((m) => {
      const role = messages[m.i].role;
      const body =
        m.text.length > MESSAGE_LIMIT
          ? m.text.slice(0, MESSAGE_LIMIT) + "…"
          : m.text;
      return "=== MESSAGE " + (m.i + 1) + " - " + role + " ===\n" + body;
    });
  const kept: string[] = [];
  let size = 0;
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (size + blocks[i].length + 2 > TRANSCRIPT_LIMIT) break;
    kept.unshift(blocks[i]);
    size += blocks[i].length + 2;
  }
  return kept.join("\n\n");
}

export async function readTranscript(
  command: string[],
  native: string,
  cwd: string,
) {
  const messages: { role: string; text: string }[] = [];
  const onUpdate: Notify = (_id, u) => {
    const role =
      u.sessionUpdate === "user_message_chunk"
        ? "User"
        : u.sessionUpdate === "agent_message_chunk"
          ? "Assistant"
          : null;
    const text = u.content?.type === "text" ? (u.content.text ?? "") : "";
    if (!role || !text) return;
    const last = messages[messages.length - 1];
    if (last?.role === role) last.text += text;
    else messages.push({ role, text });
  };
  const { acp, init } = await start(command, ["acp"], onUpdate);
  try {
    if (!init?.agentCapabilities?.loadSession)
      throw Error(
        "この Devin は会話の読み込み（session/load）に対応していません",
      );
    await acp.request(
      "session/load",
      { sessionId: native, cwd, mcpServers: [] },
      120000,
    );
  } finally {
    acp.close();
  }
  const transcript = serializeTranscript(messages);
  if (!transcript) throw Error("親セッションの会話を読み取れませんでした");
  return transcript;
}

export async function summarizeTranscript(
  command: string[],
  transcript: string,
) {
  let text = "";
  const { acp } = await start(
    command,
    ["acp", "--agent-type", "summarizer"],
    (_id, u) => {
      if (
        u.sessionUpdate === "agent_message_chunk" &&
        u.content?.type === "text"
      )
        text += u.content.text ?? "";
    },
  );
  let slug = "";
  try {
    const created = await acp.request(
      "session/new",
      { cwd: tmpdir(), mcpServers: [] },
      60000,
    );
    slug = String(created?.sessionId ?? "");
    await acp.request(
      "session/prompt",
      {
        sessionId: slug,
        prompt: [
          {
            type: "text",
            text:
              "Output a summary from the following messages:\n\n" + transcript,
          },
        ],
      },
      180000,
    );
  } finally {
    acp.close();
  }
  let summary = extractSummary(text);
  if (!summary && slug && /^[\w-]+$/.test(slug) && process.env.APPDATA) {
    try {
      summary = extractSummary(
        await readFile(
          join(process.env.APPDATA, "devin", "summaries", slug + ".md"),
          "utf8",
        ),
      );
    } catch {
      // no file either
    }
  }
  if (!summary) throw Error("要約が空でした");
  return summary.slice(0, SUMMARY_LIMIT);
}

export function extractSummary(text: string) {
  const m = /<summary>([\s\S]*?)<\/summary>/.exec(text);
  return (m ? m[1] : text).trim();
}
