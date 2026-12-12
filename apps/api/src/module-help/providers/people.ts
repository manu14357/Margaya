import { eq } from "drizzle-orm";
import {
  memberProfileTable,
  shiftTable,
  skillTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// People: first steps only.

registerModuleHelp({
  appKey: "people",
  steps: [
    {
      key: "firstProfile",
      done: (workspaceId) =>
        exists(
          memberProfileTable,
          eq(memberProfileTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstSkill",
      done: (workspaceId) =>
        exists(skillTable, eq(skillTable.workspaceId, workspaceId)),
    },
    {
      key: "firstShift",
      done: (workspaceId) =>
        exists(shiftTable, eq(shiftTable.workspaceId, workspaceId)),
    },
  ],
});
