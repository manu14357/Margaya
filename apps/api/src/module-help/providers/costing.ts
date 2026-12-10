import { and, eq, isNotNull } from "drizzle-orm";
import db from "../../database";
import {
  costingSettingsTable,
  costRateTable,
  projectBudgetTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { exists } from "../exists";
import { registerModuleHelp } from "../registry";
import {
  createSampleProject,
  sampleText,
  trashSampleProject,
} from "../sample-helpers";

// Costing: first steps and sample data. The sample is one project (from
// the budget planning template) with a total budget, planned hours and a
// labour budget, so the Projects tab has a budget to read against. It adds
// no rates on purpose: a rate prices everyone's real time entries.
// Removing it trashes the project.

const SAMPLE_TOTAL_MINOR = 2_500_000;
const SAMPLE_LABOUR_MINOR = 1_600_000;
const SAMPLE_MINUTES = 240 * 60;

registerModuleHelp({
  appKey: "costing",
  steps: [
    {
      key: "rate",
      done: (workspaceId) =>
        exists(costRateTable, eq(costRateTable.workspaceId, workspaceId)),
    },
    {
      key: "budget",
      done: (workspaceId) =>
        exists(
          projectBudgetTable,
          eq(projectBudgetTable.workspaceId, workspaceId),
        ),
    },
    {
      key: "lockDate",
      done: (workspaceId) =>
        exists(
          costingSettingsTable,
          and(
            eq(costingSettingsTable.workspaceId, workspaceId),
            isNotNull(costingSettingsTable.lockDate),
          ),
        ),
    },
  ],
  sample: {
    // Budgets: set through the app with cost:read and project:update.
    loadPermissions: { cost: ["read"], project: ["update"] },
    load: async ({ workspaceId, userId, locale, track }) => {
      const project = await createSampleProject({
        workspaceId,
        userId,
        locale,
        templateId: "budget-planning",
        name: sampleText(locale, "costing.projectName"),
        slugBase: "SCST",
      });
      await track("project", project.id);
      await db.insert(projectBudgetTable).values([
        {
          projectId: project.id,
          workspaceId,
          kind: "total",
          amountMinor: SAMPLE_TOTAL_MINOR,
          minutes: SAMPLE_MINUTES,
          updatedBy: userId,
        },
        {
          projectId: project.id,
          workspaceId,
          kind: "labour",
          amountMinor: SAMPLE_LABOUR_MINOR,
          minutes: null,
          updatedBy: userId,
        },
      ]);
      // Ids only, like every costing event: amounts stay off the bus.
      await publishEvent("costing.budget_updated", {
        workspaceId,
        projectId: project.id,
        userId,
      });
    },
    remove: async ({ recordType, recordId }, { workspaceId, userId }) =>
      recordType === "project"
        ? trashSampleProject(recordId, workspaceId, userId)
        : "removed",
  },
});
