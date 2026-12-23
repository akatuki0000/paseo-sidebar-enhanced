import { flatten, type Row } from "./tree.ts";

// Checked rows, and the parents whose last click left only themselves checked.
export type Selection = { selected: string[]; alone: string[] };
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
export function toggleOne(row: Row, { selected, alone }: Selection): Selection {
  const touched = new Set([row.key, ...ancestors(row)]);
  return {
    selected: selected.includes(row.key)
      ? selected.filter((k) => k !== row.key)
      : [...selected, row.key],
    alone: alone.filter((k) => !touched.has(k)),
  };
}
// A click on the checkbox. With sessions under the row it goes: all of them, the row only, none.
// After any other change below the row it starts again at "all".
export function cycle(row: Row, now: Selection): Selection {
  const keys = family(row);
  if (keys.length < 2) return toggleOne(row, now);
  const mine = new Set(keys),
    checked = now.selected.filter((k) => mine.has(k)),
    rest = now.selected.filter((k) => !mine.has(k)),
    touched = new Set([...keys, ...ancestors(row)]),
    alone = now.alone.filter((k) => !touched.has(k));
  if (checked.length === keys.length)
    return { selected: [...rest, row.key], alone: [...alone, row.key] };
  if (
    checked.length === 1 &&
    checked[0] === row.key &&
    now.alone.includes(row.key)
  )
    return { selected: rest, alone };
  return { selected: [...rest, ...keys], alone };
}
