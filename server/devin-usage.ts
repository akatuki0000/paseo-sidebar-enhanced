import type { UsageReport, UsageWindow } from "@getpaseo/plugin/server";
import { fetchDevinPlan, readDevinKey } from "./devin-quota.ts";
import { readStateRows } from "./devin-state.ts";

const KEY = "windsurf.reactSettings.cachedPlanInfoData:%";

// Seconds or milliseconds since the epoch, whichever the field holds.
const iso = (v: unknown) => {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return null;
  return new Date(v < 1e12 ? v * 1000 : v).toISOString();
};
const pct = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v)
    ? Math.min(100, Math.max(0, v))
    : null;
const tone = (used: number | null): UsageWindow["tone"] =>
  used === null
    ? "default"
    : used >= 90
      ? "danger"
      : used >= 75
        ? "warning"
        : "ok";

/** Turns a plan with its quota, in the shape Devin Desktop caches it, into a report. */
export function usageFromPlan(
  plan: unknown,
  observedAt?: string,
): UsageReport | null {
  if (!plan || typeof plan !== "object") return null;
  const p = plan as Record<string, unknown>;
  const q = (p.quota && typeof p.quota === "object" ? p.quota : null) as Record<
    string,
    unknown
  > | null;
  if (!q) return null;
  const windows: UsageWindow[] = [];
  const add = (
    id: string,
    label: string,
    shortLabel: string,
    remaining: unknown,
    reset: unknown,
    hidden: unknown,
    durationSeconds: number,
  ) => {
    const left = pct(remaining);
    if (hidden === true || left === null) return;
    const used = 100 - left;
    windows.push({
      id,
      label,
      shortLabel,
      summary: true,
      usedPct: used,
      remainingPct: left,
      resetsAt: iso(reset),
      durationSeconds,
      tone: tone(used),
    });
  };
  add(
    "daily",
    "Daily",
    "day",
    q.dailyRemainingPercent,
    q.dailyResetAtUnix,
    q.hideDailyQuota,
    86400,
  );
  add(
    "weekly",
    "Weekly",
    "wk",
    q.weeklyRemainingPercent,
    q.weeklyResetAtUnix,
    q.hideWeeklyQuota,
    604800,
  );
  const micros = q.overageBalanceMicros;
  const balances =
    typeof micros === "number" && Number.isFinite(micros) && micros > 0
      ? [
          {
            id: "overage",
            label: "Overage balance",
            shortLabel: "extra",
            remaining: micros / 1_000_000,
            unit: "usd" as const,
          },
        ]
      : undefined;
  if (!windows.length && !balances) return null;
  return {
    status: "available",
    planLabel: typeof p.planName === "string" ? p.planName : undefined,
    observedAt,
    windows,
    balances,
  };
}

/** The values Devin Desktop saved when it last ran; they can be old. */
export async function readCachedDevinUsage(
  file?: string,
): Promise<UsageReport> {
  const r = await readStateRows(KEY, file);
  if (!r.available) return { status: "error", error: r.reason };
  for (const row of r.rows) {
    try {
      const text =
        typeof row.value === "string"
          ? row.value
          : Buffer.from(row.value as Uint8Array).toString("utf8");
      const report = usageFromPlan(JSON.parse(text));
      if (report) return report;
    } catch {
      // A damaged entry is skipped.
    }
  }
  return {
    status: "error",
    error:
      "Devin Desktop に使用状況のキャッシュがありません。Devin Desktop を一度開いてください",
  };
}

/** Current values from Devin's server; the saved ones, marked as such, when that fails. */
export async function readDevinUsage(
  deps: {
    key?: () => Promise<string | null>;
    plan?: (key: string) => Promise<unknown>;
    cached?: () => Promise<UsageReport>;
  } = {},
): Promise<UsageReport> {
  let reason = "Devin のログイン情報が見つかりません";
  try {
    const key = await (deps.key ?? readDevinKey)();
    if (key) {
      const report = usageFromPlan(
        await (deps.plan ?? fetchDevinPlan)(key),
        new Date().toISOString(),
      );
      if (report) return report;
      reason = "Devin のサーバーの応答に残量がありません";
    }
  } catch (e) {
    reason = e instanceof Error ? e.message : "不明なエラー";
  }
  const saved = await (deps.cached ?? readCachedDevinUsage)();
  if (saved.status !== "available") return { status: "error", error: reason };
  return {
    ...saved,
    planLabel: [saved.planLabel, "保存値"].filter(Boolean).join(" · "),
    details: [
      {
        id: "stale",
        label: "古い可能性があります",
        value: "Devin Desktop の保存値です。" + reason,
        tone: "warning",
      },
    ],
  };
}

/** Devin's server is asked at most this often, however often Refresh is pressed. */
export const MIN_INTERVAL_MS = 30000;

/**
 * Runs `read` at most once per interval, counted from its start. Calls in between, and calls
 * while one is running, get that same result, a failed one included.
 */
export function limitInterval<T>(
  read: () => Promise<T>,
  intervalMs: number,
  // Not the wall clock, which can be set back.
  now: () => number = () => performance.now(),
): () => Promise<T> {
  let last: { at: number; result: Promise<T> } | null = null;
  let running = false;
  return () => {
    if (last && (running || now() - last.at < intervalMs)) return last.result;
    running = true;
    const result = read().finally(() => {
      running = false;
    });
    last = { at: now(), result };
    return result;
  };
}

export const currentDevinUsage = limitInterval(
  () => readDevinUsage(),
  MIN_INTERVAL_MS,
);
