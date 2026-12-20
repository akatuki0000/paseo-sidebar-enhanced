import type { UsageReport, UsageWindow } from "@getpaseo/plugin/server";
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

/** Devin Desktop caches the account's plan and quota; this turns that cache into a report. */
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

export async function readDevinUsage(file?: string): Promise<UsageReport> {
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
