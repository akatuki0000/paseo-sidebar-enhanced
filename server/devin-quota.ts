import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { CHANNEL_DIR, selectedChannel } from "./devin-cli.ts";

// The account's current quota, asked from Devin's own server the way the `devin` CLI asks it at
// every start. Devin prints it nowhere, and Devin Desktop's cached copy only changes while
// Desktop runs, so this is the only way to a current value.
//
// The saved login key is read for the one request and never stored, logged or put into an error.
// It is sent to this fixed address only, whatever address the credentials file names.
const SERVER = "https://server.codeium.com";
const PATH = "/exa.seat_management_pb.SeatManagementService/GetUserStatus";
const TIMEOUT_MS = 15000;

type Env = Record<string, string | undefined>;

function field(text: string, name: string) {
  const m = new RegExp("^\\s*" + name + '\\s*=\\s*"([^"\\\\]*)"', "m").exec(
    text,
  );
  return m?.[1] || null;
}

/** The login of the selected channel (NEXT or stable), or null when there is none for the official server. */
export async function readDevinKey(
  env: Env = process.env,
): Promise<string | null> {
  if (!env.APPDATA) return null;
  try {
    const text = await readFile(
      join(env.APPDATA, "devin", CHANNEL_DIR[selectedChannel(env)], "credentials.toml"),
      "utf8",
    );
    // An account of another server (an enterprise one) is not ours to ask here.
    const server = field(text, "api_server_url")?.replace(/\/+$/, "");
    return server === SERVER ? field(text, "windsurf_api_key") : null;
  } catch {
    return null;
  }
}

const num = (v: unknown) => {
  const n = typeof v === "string" && v.trim() ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

/**
 * GetUserStatus as the plan shape Devin Desktop caches. The server leaves fields that are zero
 * out of its answer, so a missing percentage of a quota plan means nothing is left.
 */
export function planFromStatus(body: unknown): unknown {
  const status = (body as any)?.userStatus?.planStatus;
  const info = status?.planInfo;
  if (!info || info.billingStrategy !== "BILLING_STRATEGY_QUOTA") return null;
  return {
    planName: info.planName,
    quota: {
      dailyRemainingPercent: num(status.dailyQuotaRemainingPercent) ?? 0,
      weeklyRemainingPercent: num(status.weeklyQuotaRemainingPercent) ?? 0,
      overageBalanceMicros: num(status.overageBalanceMicros) ?? 0,
      dailyResetAtUnix: num(status.dailyQuotaResetAtUnix),
      weeklyResetAtUnix: num(status.weeklyQuotaResetAtUnix),
      hideDailyQuota: info.hideDailyQuota === true,
      hideWeeklyQuota: info.hideWeeklyQuota === true,
    },
  };
}

/** Throws a short reason that never holds the key or the server's answer. */
export async function fetchDevinPlan(
  key: string,
  request: typeof fetch = fetch,
): Promise<unknown> {
  let response: Response;
  let body: unknown;
  try {
    response = await request(SERVER + PATH, {
      method: "POST",
      redirect: "error",
      headers: {
        "content-type": "application/json",
        "connect-protocol-version": "1",
      },
      body: JSON.stringify({
        metadata: {
          apiKey: key,
          ideName: "paseo-sidebar-enhanced",
          ideVersion: "0.1.0",
          extensionName: "paseo-sidebar-enhanced",
          extensionVersion: "0.1.0",
          locale: "ja",
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = response.ok ? await response.json() : null;
  } catch {
    throw Error("Devin のサーバーに接続できませんでした");
  }
  if (response.status === 401 || response.status === 403)
    throw Error("Devin のログインが無効です。Devin にログインし直してください");
  if (!response.ok)
    throw Error(
      "Devin のサーバーがエラーを返しました（" + response.status + "）",
    );
  const plan = planFromStatus(body);
  if (!plan) throw Error("Devin のサーバーの応答に残量がありません");
  return plan;
}
