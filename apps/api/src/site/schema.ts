import { z } from "../openapi";

export const SITE_CODE_MAX = 20;
export const SITE_NAME_MAX = 120;
// Letters, digits, dots, dashes and underscores: safe in numbers ({site}).
export const SITE_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const workspaceIdParam = z.object({ workspaceId: z.string() });
export const siteIdParam = z.object({ siteId: z.string() });

export const listSitesQuery = z.object({
  includeArchived: z
    .enum(["true", "false"])
    .optional()
    .openapi({ description: "Also list archived sites (default false)." }),
});

const code = z
  .string()
  .trim()
  .min(1)
  .max(SITE_CODE_MAX)
  .regex(SITE_CODE_PATTERN, "Use letters, digits, dots, dashes or underscores")
  .openapi({
    description:
      "Unique in the workspace, ignoring case. Letters, digits, dots, dashes and underscores; used in record numbers.",
  });

const name = z.string().trim().min(1).max(SITE_NAME_MAX);

const timezone = z.string().max(64).nullable().openapi({
  description:
    "IANA time zone of the site, such as Europe/Berlin; null uses the workspace time zone.",
});

const registerItemId = z.string().max(64).nullable().openapi({
  description:
    "A top-level location of the asset and location register this site stands for, so its labels and QR codes work; null for none.",
});

export const createSiteBody = z.object({
  code,
  name,
  timezone: timezone.optional(),
  registerItemId: registerItemId.optional(),
});

export const updateSiteBody = z.object({
  code: code.optional(),
  name: name.optional(),
  timezone: timezone.optional(),
  registerItemId: registerItemId.optional(),
  archived: z.boolean().optional().openapi({
    description:
      "true archives the site (it disappears from pickers, its records keep it); false restores it.",
  }),
});
