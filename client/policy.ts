import { key, type Item } from "./tree.ts";
type Evidence = Item & {
  runtime?: string;
  protected?: boolean;
  open?: boolean;
  background?: boolean;
  fresh?: boolean;
};
export function preview(
  items: Evidence[],
  ids: string[],
  visible: Set<string>,
  protectedKeys: Set<string>,
) {
  const index = new Map<string, Evidence>(),
    duplicates = new Set<string>(),
    parents = new Set<string>();
  for (const a of items) {
    const id = key(a.host, a.id);
    if (index.has(id)) duplicates.add(id);
    index.set(id, a);
    if (a.parent) parents.add(key(a.host, a.parent));
  }
  return [...new Set(ids)].map((id) => {
    const a = index.get(id),
      reasons = ["サーバでの個別安全確認が必要"];
    if (!visible.has(id)) reasons.push("表示外");
    if (!a || duplicates.has(id) || (a.warning && a.warning !== "親不明"))
      reasons.push("対象不明・競合");
    if (parents.has(id)) reasons.push("子あり");
    if (a?.parent) reasons.push("親の利用状況未確認");
    if (a?.protected !== false || protectedKeys.has(id))
      reasons.push("保護中または保護未確認");
    if (a?.archived !== true || a.state !== "ARCHIVED")
      reasons.push("保管未確認");
    if (
      a?.fresh !== true ||
      a.runtime !== "closed" ||
      a.background !== false ||
      a.open !== false
    )
      reasons.push("停止・鮮度・タブ未確認");
    return { id, allowed: false as const, reasons };
  });
}
