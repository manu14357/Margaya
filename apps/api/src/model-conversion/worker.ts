import { writeFileSync } from "node:fs";
import { convertModel } from "./convert";
import type { ConvertJob } from "./types";

// The converter's own process (see runner.ts): one job in, one answer out,
// then it ends. A kernel that aborts or runs out of memory takes only this
// process with it.

// Linux: if memory runs out, this process goes first, not the API.
try {
  writeFileSync("/proc/self/oom_score_adj", "1000");
} catch {
  // Not Linux.
}

process.once("message", (job: ConvertJob) => {
  void convertModel(job).then((answer) => {
    process.send?.(answer, undefined, undefined, () => {
      process.exit(0);
    });
  });
});
// Nobody left to answer: the API stopped.
process.once("disconnect", () => process.exit(1));
