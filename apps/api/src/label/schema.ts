import { z } from "../openapi";

export const labelParam = z.object({ id: z.string() });

export const taskIdParam = z.object({ taskId: z.string() });

export const workspaceIdParam = z.object({ workspaceId: z.string() });

const labelName = z.string().trim().min(1).max(255);

// A named label color ("red") or a CSS one, as synced repositories send them.
const labelColor = z
  .string()
  .trim()
  .max(50)
  .regex(/^[#\w\s(),.%/-]*$/, "use a color name or a code such as #1e90ff");

export const createLabelBody = z.object({
  name: labelName,
  color: labelColor,
  workspaceId: z.string(),
  taskId: z.string().optional(),
});

export const updateLabelBody = z.object({
  name: labelName,
  color: labelColor,
});

export const attachLabelBody = z.object({ taskId: z.string() });
