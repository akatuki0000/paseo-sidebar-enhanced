import { copyFile, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DevinAnnotation } from "../shared/devin.ts";

const PREFIX = "devin.desktopShell.localSessionAnnotations.";
const ID_PREFIX = "devin-acp/devin-cli/";
const idOf = (v: unknown) =>
  typeof v === "string" && v.startsWith(ID_PREFIX)
    ? v.slice(ID_PREFIX.length)
    : null;

// Pure: turns the stored rows into annotations keyed by Devin session id. When several
// accounts stored an entry for the same session, the account with more entries wins.
export function parseAnnotations(
  rows: { key: string; value: unknown }[],
): Record<string, DevinAnnotation> {
  const parsed: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (!row.key.startsWith(PREFIX)) continue;
    try {
      const v = JSON.parse(
        typeof row.value === "string"
          ? row.value
          : Buffer.from(row.value as Uint8Array).toString("utf8"),
      );
      if (v && typeof v === "object" && !Array.isArray(v)) parsed.push(v);
    } catch {
      // A damaged entry is skipped, never repaired.
    }
  }
  parsed.sort((a, b) => Object.keys(b).length - Object.keys(a).length);
  const out: Record<string, DevinAnnotation> = {};
  for (const set of parsed) {
    for (const [k, raw] of Object.entries(set)) {
      const id = idOf(k);
      if (!id || out[id] || !raw || typeof raw !== "object") continue;
      const r = raw as Record<string, unknown>;
      const folder =
        typeof r.folder === "string" && r.folder.trim()
          ? r.folder.trim()
          : null;
      out[id] = {
        folder: folder && folder.length <= 120 ? folder : null,
        parent: idOf(r.parent),
        done: r.done === true,
        archived: r.archived === true,
      };
    }
  }
  return out;
}

export function statePath(env = process.env) {
  // PASEO_SBE_DEVIN_STATE exists for the isolated tests only.
  if (env.PASEO_SBE_DEVIN_STATE) return env.PASEO_SBE_DEVIN_STATE;
  if (!env.APPDATA) return null;
  return join(
    env.APPDATA,
    "Devin - Next",
    "User",
    "globalStorage",
    "state.vscdb",
  );
}

// Reads rows of a private snapshot copy of Devin Desktop's state database. The original
// is never opened, so it cannot be locked or changed.
export async function readStateRows(
  like: string,
  file = statePath(),
): Promise<
  | { available: true; rows: { key: string; value: unknown }[] }
  | { available: false; reason: string }
> {
  if (!file)
    return {
      available: false as const,
      reason: "Devin Desktop の保存場所を特定できません",
    };
  try {
    await stat(file);
  } catch {
    return {
      available: false as const,
      reason: "Devin Desktop の状態ファイルが見つかりません",
    };
  }
  const dir = await mkdtemp(join(tmpdir(), "sbe-devin-"));
  try {
    const copy = join(dir, "state.vscdb");
    await copyFile(file, copy);
    for (const ext of ["-wal", "-shm"])
      await copyFile(file + ext, copy + ext).catch(() => undefined);
    const { DatabaseSync } = (await import("node:sqlite")) as unknown as {
      DatabaseSync: new (
        path: string,
        options: { readOnly: boolean },
      ) => {
        prepare(sql: string): { all(...args: unknown[]): unknown[] };
        close(): void;
      };
    };
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      const rows = db
        .prepare("SELECT key, value FROM ItemTable WHERE key LIKE ?")
        .all(like) as { key: string; value: unknown }[];
      return { available: true as const, rows };
    } finally {
      db.close();
    }
  } catch (e) {
    return {
      available: false as const,
      reason:
        "Devin Desktop の状態を読めません: " +
        (e instanceof Error ? e.message : String(e)).slice(0, 120),
    };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function readDevinAnnotations(file = statePath()) {
  const r = await readStateRows(PREFIX + "%", file);
  return r.available
    ? { available: true as const, annotations: parseAnnotations(r.rows) }
    : r;
}
