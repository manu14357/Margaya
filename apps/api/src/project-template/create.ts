import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { userTable } from "../database/schema";
import type { TemplateApplyOptions } from "../project/controllers/create-project";
import { daySpan, todayUtc } from "../utils/calendar-date";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { prepareTemplate } from "./apply";
import { findTemplate } from "./catalog";
import { resolveTemplate } from "./resolve";
import { type AppLocale, pickLocale, templateTextSource } from "./text";

// Request-side glue for creating from a template: locale choice, the two
// permissions that reach beyond the new project, and the CPU-heavy
// preparation, all before the create transaction opens.

export const TEMPLATE_NOT_FOUND = "Template not found";
export const SAMPLE_DATA_FORBIDDEN =
  "Example tasks need the task:create permission";
export const NO_ANCHOR_DATE = "This template doesn't ask for a date";
export const ANCHOR_OUT_OF_RANGE = "Choose a date within ten years of today";
/** How far from today an anchor date may be. */
const MAX_ANCHOR_SPAN_DAYS = 3660;

/** The locale for template text: body or query, saved locale, header. */
export async function requestLocale(
  c: Context,
  requested: string | undefined,
): Promise<AppLocale> {
  let userLocale: string | null = null;
  const userId = c.get("userId") as string | undefined;
  if (!requested && userId) {
    const [row] = await db
      .select({ locale: userTable.locale })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1);
    userLocale = row?.locale ?? null;
  }
  return pickLocale({
    requested,
    userLocale,
    acceptLanguage: c.req.header("accept-language"),
  });
}

export async function templateOptionsFor(
  c: Context,
  template: {
    id: string;
    sampleData?: boolean;
    recurringTasks?: boolean;
    anchorDate?: string;
    locale?: string;
  },
): Promise<TemplateApplyOptions> {
  const definition = findTemplate(template.id);
  if (!definition)
    throw new HTTPException(404, { message: TEMPLATE_NOT_FOUND });
  if (template.anchorDate !== undefined) {
    if (!definition.anchorDate) {
      throw new HTTPException(400, { message: NO_ANCHOR_DATE });
    }
    if (
      Math.abs(daySpan(todayUtc(), template.anchorDate)) > MAX_ANCHOR_SPAN_DAYS
    ) {
      throw new HTTPException(400, { message: ANCHOR_OUT_OF_RANGE });
    }
  }
  const sampleData = template.sampleData ?? false;
  const canCreateTasks = await hasWorkspacePermission(c, { task: ["create"] });
  if (sampleData && !canCreateTasks) {
    throw new HTTPException(403, { message: SAMPLE_DATA_FORBIDDEN });
  }
  // Repeating tasks are part of the setup a template promises, so without
  // task:create they are left out and reported rather than refused.
  const wantsRecurring =
    (template.recurringTasks ?? true) &&
    (definition.recurringTasks?.length ?? 0) > 0;
  const locale = await requestLocale(c, template.locale);
  const resolved = resolveTemplate(definition, locale, templateTextSource());
  return {
    prepared: prepareTemplate(resolved),
    canCreateLabels: await hasWorkspacePermission(c, { label: ["create"] }),
    sampleData,
    recurringTasks: wantsRecurring && canCreateTasks,
    ...(wantsRecurring && !canCreateTasks
      ? { recurringSkipReason: "permission" as const }
      : {}),
    ...(template.anchorDate !== undefined
      ? { anchorDate: template.anchorDate }
      : {}),
  };
}
