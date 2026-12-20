import type { getPaseoClient } from "@getpaseo/plugin/client";

type PaseoApi = ReturnType<typeof getPaseoClient>;
import type { Item } from "./tree.ts";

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
};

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
    },
    title: title.trim() || undefined,
    prompt: prompt.trim() || undefined,
    background: false,
  });
  return handle.id;
}
