// Heights of the activity panel's open sections. Closed ones are only their header.
export const DIVIDER = 9;
// Room an open section keeps: its header and about two rows.
const LEAST = 88;
export type OpenSection = {
  id: string;
  // Header and rows, in full.
  natural: number;
  // Share of the panel set by the user, if any.
  share?: number;
};
// `area` is what the open sections have together. `filler` takes the room the others leave.
export function sectionHeights(
  sections: readonly OpenSection[],
  area: number,
  filler: string,
): Record<string, number> {
  const last = sections.some((s) => s.id === filler)
    ? filler
    : sections[sections.length - 1]?.id;
  const out: Record<string, number> = {};
  if (!sections.length) return out;
  // Too small for all: split evenly.
  if (area <= LEAST * sections.length) {
    for (const s of sections) out[s.id] = Math.max(0, area / sections.length);
    return out;
  }
  const others = sections.filter((s) => s.id !== last);
  // Not resized by the user yet: as tall as the rows, up to 40% of the room.
  const over = others.map(
    (s) =>
      Math.max(
        LEAST,
        s.share === undefined ? Math.min(s.natural, area * 0.4) : s.share * area,
      ) - LEAST,
  );
  const room = area - LEAST * sections.length;
  const sum = over.reduce((a, b) => a + b, 0);
  const scale = sum > room ? room / sum : 1;
  let left = area;
  others.forEach((s, i) => {
    out[s.id] = LEAST + over[i] * scale;
    left -= out[s.id];
  });
  out[last] = left;
  return out;
}
// New shares after the divider between `above` and `below` moved by `dy`. Only those two change.
export function resize(
  heights: Record<string, number>,
  area: number,
  above: string,
  below: string,
  dy: number,
): Record<string, number> {
  if (area <= 0) return {};
  const pair = heights[above] + heights[below];
  const first =
    pair < LEAST * 2
      ? heights[above]
      : Math.min(pair - LEAST, Math.max(LEAST, heights[above] + dy));
  return Object.fromEntries(
    Object.entries({ ...heights, [above]: first, [below]: pair - first }).map(
      ([id, h]) => [id, Math.min(1, h / area)],
    ),
  );
}
