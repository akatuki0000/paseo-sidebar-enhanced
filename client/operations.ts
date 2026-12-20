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

// Devin (a generic ACP provider) has no system-prompt field, so a profile's
// systemPrompt would be accepted by Paseo and never reach the model. For Devin the
// instructions are therefore placed at the start of the first message, the same
// way the client already attaches <parent_session_context>.
export function withProfileInstructions(plan: ChildPlan, prompt: string) {
  const system = plan.profile?.systemPrompt?.trim();
  if (!system || plan.provider !== "devin-acp") return prompt;
  const task = prompt.trim();
  return (
    "<system_prompt note=\"Paseo agent profile '" +
    (plan.profile?.name ?? "") +
    "' instructions, attached by the user's client. Follow them as system-level instructions for this whole session.\">\n" +
    system +
    "\n</system_prompt>\n\n" +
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
    prompt: withProfileInstructions(plan, prompt).trim() || undefined,
    background: false,
  });
  return handle.id;
}
