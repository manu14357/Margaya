import { z } from "../openapi";

/** On records the caller entered: whether they may still approve them. */
export const selfApprovalSchema = z
  .enum(["only_you", "someone_else", "signature"])
  .nullable()
  .openapi({
    description:
      "For what the caller entered or changed themself, null otherwise. only_you: nobody else in the workspace may approve it, so the caller may, and the history says so. someone_else: another person has to. signature: nobody else may, but the workspace asks for a signature here, so a second person is needed.",
  });
