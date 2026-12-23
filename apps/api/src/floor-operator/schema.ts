import { z } from "../openapi";
import { BADGE_CODE_MAX_LENGTH } from "../shared-device/tokens";

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const operatorParam = z.object({
  workspaceId: z.string(),
  userId: z.string(),
});

const operatorName = z.string().trim().min(1).max(80).openapi({
  description:
    "How the operator appears on lock screens, tasks and history; unique among the workspace's members (ignoring case)",
});
const operatorRole = z.string().trim().min(1).max(64).openapi({
  description:
    "One workspace role, never owner or admin, and within your own role. A shared device caps it further. Default member.",
});
const badgeCode = z.string().trim().min(1).max(BADGE_CODE_MAX_LENGTH).openapi({
  description:
    "What the operator's badge barcode or QR code contains (stored as a keyed hash). It only picks the operator on a lock screen; the PIN is still needed.",
});

export const createOperatorBody = z.object({
  name: operatorName,
  role: operatorRole.optional(),
  badgeCode: badgeCode.nullable().optional(),
});

export const updateOperatorBody = z
  .object({
    name: operatorName.optional(),
    role: operatorRole.optional(),
    badgeCode: badgeCode.nullable().optional().openapi({
      description: "A new badge code, or null to forget the badge",
    }),
  })
  .refine((body) => Object.keys(body).length > 0, "Nothing to change");
