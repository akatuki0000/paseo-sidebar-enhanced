import { stat } from "node:fs/promises";
import { isAbsolute } from "node:path";

const TIMEOUT = 3000;
type Stat = (path: string) => Promise<unknown>;
/**
 * The files that certainly do not exist. Anything else (no permission, a drive that does not
 * answer) counts as unknown and is not returned. Network paths are not touched: they come from the
 * text of answers, and looking at one would log in to the server it names.
 */
export async function findMissing(
  paths: string[],
  check: Stat = stat,
  timeout = TIMEOUT,
) {
  const gone = await Promise.all(
    paths.map(async (path) => {
      if (/^[\\/]{2}/.test(path) || !isAbsolute(path)) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          check(path),
          new Promise((resolve) => {
            timer = setTimeout(resolve, timeout);
          }),
        ]);
        return false;
      } catch (e) {
        const code = (e as { code?: unknown } | null)?.code;
        return code === "ENOENT" || code === "ENOTDIR";
      } finally {
        clearTimeout(timer);
      }
    }),
  );
  return paths.filter((_, i) => gone[i]);
}
