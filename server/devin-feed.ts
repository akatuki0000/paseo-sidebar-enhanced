import type { UsageReport } from "@getpaseo/plugin/server";
import type { Quota } from "../shared/quota.ts";
import { limitInterval, MIN_INTERVAL_MS } from "./devin-usage.ts";

// How long after a turn the server is asked, so that the turn's use is counted by then.
export const SETTLE_MS = 3000;

export function quotaOf(report: UsageReport): Quota {
  if (report.status !== "available")
    return {
      live: false,
      reason:
        report.status === "error" ? report.error : "残量を取得できませんでした",
      windows: [],
    };
  const stale = report.details?.find((d) => d.id === "stale");
  return {
    live: !stale,
    ...(stale ? { reason: stale.value } : {}),
    windows: report.windows.flatMap((w) =>
      typeof w.remainingPct === "number"
        ? [{ id: w.id, remaining: w.remainingPct }]
        : [],
    ),
  };
}

type Timers = {
  now(): number;
  set(run: () => void, ms: number): unknown;
  clear(timer: unknown): void;
};
const realTimers: Timers = {
  now: () => performance.now(),
  set(run, ms) {
    const timer = setTimeout(run, ms);
    timer.unref?.();
    return timer;
  },
  clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
};

/**
 * One reader for Paseo's usage list and the sidebar, so the two share the minimum interval.
 * After a turn ends the value is read again, once for turns that end close together; a turn that
 * ends within the interval is read when the interval is over, not dropped.
 */
export function createUsageFeed(
  source: () => Promise<UsageReport>,
  timers: Timers = realTimers,
) {
  const sinks = new Set<(q: Quota) => void>();
  let readAt = -Infinity;
  let dueAt = -Infinity;
  let timer: unknown = null;
  let closed = false;
  const send = (sink: (q: Quota) => void, q: Quota) => {
    try {
      sink(q);
    } catch {}
  };
  const read = limitInterval(
    async () => {
      readAt = timers.now();
      const report = await source();
      if (!closed) for (const sink of sinks) send(sink, quotaOf(report));
      return report;
    },
    MIN_INTERVAL_MS,
    timers.now,
  );
  // Reads once the last turn's use can be seen. Nobody is asked while no sidebar is open.
  const check = () => {
    if (closed || timer !== null || !sinks.size || readAt >= dueAt) return;
    const now = timers.now();
    const wait = Math.max(dueAt - now, readAt + MIN_INTERVAL_MS - now);
    if (wait <= 0) return void read().catch(() => {});
    timer = timers.set(() => {
      timer = null;
      check();
    }, wait);
  };
  return {
    read,
    turnEnded() {
      dueAt = timers.now() + SETTLE_MS;
      check();
    },
    subscribe(sink: (q: Quota) => void) {
      sinks.add(sink);
      void read().then(
        (report) => {
          if (sinks.has(sink)) send(sink, quotaOf(report));
        },
        () => {},
      );
      check();
      return () => {
        sinks.delete(sink);
      };
    },
    close() {
      closed = true;
      sinks.clear();
      if (timer !== null) timers.clear(timer);
      timer = null;
    },
  };
}
