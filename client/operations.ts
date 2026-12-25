import type { getPaseoClient } from "@getpaseo/plugin/client";
import type { Item } from "./tree.ts";

type PaseoApi = ReturnType<typeof getPaseoClient>;
export type AgentProfile = NonNullable<
  Awaited<ReturnType<PaseoApi["config"]["get"]>>["config"]["agentProfiles"]
>[number];

export type ChildPlan = {
  parent: Item;
  provider: string;
  model: string;
  mode: string | null;
  thinking: string | null;
  // True: a new top-level session in the template's workspace, with no parent link.
  independent?: boolean;
  // True: a Devin "child session" — an independent session that starts with the parent's summary.
  devinChild?: boolean;
  profile?: AgentProfile;
};

export async function applyAgentProfile(
  api: PaseoApi,
  plan: ChildPlan,
  profile: AgentProfile,
): Promise<ChildPlan> {
  const provider = profile.provider.trim();
  let model = profile.model?.trim() ?? "";
  if (!model) {
    const catalog = await api.providers.listModels(provider as never, {
      cwd: plan.parent.cwd ?? "",
    });
    if (catalog.error) throw Error(catalog.error);
    const selectable = (catalog.models ?? []).filter(
      (m) => m.isSelectable !== false,
    );
    model = (selectable.find((m) => m.isDefault) ?? selectable[0])?.id ?? "";
    if (!model) throw Error("プロファイルの既定モデルを特定できません");
  }
  return {
    ...plan,
    provider,
    model,
    mode: profile.modeId?.trim() || null,
    thinking: profile.thinkingOptionId?.trim() || null,
    profile,
  };
}

export async function prepareChild(
  api: PaseoApi,
  parent: Item,
): Promise<ChildPlan> {
  if (parent.warning || parent.helper)
    throw new Error("親の所属または状態が不明です");
  const snapshot = (await api.agents.ref(parent.id).refresh())?.agent;
  if (
    !snapshot ||
    snapshot.id !== parent.id ||
    snapshot.workspaceId !== parent.workspace ||
    snapshot.archivedAt ||
    snapshot.background ||
    snapshot.internal ||
    snapshot.status === "initializing" ||
    snapshot.providerUnavailable ||
    !snapshot.model
  ) {
    throw new Error("利用可能な親セッションとモデルを確認できません");
  }
  return {
    parent,
    provider: snapshot.provider,
    model: snapshot.model,
    mode: snapshot.currentModeId ?? null,
    thinking: snapshot.thinkingOptionId ?? null,
  };
}

// Providers that have no system-prompt field (Devin over ACP): Paseo stores a profile's
// systemPrompt but the model never sees it, so the instructions are placed at the start of
// the first message instead, the same way the client attaches <parent_session_context>.
// The list is a plugin setting; this is its default.
export const DEFAULT_INLINE_PROVIDERS = ["devin-acp", "devin-cli", "devin-cli-swe-check", "devin-cli-codemap"];
const BLOCK_START = '<system_prompt note="Paseo agent profile';
export function profileInstructionBlock(name: string, system: string) {
  return (
    BLOCK_START +
    " '" +
    name +
    "' instructions, attached by the user's client. Follow them as system-level instructions for this whole session.\">\n" +
    system.trim() +
    "\n</system_prompt>"
  );
}
// Puts the block at the start of a prompt, replacing a profile block already there.
export function insertProfileInstructions(prompt: string, block: string) {
  const rest = prompt.startsWith(BLOCK_START)
    ? prompt.replace(
        /^<system_prompt note="Paseo agent profile[\s\S]*?<\/system_prompt>\s*/,
        "",
      )
    : prompt;
  return block + (rest.trim() ? "\n\n" + rest : "");
}
export function withProfileInstructions(
  plan: ChildPlan,
  prompt: string,
  providers: readonly string[] = DEFAULT_INLINE_PROVIDERS,
) {
  const system = plan.profile?.systemPrompt?.trim();
  if (!system || !providers.includes(plan.provider)) return prompt;
  const task = prompt.trim();
  return (
    profileInstructionBlock(plan.profile?.name ?? "", system) +
    "\n\n" +
    (task ||
      "（最初のタスクはまだありません。上記の指示を踏まえ、ユーザーの最初の指示を待ってください。）")
  );
}

export async function createChild(
  api: PaseoApi,
  plan: ChildPlan,
  title: string,
  prompt: string,
  requestId: string,
  inlineProviders?: readonly string[],
) {
  const latest = await prepareChild(api, plan.parent);
  // An independent session runs with the settings picked in the dialog, so only the
  // sub-agent case must match its parent.
  if (plan.independent && !plan.model)
    throw new Error("モデルを選択してください");
  if (
    !plan.independent &&
    (latest.provider !== plan.provider ||
      latest.model !== plan.model ||
      latest.mode !== plan.mode ||
      latest.thinking !== plan.thinking)
  ) {
    throw new Error("親の設定が変化しました。再確認してください");
  }
  const workspace = api.workspaces.ref(plan.parent.workspace);
  const handle = await workspace.agents.create({
    idempotencyKey: requestId,
    ...(plan.independent ? {} : { parent: plan.parent.id }),
    config: {
      provider: plan.provider + "/" + plan.model,
      modeId: plan.mode ?? undefined,
      thinkingOptionId: plan.thinking ?? undefined,
      ...(plan.profile
        ? {
            options: plan.profile.options ?? plan.profile.featureValues,
            systemPrompt: plan.profile.systemPrompt?.trim() || undefined,
          }
        : {}),
    },
    title: title.trim() || undefined,
    prompt:
      withProfileInstructions(plan, prompt, inlineProviders).trim() ||
      undefined,
    background: false,
  });
  return handle.id;
}
