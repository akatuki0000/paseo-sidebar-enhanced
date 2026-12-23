import { flatten, type Row } from "./tree.ts";

// Checked rows, and the parents whose last click left a part of their family checked.
export type Selection = { selected: string[]; stepped: string[] };
// The row and every session under it that the list can show. Rows left out by the search or the
// state filter are not touched, so nothing out of sight gets checked.
export const family = (row: Row) =>
  flatten([row], new Set())
    .filter((r) => r.item)
    .map((r) => r.key);
const ancestors = (row: Row) => {
  const keys: string[] = [];
  for (let p = row.parent; p; p = p.parent) keys.push(p.key);
  return keys;
};
// One row, checked or unchecked by itself.
export function toggleOne(row: Row, { selected, stepped }: Selection): Selection {
  const touched = new Set([row.key, ...ancestors(row)]);
  return {
    selected: selected.includes(row.key)
      ? selected.filter((k) => k !== row.key)
      : [...selected, row.key],
    stepped: stepped.filter((k) => !touched.has(k)),
  };
}
// A click on the checkbox. With sessions under the row it goes: all of them, the row only,
// those under it only, none.
// After any other change below the row it starts again at "all".
export function cycle(row: Row, now: Selection): Selection {
  const keys = family(row);
  if (keys.length < 2) return toggleOne(row, now);
  const mine = new Set(keys),
    checked = now.selected.filter((k) => mine.has(k)),
    rest = now.selected.filter((k) => !mine.has(k)),
    touched = new Set([...keys, ...ancestors(row)]),
    stepped = now.stepped.filter((k) => !touched.has(k));
  if (checked.length === keys.length)
    return { selected: [...rest, row.key], stepped: [...stepped, row.key] };
  // The same rows checked one by one are not a step of this.
  if (now.stepped.includes(row.key)) {
    const self = checked.includes(row.key);
    if (self && checked.length === 1)
      return {
        selected: [...rest, ...keys.filter((k) => k !== row.key)],
        stepped: [...stepped, row.key],
      };
    if (!self && checked.length === keys.length - 1)
      return { selected: rest, stepped };
  }
  return { selected: [...rest, ...keys], stepped };
}
