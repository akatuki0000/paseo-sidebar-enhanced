// Heights of the activity panel's two sections while both are open.
export const DIVIDER = 9;
// Room each section keeps: its header and about two rows.
const LEAST = 88;
const clamp = (height: number, area: number) => {
  const most = area - DIVIDER - LEAST;
  // Too small for both: split evenly.
  if (most < LEAST) return Math.max(0, (area - DIVIDER) / 2);
  return Math.min(most, Math.max(LEAST, height));
};
export function sectionHeights({
  area,
  header,
  rows,
  share,
}: {
  area: number;
  header: number;
  rows: number;
  share: number | null;
}) {
  // Not resized by the user yet: as tall as the rows, up to 40% of the panel.
  const wanted =
    share === null ? Math.min(header + rows, area * 0.4) : share * area;
  return { tasks: clamp(wanted, area) };
}
export const tasksShare = (height: number, area: number) =>
  area > 0 ? clamp(height, area) / area : 0;
