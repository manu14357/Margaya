import { z } from "../openapi";
import { MAX_WORKSPACE_HOLIDAYS } from "../task-recurrence/rule";
import { isValidDateString } from "../utils/calendar-date";
import { MAX_MEMBERS_PAGE } from "./controllers/get-workspace-members";
import { MEMBER_EMAIL_VISIBILITIES } from "./member-emails";

export const workspaceIdParam = z.object({ workspaceId: z.string() });

export const workspaceMembersQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(MAX_MEMBERS_PAGE)
    .optional()
    .openapi({
      description: `Page size, 1 to ${MAX_MEMBERS_PAGE}. Without limit and cursor every member is returned.`,
      example: 100,
    }),
  cursor: z.string().min(1).max(64).optional().openapi({
    description:
      "The id of the last member of the previous page. With a cursor alone the page holds 100 members.",
  }),
});

export const workspaceMemberParam = z.object({
  workspaceId: z.string(),
  userId: z.string(),
});

export const updateWorkspaceSettingsBody = z
  .object({
    timezone: z.string().min(1).max(64).optional().openapi({
      description:
        'IANA time zone name such as "Europe/Berlin" or "UTC". It defines "today" and day boundaries for server-side date logic: cycle status, automations and analytics defaults. Raw offsets are rejected.',
      example: "Europe/Berlin",
    }),
    allowPublicPages: z.boolean().optional().openapi({
      description:
        "Allow pages to be published to a read-only public link. Turning it off revokes every published page link of the workspace.",
    }),
    allowA2a: z.boolean().optional().openapi({
      description:
        "Let external agents hand work to the workspace over the A2A protocol, with a member's API key or OAuth token and that member's permissions. Off by default.",
    }),
    workingDays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .optional()
      .openapi({
        description:
          "The working days of the week, 0 Sunday to 6 Saturday; at least one. Repeating tasks that skip non-working days move past every other day. Monday to Friday by default.",
        example: [1, 2, 3, 4, 5],
      }),
    memberEmailVisibility: z
      .enum(MEMBER_EMAIL_VISIBILITIES)
      .optional()
      .openapi({
        description:
          "Who sees other members' email addresses: everyone in the workspace (the default), or admins only, meaning those whose role grants member:update. Everyone always sees their own.",
      }),
    holidays: z
      .array(
        z.string().refine(isValidDateString, {
          message: "Use real calendar dates in YYYY-MM-DD form",
        }),
      )
      .max(MAX_WORKSPACE_HOLIDAYS)
      .optional()
      .openapi({
        description:
          "The whole list of holidays as YYYY-MM-DD dates in the workspace's time zone; it replaces the stored list. Repeating tasks that skip non-working days move past them.",
        example: ["2027-01-01"],
      }),
  })
  .refine(
    (body) =>
      body.timezone !== undefined ||
      body.allowPublicPages !== undefined ||
      body.allowA2a !== undefined ||
      body.workingDays !== undefined ||
      body.holidays !== undefined ||
      body.memberEmailVisibility !== undefined,
    "Provide at least one setting to change",
  );
