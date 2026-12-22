import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { type AiContextItem, renderContext } from "../ai/context";
import {
  type AiRecordCaller,
  type AiRecordItem,
  findRecordContext,
  loadRecordContext,
} from "../ai/records";
import { recordFactType } from "../app-record/fact-types";
import db from "../database";
import {
  projectTable,
  userTable,
  workspaceUserTable,
} from "../database/schema";
import type { Change } from "./changes";
import {
  type EditType,
  type LineType,
  type RecordChange,
  recordChangePermissions,
  type ShownLine,
} from "./record-changes";
import { assertPrincipalMay, type ToolContext, ToolError } from "./tools";

// What the record tools look up before they answer or propose: the record,
// project or person a model named, always inside the run's own reach.

export const reference = z.string().trim().min(1).max(200);
export const quantity = z.string().regex(/^\d{1,9}(\.\d{1,6})?$/);
export const calendarDay = z.iso.date();
export const longText = z.string().trim().max(5_000);

export function records(ctx: ToolContext): AiRecordCaller {
  if (!ctx.records) {
    throw new ToolError("You can't reach the records of this workspace");
  }
  return ctx.records;
}

/** Refusals of the record's own route, as the tool's answer. */
export async function asking<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof HTTPException) throw new ToolError(error.message);
    throw error;
  }
}

/** Records as the model reads them, each with the link to cite it by. */
export function showRecords(
  ctx: ToolContext,
  items: readonly AiRecordItem[],
): string {
  ctx.seen.push(...items);
  return renderContext(
    items.map(
      (item): AiContextItem => ({
        ...item,
        text: `${item.text}\nlink: ${item.url}`,
      }),
    ),
    { maxChars: 24_000 },
  );
}

/** A record by number, id or name; several matches are named, not guessed. */
export async function resolveRecord(
  ctx: ToolContext,
  type: string,
  text: string,
): Promise<AiRecordItem> {
  const caller = records(ctx);
  try {
    return await loadRecordContext(caller, { type, id: text });
  } catch (error) {
    if (!(error instanceof HTTPException)) throw error;
    if (error.status !== 404) throw new ToolError(error.message);
  }
  const { items } = await asking(
    findRecordContext(caller, { type, query: text, limit: 6 }),
  );
  const exact = items.filter(
    (item) =>
      String(item.facts.name ?? "").toLowerCase() === text.toLowerCase(),
  );
  const [only] = exact.length === 1 ? exact : items.length === 1 ? items : [];
  if (only) return only;
  if (items.length === 0) {
    throw new ToolError(`No ${type.replace(/_/g, " ")} matches "${text}"`);
  }
  throw new ToolError(
    `Several match "${text}": ${items.map((item) => item.number).join(", ")}. Say which one.`,
  );
}

/** The record's own answer, for the values an edit starts from. */
export async function rawRecord(ctx: ToolContext, type: EditType, id: string) {
  const path = recordFactType(type)?.get?.(ctx.workspaceId, id);
  if (!path) throw new ToolError("This record can't be changed");
  const result = await records(ctx).api<Record<string, unknown>>("GET", path);
  if (!result.ok) throw new ToolError(result.message);
  return result.data;
}

/** The named project of the run's scope; the run's own when none is named. */
export async function projectNamed(
  ctx: ToolContext,
  text: string,
): Promise<string> {
  if (ctx.scope.projectIds.has(text)) return text;
  const ids = [...ctx.scope.projectIds];
  const [row] = ids.length
    ? await db
        .select({ id: projectTable.id })
        .from(projectTable)
        .where(
          and(
            inArray(projectTable.id, ids),
            sql`(lower(${projectTable.slug}) = lower(${text}) or lower(${projectTable.name}) = lower(${text}))`,
          ),
        )
        .limit(1)
    : [];
  if (!row) throw new ToolError("Project not found");
  return row.id;
}

/** A member by name or email; two people of one name are not guessed. */
export async function personNamed(
  ctx: ToolContext,
  text: string,
): Promise<{ id: string; name: string }> {
  const rows = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, ctx.workspaceId),
        eq(userTable.kind, "human"),
        sql`(lower(${userTable.name}) = lower(${text}) or lower(${userTable.email}) = lower(${text}))`,
      ),
    )
    .limit(2);
  const [row] = rows;
  if (!row) throw new ToolError(`No member is called "${text}"`);
  if (rows.length > 1) {
    throw new ToolError(`Several members are called "${text}". Use an email.`);
  }
  return row;
}

export async function nameOf(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ name: userTable.name })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return row?.name ?? null;
}

/** The change, once the run and its person may both make it. */
export async function allowed(
  ctx: ToolContext,
  change: RecordChange,
): Promise<Change> {
  await assertPrincipalMay(
    ctx,
    change.projectId,
    recordChangePermissions(change, "apply"),
  );
  return change;
}

/** The record a change is about, with the project its rights are asked in. */
export async function changeTarget(
  ctx: ToolContext,
  type: EditType,
  text: string,
) {
  const item = await resolveRecord(ctx, type, text);
  return {
    item,
    base: {
      workspaceId: ctx.workspaceId,
      projectId: item.projectId ?? ctx.projectId,
      taskId: null,
      taskLabel: item.title.slice(0, 200),
      recordId: item.id,
      path: item.url.slice(`/dashboard/workspace/${ctx.workspaceId}/`.length),
    },
  };
}

export const lineSchema = z
  .object({
    item: reference
      .optional()
      .describe("Item number or name; leave out for free text"),
    description: z.string().trim().min(1).max(500).optional(),
    quantity: quantity.optional(),
    required_date: calendarDay.optional().describe("Purchase orders only"),
    note: z.string().trim().max(1_000).optional(),
  })
  .strict();
export type DraftLine = z.output<typeof lineSchema>;

/** Lines as the route takes them, and as the reviewer reads them. */
export async function linesFor(
  ctx: ToolContext,
  type: LineType,
  lines: readonly DraftLine[],
): Promise<{ body: Record<string, unknown>[]; shown: ShownLine[] }> {
  const body: Record<string, unknown>[] = [];
  const shown: ShownLine[] = [];
  for (const line of lines) {
    const item = line.item ? await resolveRecord(ctx, "item", line.item) : null;
    if (!item && !line.description) {
      throw new ToolError("A line needs an item or a description");
    }
    if (!line.quantity && type !== "quality_issue") {
      throw new ToolError("A line needs a quantity");
    }
    const requiredDate =
      type === "purchase_order" ? line.required_date : undefined;
    shown.push([
      ...(item ? [{ name: "item", value: item.title }] : []),
      ...(line.description
        ? [{ name: "description", value: line.description }]
        : []),
      ...(line.quantity ? [{ name: "quantity", value: line.quantity }] : []),
      ...(requiredDate ? [{ name: "required_date", value: requiredDate }] : []),
      ...(line.note ? [{ name: "notes", value: line.note }] : []),
    ]);
    const described = line.description ? { description: line.description } : {};
    const noted = line.note ? { note: line.note } : {};
    if (type === "purchase_order") {
      body.push({
        kind: item ? "item" : "text",
        itemId: item?.id ?? null,
        ...described,
        ...noted,
        quantity: line.quantity,
        ...(requiredDate ? { requiredDate } : {}),
      });
    } else if (type === "sales_quote") {
      body.push({
        kind: item ? "item" : "charge",
        itemId: item?.id ?? null,
        ...described,
        ...noted,
        // The price stays empty unless the customer's price list has one.
        breaks: [{ quantity: line.quantity }],
      });
    } else {
      body.push({
        itemId: item?.id ?? null,
        description: line.description ?? item?.title,
        quantity: line.quantity ? Number(line.quantity) : null,
      });
    }
  }
  return { body, shown };
}
