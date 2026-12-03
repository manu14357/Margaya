// Records the current tool list in tool-list.snapshot.json. The test does
// the work (and refuses when the version was not bumped); this only runs it
// in update mode, the same way on every platform.
import { spawnSync } from "node:child_process";

const result = spawnSync(
  "pnpm",
  [
    "exec",
    "vitest",
    "run",
    "--config",
    "vitest.config.ts",
    "src/tools/tool-list.test.ts",
  ],
  {
    stdio: "inherit",
    shell: true,
    env: { ...process.env, UPDATE_TOOL_SNAPSHOT: "1" },
  },
);
process.exit(result.status ?? 1);
