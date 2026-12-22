import { isGuestRole } from "@margaya/permissions";
import { and, eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  implementationStepPlanTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import { publishEvent } from "../events";

// Who looks after a hub step and by when. Any step may have an owner and a
// due date, module steps included; clearing both removes the row. The owner
// must be a member of the workspace, not a guest: guests don't see the hub's
// plant sections. Who and when are planning only: they never tick a step.

export type StepPlan = {
  owner: { id: string; name: string; image: string | null } | null;
  dueOn: string | null;
};

const planKey = (sectionKey: string, stepKey: string) =>
  `${sectionKey}\u0000${stepKey}`;

/** The plans of a workspace's steps, by section and step key. */
export async function stepPlans(
  workspaceId: string,
): Promise<(sectionKey: string, stepKey: string) => StepPlan> {
  const rows = await db
    .select({
      sectionKey: implementationStepPlanTable.sectionKey,
      stepKey: implementationStepPlanTable.stepKey,
      dueOn: implementationStepPlanTable.dueOn,
      ownerId: implementationStepPlanTable.ownerId,
      ownerName: userTable.name,
      ownerImage: userTable.image,
      // An owner who left the workspace is no owner any more.
      memberRole: workspaceUserTable.role,
    })
    .from(implementationStepPlanTable)
    .leftJoin(userTable, eq(userTable.id, implementationStepPlanTable.ownerId))
    .leftJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, implementationStepPlanTable.ownerId),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .where(eq(implementationStepPlanTable.workspaceId, workspaceId));
  const plans = new Map<string, StepPlan>(
    rows.map((row) => [
      planKey(row.sectionKey, row.stepKey),
      {
        owner:
          row.ownerId && row.memberRole && row.ownerName !== null
            ? { id: row.ownerId, name: row.ownerName, image: row.ownerImage }
            : null,
        dueOn: row.dueOn,
      },
    ]),
  );
  return (sectionKey, stepKey) =>
    plans.get(planKey(sectionKey, stepKey)) ?? { owner: null, dueOn: null };
}

export const NOT_A_STEP = "Not a step of this workspace's hub";
export const OWNER_NOT_MEMBER = "The owner must be a member of the workspace";

/** Sets or clears who looks after a step and by when. */
export async function planStep(input: {
  workspaceId: string;
  userId: string;
  sectionKey: string;
  stepKey: string;
  ownerId: string | null;
  dueOn: string | null;
  /** Whether the step is on the workspace's hub (all sections). */
  isStep: boolean;
}) {
  const { workspaceId, sectionKey, stepKey, ownerId, dueOn } = input;
  if (!input.isStep) throw new HTTPException(400, { message: NOT_A_STEP });
  if (ownerId) {
    const [member] = await db
      .select({ role: workspaceUserTable.role })
      .from(workspaceUserTable)
      .where(
        and(
          eq(workspaceUserTable.workspaceId, workspaceId),
          eq(workspaceUserTable.userId, ownerId),
        ),
      )
      .limit(1);
    if (!member || isGuestRole(member.role)) {
      throw new HTTPException(400, { message: OWNER_NOT_MEMBER });
    }
  }
  if (!ownerId && !dueOn) {
    await db
      .delete(implementationStepPlanTable)
      .where(
        and(
          eq(implementationStepPlanTable.workspaceId, workspaceId),
          eq(implementationStepPlanTable.sectionKey, sectionKey),
          eq(implementationStepPlanTable.stepKey, stepKey),
        ),
      );
  } else {
    await db
      .insert(implementationStepPlanTable)
      .values({
        workspaceId,
        sectionKey,
        stepKey,
        ownerId,
        dueOn,
        updatedBy: input.userId,
      })
      .onConflictDoUpdate({
        target: [
          implementationStepPlanTable.workspaceId,
          implementationStepPlanTable.sectionKey,
          implementationStepPlanTable.stepKey,
        ],
        set: { ownerId, dueOn, updatedBy: input.userId },
      });
  }
  // Ids only: open hubs refetch (subscribers.ts).
  await publishEvent("implementation.step_planned", {
    workspaceId,
    sectionKey,
    stepKey,
    userId: input.userId,
  });
}
