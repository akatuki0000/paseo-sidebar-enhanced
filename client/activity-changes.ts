// Files a session wrote or edited, with line counts, from the calls in its history.
export type FileCall = {
  seq: number;
  path: string;
  // The whole file was written (a new file, or a rewrite).
  whole: boolean;
  // Null: the history does not hold enough to count.
  lines: { added: number; removed: number } | null;
};
export type FileChange = {
  path: string;
  created: boolean;
  added: number;
  removed: number;
  // Some of its calls could not be counted.
  partial: boolean;
  seq: number;
};
const split = (text: string) => {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
};
export const lineCount = (text: string) => split(text).length;
export function countDiff(before: string, after: string) {
  let a = split(before),
    b = split(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (
    end < a.length - start &&
    end < b.length - start &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  a = a.slice(start, a.length - end);
  b = b.slice(start, b.length - end);
  let same = 0;
  // Longest common subsequence; a very large edit counts as fully replaced.
  if (a.length * b.length <= 1_000_000) {
    let row = new Array<number>(b.length + 1).fill(0);
    for (const x of a) {
      const next = [0];
      for (let j = 0; j < b.length; j++)
        next.push(x === b[j] ? row[j] + 1 : Math.max(row[j + 1], next[j]));
      row = next;
    }
    same = row[b.length];
  }
  return { added: b.length - same, removed: a.length - same };
}
export function countUnified(diff: string) {
  let added = 0,
    removed = 0,
    body = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("@@")) body = true;
    else if (line.startsWith("diff --git")) body = false;
    else if (!body && /^(\+\+\+|---) /.test(line)) continue;
    else if (line[0] === "+") added++;
    else if (line[0] === "-") removed++;
  }
  return { added, removed };
}
// One row per file, newest first. For a file the session created the counts are what is there now;
// for others they add up over the edits.
export function fileChanges(
  calls: readonly FileCall[],
  identity: (path: string) => string,
): FileChange[] {
  const files = new Map<string, FileChange>();
  for (const call of [...calls].sort((a, b) => a.seq - b.seq)) {
    const id = identity(call.path);
    let file = files.get(id);
    if (!file) {
      file = {
        path: call.path,
        created: call.whole,
        added: 0,
        removed: 0,
        partial: false,
        seq: 0,
      };
      files.set(id, file);
    }
    file.seq = call.seq;
    const n = call.lines;
    if (!n || (call.whole && !file.created)) file.partial = true;
    else if (call.whole) {
      file.added = n.added;
      file.removed = 0;
      file.partial = false;
    } else if (file.created) file.added = Math.max(0, file.added + n.added - n.removed);
    else {
      file.added += n.added;
      file.removed += n.removed;
    }
  }
  return [...files.values()].sort((a, b) => b.seq - a.seq);
}
