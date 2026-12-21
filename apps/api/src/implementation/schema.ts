import { z } from "../openapi";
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
