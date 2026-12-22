import { writeFileSync } from "node:fs";
import { readDocumentJob } from "./document-engine";
import type { DocumentAnswer, DocumentJob } from "./document-types";

// The document reader's own process (see document-text.ts): one job in, one
// answer out, then it ends.

// Linux: if memory runs out, this process goes first, not the API.
try {
  writeFileSync("/proc/self/oom_score_adj", "1000");
} catch {
  // Not Linux.
}

process.once("message", (job: DocumentJob) => {
  void readDocumentJob(job)
    .catch((): DocumentAnswer => ({ ok: false, reason: "unreadable" }))
    .then((answer) => {
      process.send?.(answer, undefined, undefined, () => process.exit(0));
    });
});
// Nobody left to answer: the API stopped.
process.once("disconnect", () => process.exit(1));
