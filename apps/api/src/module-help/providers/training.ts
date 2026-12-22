import { eq } from "drizzle-orm";
import {
  trainingAssignmentTable,
  trainingCourseTable,
} from "../../database/schema";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";

// Training: first steps only. A course counts once it exists (a draft
// too), an assignment once someone was given a course.

registerModuleHelp({
  appKey: "training",
  steps: [
    {
      key: "firstCourse",
      done: (workspaceId) =>
        exists(
          trainingCourseTable,
          eq(trainingCourseTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "firstAssignment",
      done: (workspaceId) =>
        exists(
          trainingAssignmentTable,
          eq(trainingAssignmentTable.workspaceId, workspaceId),
        ),
    },
  ],
});
