import { z } from "zod";
import { wrapUntrusted } from "../ai/prompt";
import {
  type AiRecordCaller,
  findRecordContext,
  loadRecordContext,
  plantAnswerContext,
  recordTypeOnForAi,
} from "../ai/records";
import {
  FINDABLE_RECORD_TYPES,
  READABLE_RECORD_TYPES,
  RECORD_VIEWS,
} from "../app-record/fact-types";
import {
  ORDER_TYPES,
  PLANT_QUESTIONS,
  type PlantAsk,
} from "../app-record/plant-answers";
import {
  draftSchema,
  editSchema,
  planDraft,
  planEdit,
} from "./manufacturing-drafts";
import {
  allowed,
  asking,
  changeTarget,
  lineSchema,
  linesFor,
  quantity,
  records,
  reference,
  resolveRecord,
  showRecords,
} from "./manufacturing-lookups";
import {
  DRAFT_TYPES,
  EDIT_TYPES,
  type EditType,
  LINE_TYPES,
  TYPE_RESOURCE,
} from "./record-changes";
import { AGENT_RECORD_RESOURCES, type PermissionMap } from "./rights";
import {
  assertPrincipalMay,
  findTask,
  NothingToChange,
  type ToolDef,
  ToolError,
  taskLabel,
  tool,
} from "./tools";

// The agent's tools for the apps' records: work orders, orders, quotes,
// items, stock, quality, maintenance, service and planning. One small set
// with a record type, so a model learns eight tools and not forty. Reads go
// through ai/records.ts; every change is a draft or an edit that waits for a
// person's approval, whatever the workspace's approval setting says.

export const RECORD_TOOLS: ToolDef[] = [
  tool({
    name: "find_records",
    description:
      "Find records of the company's apps by text, a filter or another record: items, stock, lots, work orders, purchase orders, sales orders, quotes, suppliers, customers, service jobs, maintenance orders, work centers, quality issues, inspections, requests for quote and planning suggestions. Filters: open, late, draft and others that fit the type (a wrong one answers with the list). Each result has its link.",
    risk: "read",
    requires: {},
    schema: z
      .object({
        type: z.enum(FINDABLE_RECORD_TYPES),
        query: z.string().trim().max(100).optional(),
        filter: z.enum(["all", ...RECORD_VIEWS]).optional(),
        item: reference.optional().describe("Only records of this item"),
        supplier: reference.optional(),
        customer: reference.optional(),
        work_center: reference.optional(),
        limit: z.number().int().min(1).max(25).optional(),
      })
      .strict(),
    async read(ctx, { type, query, filter, limit, ...by }) {
      const { items, more } = await asking(
        findRecordContext(records(ctx), {
          type,
          query,
          filter,
          by,
          limit: limit ?? 10,
        }),
      );
      if (items.length === 0) return "No records match.";
      return `${showRecords(ctx, items)}${more ? "\nThere are more; narrow the search to see them." : ""}`;
    },
  }),
  tool({
    name: "read_record",
    description:
      "Read one record in full, by number or id: a work order with its operations, an order or quote with its lines, a lot, a job. item_bom gives an item's bill of materials and item_stock its stock by site and bin. Prices and costs are never shown.",
    risk: "read",
    requires: {},
    schema: z
      .object({
        type: z.enum(READABLE_RECORD_TYPES),
        record: reference,
      })
      .strict(),
    async read(ctx, args) {
      const item = await asking(
        loadRecordContext(
          records(ctx),
          { type: args.type, id: args.record },
          // An agent can write what it reads into comments and pages that
          // people without the right to prices see, without approval.
          { money: false, maxChars: 10_000 },
        ),
      );
      return showRecords(ctx, [item]);
    },
  }),
  tool({
    name: "ask_planning",
    description:
      "Facts calculated by planning and scheduling. why_late: what holds up a sales, work or purchase order (order: its number). can_build: how many of an item the parts in stock are enough for; without an item, what can be built today. runs_out: items that run out within `days` (14 when left out). Use these numbers as they are; never work them out yourself.",
    risk: "read",
    requires: {},
    schema: z
      .object({
        question: z.enum(PLANT_QUESTIONS),
        order: reference.optional(),
        order_type: z.enum(ORDER_TYPES).optional(),
        item: reference.optional(),
        quantity: quantity.optional(),
        days: z.number().int().min(1).max(84).optional(),
      })
      .strict(),
    async read(ctx, args) {
      let ask: PlantAsk;
      if (args.question === "why_late") {
        if (!args.order) throw new ToolError("Name the order");
        ask = {
          question: "why_late",
          order: args.order,
          type: args.order_type,
        };
      } else if (args.question === "can_build") {
        const item = args.item
          ? await resolveRecord(ctx, "item", args.item)
          : null;
        ask = {
          question: "can_build",
          item: item?.id,
          quantity: args.quantity,
        };
      } else {
        ask = { question: "runs_out", days: args.days };
      }
      const { facts, notChecked, items } = await asking(
        plantAnswerContext(records(ctx), ask),
      );
      ctx.seen.push(...items);
      // Fenced: the facts name items, customers and orders people typed.
      const block = wrapUntrusted({
        source: `planning:${args.question}`,
        text: [
          ...facts,
          ...items.map((item) => `link of ${item.number}: ${item.url}`),
        ].join("\n"),
        maxChars: 12_000,
      });
      return notChecked.length > 0
        ? `${block}\nNot checked, because this person may not read it: ${notChecked.join(", ")}.`
        : block;
    },
  }),
  tool({
    name: "draft_record",
    description:
      "Propose a new draft: a work order, purchase order, sales quote, quality issue, maintenance order or service job. A person approves it before it is saved, and releases, sends or starts it themselves. Fill in only what the request or a record says; leave the rest out. Prices are never yours to set.",
    risk: "write",
    alwaysApprove: true,
    requires: {},
    schema: draftSchema,
    plan: planDraft,
  }),
  tool({
    name: "edit_record",
    description:
      "Propose new values for a record that is not finished: dates, quantity, priority, reference, notes or the person responsible. null empties a field. A person approves the change. You can't release, confirm, send, receive, complete, close or cancel anything.",
    risk: "write",
    alwaysApprove: true,
    requires: {},
    schema: editSchema,
    plan: planEdit,
  }),
  tool({
    name: "add_record_lines",
    description:
      "Propose more lines for a draft purchase order, a draft quote or an open quality issue. A person approves them.",
    risk: "write",
    alwaysApprove: true,
    requires: {},
    schema: z
      .object({
        type: z.enum(LINE_TYPES),
        record: reference,
        lines: z.array(lineSchema).min(1).max(50),
      })
      .strict(),
    async plan(ctx, args) {
      const { item, base } = await changeTarget(ctx, args.type, args.record);
      const closed =
        args.type === "quality_issue"
          ? item.facts.closedAt !== undefined
          : item.facts.status !== "draft";
      if (closed) {
        throw new ToolError(
          args.type === "quality_issue"
            ? `${item.number} is closed, so lines can't be added`
            : `${item.number} is not a draft, so lines can't be added`,
        );
      }
      const { body, shown } = await linesFor(ctx, args.type, args.lines);
      return allowed(ctx, {
        ...base,
        op: "add_record_lines",
        recordType: args.type,
        body,
        lines: shown,
      });
    },
  }),
  tool({
    name: "comment_on_record",
    description:
      "Propose a comment on a work order, order, quote, quality issue, maintenance order or service job. A person approves it.",
    risk: "write",
    alwaysApprove: true,
    requires: {},
    schema: z
      .object({
        type: z.enum(EDIT_TYPES),
        record: reference,
        body: z.string().trim().min(1).max(5_000),
      })
      .strict(),
    async plan(ctx, args) {
      const { base } = await changeTarget(ctx, args.type, args.record);
      return allowed(ctx, {
        ...base,
        op: "comment_record",
        recordType: args.type,
        content: args.body,
      });
    },
  }),
  tool({
    name: "link_record_to_task",
    description:
      "Propose a link between a record and a task, so each shows the other. A person approves it.",
    risk: "write",
    alwaysApprove: true,
    requires: { task: ["update"] },
    schema: z
      .object({
        type: z.enum(EDIT_TYPES),
        record: reference,
        task: z.string().trim().min(1).max(100).describe("Task key or id"),
      })
      .strict(),
    async plan(ctx, args) {
      const { base } = await changeTarget(ctx, args.type, args.record);
      const task = await findTask(ctx, args.task);
      await assertPrincipalMay(ctx, task.projectId, { task: ["update"] });
      const linked = await records(ctx).api<{ tasks: { id: string }[] }>(
        "GET",
        `/workspace/${encodeURIComponent(ctx.workspaceId)}/records/${args.type}/${encodeURIComponent(base.recordId)}/tasks`,
      );
      if (linked.ok && linked.data.tasks.some(({ id }) => id === task.id)) {
        throw new NothingToChange("They are linked already");
      }
      return allowed(ctx, {
        ...base,
        op: "link_record_task",
        recordType: args.type,
        linkedTaskId: task.id,
        linkedTaskLabel: taskLabel(task),
        linkedProjectId: task.projectId,
      });
    },
  }),
];

const holds = (
  statements: PermissionMap,
  resource: string,
  action: string,
): boolean => statements[resource]?.includes(action) ?? false;

/**
 * The record tools the run's rights leave something to do for. `caller` is
 * null when the run may not reach the workspace's records at all.
 */
export function offeredRecordTools(
  statements: PermissionMap,
  caller: AiRecordCaller | null,
): ToolDef[] {
  if (!caller) return [];
  const can = (types: readonly EditType[], action: string) =>
    types.some(
      (type) =>
        holds(statements, TYPE_RESOURCE[type], action) &&
        recordTypeOnForAi(caller, type),
    );
  const reads = (resources: readonly string[]) =>
    resources.some((resource) => holds(statements, resource, "read"));
  return RECORD_TOOLS.filter((def) => {
    switch (def.name) {
      case "find_records":
      case "read_record":
        return reads(AGENT_RECORD_RESOURCES);
      case "ask_planning":
        return reads([
          "planning",
          "work_order",
          "sales_order",
          "purchase_order",
        ]);
      case "draft_record":
        return can(DRAFT_TYPES, "create");
      case "add_record_lines":
        return can(LINE_TYPES, "update");
      case "link_record_to_task":
        return can(EDIT_TYPES, "update") && holds(statements, "task", "update");
      default:
        return can(EDIT_TYPES, "update");
    }
  });
}

export function findRecordTool(name: string): ToolDef | undefined {
  return RECORD_TOOLS.find((def) => def.name === name);
}

/** Told to agents that hold record tools, after the rules for every agent. */
export const RECORD_RULES = [
  "You can also read this company's records (find_records, read_record) and what planning and scheduling calculated (ask_planning). Take every number and date from them; when a record doesn't say, answer that it doesn't.",
  "Name a record by its number as a link, such as [SO-00012](/dashboard/workspace/…), using the link that came with it.",
  "You only propose drafts and edits of records; a person approves each one. You can't release, confirm, send, receive, post, complete, close, cancel or pay anything: say what a person has to do instead.",
].join("\n");
