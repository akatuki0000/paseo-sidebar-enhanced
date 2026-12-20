export type Item = {
  host: string;
  id: string;
  project: string | null;
  workspace: string;
  parent: string | null;
  title: string;
  state: string;
  archived?: boolean;
  warning?: string;
  info?: string;
  projectName?: string;
  branch?: string;
  helper?: boolean;
  hidden?: boolean;
  provider?: string;
  model?: string;
  thinking?: string;
  lastActivityAt?: string;
  cwd?: string;
};
export const key = (...parts: unknown[]) => JSON.stringify(parts);
export type Row = {
  key: string;
  name: string;
  item?: Item;
  parent?: Row;
  children: Row[];
  links: Row[];
  counts: Record<string, number>;
  // Only real Paseo sub-agents (parent reported by Paseo), not Devin child sessions.
  subCounts: Record<string, number>;
  warning?: string;
  depth: number;
  match: boolean;
  visible: boolean;
};
export function tree(
  items: Item[],
  pins: string[] = [],
  workspace = false,
  search = "",
  filter = "",
  aliases: Record<string, string> = {},
  groups: Record<string, string> = {},
  rank: string[] = [],
  // Plugin-local classification: session key → folder name, session key → parent session key.
  folders: Record<string, string> = {},
  parents: Record<string, string> = {},
  // Sessions of the same level: newest activity first (instead of the saved order).
  byActivity = true,
) {
  const rows = new Map<string, Row>(),
    roots: Row[] = [],
    fixed = new Set(pins);
  function add(id: string, name: string, item?: Item): Row {
    const r: Row = {
      key: id,
      name,
      item,
      children: [],
      links: [],
      counts: {},
      subCounts: {},
      depth: 0,
      match: false,
      visible: false,
      warning: item?.warning,
    };
    rows.set(id, r);
    return r;
  }
  function group(id: string, name: string, parent?: Row) {
    const existing = rows.get(id);
    if (existing) return existing;
    const r = add(id, aliases[id] || name);
    r.parent = parent;
    (parent?.children ?? roots).push(r);
    return r;
  }
  const nodes: Row[] = [];
  for (const a of items) {
    const id = key(a.host, a.id),
      old = rows.get(id);
    if (old) {
      old.warning = "重複・競合";
      if (JSON.stringify(old.item) !== JSON.stringify(a))
        old.item = { ...old.item!, state: "UNKNOWN" };
      continue;
    }
    nodes.push(add(id, aliases[id] || a.title || a.id, a));
  }
  const containers = new Map<Row, Row>();
  for (const n of nodes) {
    const a = n.item!,
      arch = !!a.archived;
    const h = group(
      key("host", a.host, arch),
      (arch ? "保管 · " : "") + a.host,
    );
    const projectKey = key("project", a.host, arch, a.project);
    const groupName = groups[projectKey];
    const container = groupName
      ? group(key("custom", h.key, groupName), groupName, h)
      : h;
    const p = group(
      projectKey,
      a.projectName || a.project || "その他",
      container,
    );
    containers.set(
      n,
      workspace
        ? group(key("ws", p.key, a.workspace), a.branch || a.workspace, p)
        : p,
    );
    // A parent chosen in the sidebar (a full row key) wins over the one Paseo reports.
    const chosen = parents[n.key];
    const up = chosen
      ? rows.get(chosen)
      : a.parent
        ? rows.get(key(a.host, a.parent))
        : undefined;
    if (chosen || a.parent) {
      if (
        !up ||
        up === n ||
        up.item?.host !== a.host ||
        !!up.item?.archived !== arch
      ) {
        // A parent in the other (live / archived) list is a normal state, not a warning.
        const elsewhere = !!up && up !== n && up.item?.host === a.host;
        if (!chosen && !elsewhere) n.warning ??= "親不明";
      } else n.parent = up;
    }
  }
  for (const host of roots) {
    const names = new Set<string>(),
      ambiguous = new Set<string>();
    for (const p of host.children) {
      if (names.has(p.name)) ambiguous.add(p.name);
      names.add(p.name);
    }
    for (const p of host.children)
      if (ambiguous.has(p.name))
        p.name += " · " + (JSON.parse(p.key)[3] ?? "未所属");
  }
  // Resolve each chain once. Break every edge in a cycle before attaching children.
  const done = new Set<Row>();
  for (const n of nodes) {
    const path = new Set<Row>();
    let r: Row | undefined = n;
    while (r && !done.has(r) && !path.has(r)) {
      path.add(r);
      r = r.parent;
    }
    if (r && path.has(r)) {
      let cycle = false;
      for (const v of path) {
        if (v === r) cycle = true;
        if (cycle) {
          v.warning = "循環";
          v.parent = undefined;
        }
      }
    }
    for (const v of path) done.add(v);
  }
  // Folders: a session goes to its own folder, else to its nearest ancestor's folder.
  const folderOf = (n: Row) => {
    const seen = new Set<Row>();
    for (let r: Row | undefined = n; r?.item && !seen.has(r); r = r.parent) {
      seen.add(r);
      if (folders[r.key]) return folders[r.key];
    }
    return "";
  };
  for (const n of nodes) {
    const name = folderOf(n);
    if (!name) continue;
    const a = n.item!,
      host = rows.get(key("host", a.host, !!a.archived));
    if (host)
      containers.set(n, group(key("folder", host.key, name), name, host));
  }
  for (const n of nodes) {
    const box = containers.get(n)!;
    if (n.parent && containers.get(n.parent) !== box) {
      n.parent.links.push(n);
      n.links.push(n.parent);
      n.parent = undefined;
    }
    n.parent ??= box;
    n.parent.children.push(n);
  }
  const positions = new Map(rank.map((id, i) => [id, i]));
  const activity = (r: Row) => Date.parse(r.item?.lastActivityAt ?? "") || 0;
  const compare = (a: Row, b: Row) =>
    Number(fixed.has(b.key)) - Number(fixed.has(a.key)) ||
    (positions.get(a.key) ?? Number.MAX_SAFE_INTEGER) -
      (positions.get(b.key) ?? Number.MAX_SAFE_INTEGER) ||
    (byActivity && a.item && b.item ? activity(b) - activity(a) : 0) ||
    a.name.localeCompare(b.name) ||
    a.key.localeCompare(b.key);
  const order = roots.sort(compare).slice(),
    q = search.trim().toLowerCase();
  for (const n of order) {
    n.depth = n.parent ? n.parent.depth + 1 : 0;
    for (const c of n.children.sort(compare)) order.push(c);
  }
  for (const n of order.reverse()) {
    const a = n.item;
    if (a) {
      n.match =
        (!filter ||
          (filter === "MARK" ? a.hidden === true : a.state === filter)) &&
        [n.name, a.id, a.project, a.projectName, a.workspace, a.host, a.branch]
          .join(" ")
          .toLowerCase()
          .includes(q);
      n.visible ||= n.match;
    }
    if (n.parent) {
      const p = n.parent;
      p.visible ||= n.visible;
      const inc = (s: string, count: number) =>
        (p.counts[s] = (p.counts[s] ?? 0) + count);
      if (a) inc(a.state, 1);
      for (const [s, count] of Object.entries(n.counts)) inc(s, count);
      // A sub-agent counts for its Paseo parent only; a Devin child session does not.
      if (
        a?.parent &&
        !parents[n.key] &&
        p.item &&
        p.key === key(a.host, a.parent)
      ) {
        const sub = (s: string, count: number) =>
          (p.subCounts[s] = (p.subCounts[s] ?? 0) + count);
        sub(a.state, 1);
        for (const [s, count] of Object.entries(n.subCounts)) sub(s, count);
      }
    }
  }
  return { roots, rows, nodes };
}
export function flatten(roots: Row[], closed: Set<string>) {
  const result: Row[] = [],
    stack = roots.slice().reverse();
  while (stack.length) {
    const n = stack.pop()!;
    if (!n.visible) continue;
    result.push(n);
    if (!closed.has(n.key))
      for (let i = n.children.length - 1; i >= 0; i--)
        stack.push(n.children[i]);
  }
  return result;
}
