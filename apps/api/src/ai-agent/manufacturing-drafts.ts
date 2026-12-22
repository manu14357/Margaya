import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Change } from "./changes";
import {
  allowed,
  calendarDay,
  changeTarget,
  lineSchema,
  linesFor,
  longText,
  nameOf,
  personNamed,
  projectNamed,
  quantity,
  rawRecord,
  records,
  reference,
  resolveRecord,
} from "./manufacturing-lookups";
import {
  currentValues,
  DRAFT_TYPES,
  type DraftType,
  EDIT_FIELDS,
  EDIT_TYPES,
  type FieldValue,
  normalValue,
  type RecordChange,
  type RecordField,
  recordTypeName,
  type ShownField,
  type ShownLine,
} from "./record-changes";
import { NothingToChange, type ToolContext, ToolError } from "./tools";

// How a model's request becomes the body of a form: a new draft, or new
// values for a record. Ids come from records the run could read, a field
// nobody named stays empty, and prices are not among the fields.

export const draftSchema = z
  .object({
    type: z.enum(DRAFT_TYPES),
    title: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe("quality_issue, maintenance_order and service_job"),
    description: longText.optional(),
    item: reference.optional().describe("work_order: the item to make"),
    quantity: quantity.optional().describe("work_order: how many"),
    supplier: reference.optional().describe("purchase_order"),
    customer: reference.optional().describe("sales_quote and service_job"),
    work_center: reference.optional().describe("maintenance_order"),
    start_date: calendarDay.optional().describe("work_order"),
    due_date: calendarDay
      .optional()
      .describe(
        "Due date; for a purchase order the day it is needed, for a quote the day it expires",
      ),
    priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
    severity: z
      .enum(["minor", "major", "critical"])
      .optional()
      .describe("quality_issue"),
    source: z
      .enum(["internal", "supplier", "customer"])
      .optional()
      .describe("quality_issue"),
    reference: z.string().trim().max(200).optional(),
    notes: longText.optional(),
    project: reference
      .optional()
      .describe("Project key or name; your own project when left out"),
    lines: z.array(lineSchema).min(1).max(50).optional(),
  })
  .strict();
type DraftArgs = z.output<typeof draftSchema>;

/** Values for the route, and the same values for the person who reviews. */
type Draft = {
  label: string;
  body: Record<string, unknown>;
  shown: Record<string, string | null | undefined>;
  lines?: ShownLine[];
};

function need<T>(type: DraftType, value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new ToolError(`A ${recordTypeName(type)} needs ${what}`);
  }
  return value;
}

/** Tasks say medium where work orders say normal. */
const taskPriority = (priority: DraftArgs["priority"]) =>
  priority === "normal" ? "medium" : priority;

type Drafter = (
  ctx: ToolContext,
  args: DraftArgs,
  /** The project that was named, and the one to use when none was. */
  project: { named: string | null; id: string },
) => Promise<Draft>;

const DRAFTERS: Record<DraftType, Drafter> = {
  async work_order(ctx, args, project) {
    const count = need("work_order", args.quantity, "a quantity");
    const item = await resolveRecord(
      ctx,
      "item",
      need("work_order", args.item, "an item"),
    );
    const notes = args.notes ?? args.description;
    return {
      label: `${count} × ${item.title}`,
      body: {
        itemId: item.id,
        quantity: count,
        startDate: args.start_date,
        dueDate: args.due_date,
        priority: args.priority,
        reference: args.reference,
        notes,
        projectId: project.id,
      },
      shown: {
        item: item.title,
        quantity: count,
        start_date: args.start_date,
        due_date: args.due_date,
        priority: args.priority,
        reference: args.reference,
        notes,
      },
    };
  },
  async purchase_order(ctx, args, project) {
    const lines = need("purchase_order", args.lines, "lines");
    const supplier = await resolveRecord(
      ctx,
      "supplier",
      need("purchase_order", args.supplier, "a supplier"),
    );
    const { body, shown } = await linesFor(ctx, "purchase_order", lines);
    const notes = args.notes ?? args.description;
    return {
      label: supplier.title,
      body: {
        supplierId: supplier.id,
        requiredDate: args.due_date,
        supplierReference: args.reference,
        internalNotes: notes,
        projectId: project.named ?? undefined,
        lines: body,
      },
      shown: {
        supplier: supplier.title,
        required_date: args.due_date,
        reference: args.reference,
        notes,
      },
      lines: shown,
    };
  },
  async sales_quote(ctx, args) {
    const lines = need("sales_quote", args.lines, "lines");
    const customer = await resolveRecord(
      ctx,
      "customer",
      need("sales_quote", args.customer, "a customer"),
    );
    const { body, shown } = await linesFor(ctx, "sales_quote", lines);
    const notes = args.notes ?? args.description;
    return {
      label: customer.title,
      body: {
        customerId: customer.id,
        expiresOn: args.due_date,
        reference: args.reference,
        internalNotes: notes,
        lines: body,
      },
      shown: {
        customer: customer.title,
        expires_on: args.due_date,
        reference: args.reference,
        notes,
      },
      lines: shown,
    };
  },
  async quality_issue(ctx, args, project) {
    const title = need("quality_issue", args.title, "a title");
    const lines = args.lines
      ? await linesFor(ctx, "quality_issue", args.lines)
      : null;
    const description = args.description ?? args.notes;
    return {
      label: title,
      body: {
        title,
        description,
        dueDate: args.due_date,
        severity: args.severity,
        source: args.source,
        projectId: project.id,
        lines: lines?.body,
      },
      shown: {
        title,
        description,
        severity: args.severity,
        source: args.source,
        due_date: args.due_date,
      },
      lines: lines?.shown,
    };
  },
  async maintenance_order(ctx, args, project) {
    const title = need("maintenance_order", args.title, "a title");
    const center = args.work_center
      ? await resolveRecord(ctx, "work_center", args.work_center)
      : null;
    const description = args.description ?? args.notes;
    const priority = taskPriority(args.priority);
    return {
      label: title,
      // No impact is offered: "down" takes the machine out of use at once.
      body: {
        title,
        description,
        priority,
        dueDate: args.due_date,
        workCenterId: center?.id,
        projectId: project.id,
      },
      shown: {
        title,
        work_center: center?.title,
        description,
        priority,
        due_date: args.due_date,
      },
    };
  },
  async service_job(ctx, args, project) {
    const title = need("service_job", args.title, "a title");
    const customer = await resolveRecord(
      ctx,
      "customer",
      need("service_job", args.customer, "a customer"),
    );
    const problem = args.description ?? args.notes;
    const priority = taskPriority(args.priority);
    return {
      label: `${title} (${customer.title})`,
      body: {
        title,
        customerId: customer.id,
        problem,
        dueDate: args.due_date,
        priority,
        customerReference: args.reference,
        projectId: project.id,
      },
      shown: {
        title,
        customer: customer.title,
        problem,
        due_date: args.due_date,
        priority,
        reference: args.reference,
      },
    };
  },
};

/** These routes take a key, so a retried approval can't make a second draft. */
const KEYED: ReadonlySet<DraftType> = new Set([
  "work_order",
  "purchase_order",
  "sales_quote",
  "service_job",
]);

const filled = <T>(values: Record<string, T | null | undefined>) =>
  Object.entries(values).filter(
    (entry): entry is [string, T] =>
      entry[1] !== undefined && entry[1] !== null && entry[1] !== "",
  );

export async function planDraft(
  ctx: ToolContext,
  args: DraftArgs,
): Promise<Change> {
  const { type } = args;
  const named = args.project ? await projectNamed(ctx, args.project) : null;
  const id = named ?? ctx.projectId;
  const draft = await DRAFTERS[type](ctx, args, { named, id });
  return allowed(ctx, {
    op: "create_record",
    workspaceId: ctx.workspaceId,
    projectId: id,
    taskId: null,
    taskLabel: draft.label.slice(0, 200),
    recordType: type,
    body: {
      ...Object.fromEntries(filled(draft.body)),
      ...(KEYED.has(type) ? { idempotencyKey: randomUUID() } : {}),
    },
    fields: filled(draft.shown).map(
      ([name, value]): ShownField => ({ name, value }),
    ),
    lines: draft.lines ?? [],
  });
}

export const editSchema = z
  .object({
    type: z.enum(EDIT_TYPES),
    record: reference.describe("Its number, such as PO-12"),
    changes: z
      .object({
        title: z.string().trim().min(1).max(200),
        quantity,
        start_date: calendarDay.nullable(),
        due_date: calendarDay.nullable(),
        required_date: calendarDay.nullable(),
        promised_date: calendarDay.nullable(),
        expires_on: calendarDay.nullable(),
        planned_start: z.iso.datetime({ offset: true }).nullable(),
        planned_end: z.iso.datetime({ offset: true }).nullable(),
        priority: z.enum(["low", "normal", "medium", "high", "urgent"]),
        severity: z.enum(["minor", "major", "critical"]),
        reference: z.string().trim().max(200).nullable(),
        notes: longText.nullable(),
        owner: reference
          .nullable()
          .describe("A member's name: buyer, sales owner or assignee"),
      })
      .partial()
      .strict(),
  })
  .strict();
type EditArgs = z.output<typeof editSchema>;

const FINISHED = [
  "completed",
  "closed",
  "cancelled",
  "received",
  "accepted",
  "partly_accepted",
  "lost",
  "replaced",
];

/** A choice in the words of this record; null when it has no such word. */
function choiceOf(field: RecordField, value: string): string | null {
  const { choices = [] } = field;
  if (choices.includes(value)) return value;
  const other =
    value === "normal" ? "medium" : value === "medium" ? "normal" : null;
  return other && choices.includes(other) ? other : null;
}

export async function planEdit(
  ctx: ToolContext,
  args: EditArgs,
): Promise<Change> {
  const { type } = args;
  const fields = EDIT_FIELDS[type];
  const wanted = Object.entries(args.changes).filter(
    ([, value]) => value !== undefined,
  ) as [string, string | null][];
  if (wanted.length === 0) throw new ToolError("Name at least one field");
  for (const [name] of wanted) {
    if (!fields[name]) {
      throw new ToolError(
        `A ${recordTypeName(type)} has no ${name} to change. Use: ${Object.keys(fields).join(", ")}`,
      );
    }
  }
  const { item, base } = await changeTarget(ctx, type, args.record);
  if (item.status && FINISHED.includes(item.status)) {
    throw new ToolError(
      `${item.number} is ${item.status.replace(/_/g, " ")} and can't be changed`,
    );
  }
  const raw = await rawRecord(ctx, type, item.id);
  const now = await currentValues(
    records(ctx).api,
    raw,
    type,
    wanted.map(([name]) => name),
  );
  if (!now) throw new ToolError("You can't read what this record holds now");

  const before: Record<string, FieldValue> = {};
  const after: Record<string, FieldValue> = {};
  for (const [name, value] of wanted) {
    const field = fields[name] as RecordField;
    const current = now[name] ?? null;
    let next: FieldValue;
    if (field.kind === "person") {
      const person = value ? await personNamed(ctx, value) : null;
      next = { value: person?.id ?? null, label: person?.name ?? null };
    } else if (field.kind === "choice") {
      const choice = choiceOf(field, value ?? "");
      if (!choice) {
        throw new ToolError(
          `Unknown ${name}. Use: ${(field.choices ?? []).join(", ")}`,
        );
      }
      next = { value: choice };
    } else {
      next = { value: normalValue(field.kind, value) };
    }
    if (field.required && next.value === null) {
      throw new ToolError(`${name} can't be empty`);
    }
    if (current === next.value) continue;
    before[name] = { value: current };
    if (field.kind === "person" && current) {
      const people = await Promise.all(current.split(",").map(nameOf));
      before[name] = {
        value: current,
        label: people.filter(Boolean).join(", ") || null,
      };
    }
    after[name] = next;
  }
  if (Object.keys(after).length === 0) {
    throw new NothingToChange("The record already has these values");
  }
  const taskId = (raw.task as { id?: unknown } | null | undefined)?.id;
  const change: RecordChange = {
    ...base,
    op: "update_record",
    recordType: type,
    recordTaskId: typeof taskId === "string" ? taskId : null,
    before,
    after,
  };
  return allowed(ctx, change);
}
