import { subscribeToEvent } from "../events";
import { broadcastToProject } from "../ws";
import { broadcastToWorkspace } from "../ws/workspace-hints";

// Realtime hints for the Costing app and project hold. Like every hint they
// carry a type and ids only, never amounts, rates or hours (D4): a client
// refetches through the cost routes, which check cost:read. Both fan out
// through the Redis adapter when one is configured.

type CostEvent = {
  workspaceId?: string;
  projectId?: string;
  initiatorId?: string;
};

// The project's costs changed (ledger rows, budgets, expense claims).
export const PROJECT_COST_EVENTS = [
  "costing.cost_entry_created",
  "costing.cost_entry_reversed",
  "costing.budget_updated",
  "costing.expense_submitted",
  "costing.expense_withdrawn",
  "costing.expense_approved",
  "costing.expense_rejected",
  "costing.expense_voided",
] as const;

for (const eventName of PROJECT_COST_EVENTS) {
  subscribeToEvent<CostEvent>(eventName, async ({ projectId, initiatorId }) => {
    if (!projectId) return;
    broadcastToProject(
      projectId,
      { type: "COSTS_CHANGED", projectId },
      initiatorId,
    );
  });
}

// Workspace-level costing screens: rates, settings and the lock date,
// exports, and the expense lists.
export const WORKSPACE_COST_EVENTS = [
  ...PROJECT_COST_EVENTS,
  "costing.rate_changed",
  "costing.settings_updated",
  "costing.exported",
] as const;

for (const eventName of WORKSPACE_COST_EVENTS) {
  subscribeToEvent<CostEvent>(eventName, async ({ workspaceId }) => {
    if (!workspaceId) return;
    await broadcastToWorkspace(workspaceId, {
      type: "COSTING_UPDATED",
      workspaceId,
    });
  });
}

// Project on hold: the open board shows or drops its banner, and project
// lists refresh their badge.
for (const eventName of ["project.held", "project.resumed"]) {
  subscribeToEvent<CostEvent>(
    eventName,
    async ({ projectId, workspaceId, initiatorId }) => {
      if (projectId) {
        broadcastToProject(
          projectId,
          { type: "PROJECT_UPDATED", projectId },
          initiatorId,
        );
      }
      if (workspaceId) {
        await broadcastToWorkspace(workspaceId, {
          type: "PROJECTS_UPDATED",
          workspaceId,
        });
      }
    },
  );
}
