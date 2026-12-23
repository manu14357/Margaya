import { z } from "../openapi";
import { isValidDateString } from "../utils/calendar-date";
import { MANUAL_STEP_KEYS } from "./steps";

// Request schemas of the implementation hub routes (index.ts).

export const hubWorkspaceParam = z.object({ workspaceId: z.string().min(1) });

export const hubStepParam = z.object({
  workspaceId: z.string().min(1),
  stepKey: z.enum(MANUAL_STEP_KEYS).openapi({
    description: "A step that is ticked by hand.",
  }),
});

export const checkStepBody = z
  .strictObject({
    done: z.boolean().openapi({ description: "Tick (true) or untick." }),
  })
  .openapi("CheckImplementationStepInput");

export const planStepBody = z
  .strictObject({
    sectionKey: z.string().min(1).max(80).openapi({
      description:
        "The step's section, as the hub names it (golive, app:quality).",
    }),
    stepKey: z.string().min(1).max(80),
    ownerId: z.string().min(1).max(64).nullable().openapi({
      description:
        "A member (not a guest) who looks after it; null for nobody.",
    }),
    dueOn: z
      .string()
      .refine(isValidDateString, {
        message: "Not a calendar date (YYYY-MM-DD)",
      })
      .nullable()
      .openapi({ description: "Done by this day, YYYY-MM-DD; null for none." }),
  })
  .openapi("PlanImplementationStepInput");
