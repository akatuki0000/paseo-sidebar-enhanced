import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";
export const FILE_CHECK_LIMIT = 200;
// Which of these files are gone from the host. A file that could not be checked is not named.
export const missingFiles = defineRpc({
  name: "files.missing",
  input: z.object({ paths: z.array(z.string().max(4096)).max(FILE_CHECK_LIMIT) }),
  output: z.object({ missing: z.array(z.string()) }),
});
