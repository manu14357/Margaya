import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { internalApi } from "../ai-build/dispatch";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  FINDABLE_RECORD_TYPES,
  READABLE_RECORD_TYPES,
  RECORD_VIEWS,
} from "./fact-types";
import {
  findRecordFacts,
  RecordFactError,
  type RecordFacts,
  type RecordReader,
  readRecordFacts,
} from "./facts";
import {
  answerPlantQuestion,
  ORDER_TYPES,
  PLANT_QUESTIONS,
  type PlantAsk,
} from "./plant-answers";

// Records of every app in one short, uniform shape, for assistants outside
// the web app (the MCP tools). Each read runs the record's own route with the
// caller's credential, which decides who may read it. No prices or costs:
// what an assistant reads here leaves the workspace.

const TAGS = ["App records"];
const ERRORS = {
  400: errorResponse("An unknown type, filter or question"),
  403: errorResponse(
    "No workspace access, missing the record type's permission, or its app is off",
  ),
  404: errorResponse("Record not found"),
} as const;

const factsSchema = z.record(z.string(), z.unknown()).openapi({
  description:
    "The record's fields that say something; empty ones are left out. Never prices or costs.",
});

export const recordFactsSchema = z
  .object({
    type: z.string(),
    id: z.string(),
    number: z.string(),
    title: z.string(),
    status: z.string().nullable(),
    path: z.string().openapi({
      description: "Web path below /dashboard/workspace/{workspaceId}/",
    }),
    facts: factsSchema,
  })
  .openapi("RecordFacts");

const recordFactsListSchema = z
  .object({ records: z.array(recordFactsSchema), more: z.boolean() })
  .openapi("RecordFactsList");

const plantAnswerSchema = z
  .object({
    question: z.enum(PLANT_QUESTIONS),
    facts: z.array(z.string()).openapi({
      description:
        "Plain English statements. Dates and quantities come from planning and scheduling.",
    }),
    records: z.array(
      recordFactsSchema.omit({ facts: true }).openapi("PlantAnswerRecord"),
    ),
    notChecked: z.array(z.string()).openapi({
      description:
        "Parts left out because the caller may not read them or their app is off.",
    }),
  })
  .openapi("PlantAnswer");

const reference = z.string().trim().min(1).max(64).optional();

export const findFactsQuery = z.object({
  type: z.enum(FINDABLE_RECORD_TYPES),
  q: z.string().trim().max(100).optional(),
  filter: z
    .enum(["all", ...RECORD_VIEWS])
    .optional()
    .openapi({
      description:
        "A named filter such as open, late or draft. Each type has its own; an unknown one answers 400 with the list.",
    }),
  item: reference,
  supplier: reference,
  customer: reference,
  workCenter: reference,
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const findRoute = createRoute({
  method: "get",
  operationId: "findRecordFacts",
  path: "/{workspaceId}/record-facts",
  tags: TAGS,
  summary: "Find records of an app",
  description:
    "Records of one type (work orders, purchase orders, items, ...) with their telling fields, found by text, a named filter or another record. item, supplier, customer and workCenter take an id or a number. Answers what the type's own list answers for the caller.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: {
    params: z.object({ workspaceId: z.string() }),
    query: findFactsQuery,
  },
  responses: {
    200: jsonResponse("The records", recordFactsListSchema),
    ...ERRORS,
  },
});

const readRoute = createRoute({
  method: "get",
  operationId: "readRecordFacts",
  path: "/{workspaceId}/record-facts/{recordType}/{recordId}",
  tags: TAGS,
  summary: "Read a record of an app",
  description:
    "One record with its lines, by id or number (SO-12 finds SO-00012). item_bom and item_stock take an item. Needs the record type's read permission and its app on.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: {
    params: z.object({
      workspaceId: z.string(),
      recordType: z.enum(READABLE_RECORD_TYPES),
      recordId: z.string().max(64),
    }),
  },
  responses: {
    200: jsonResponse("The record", recordFactsSchema),
    ...ERRORS,
  },
});

export const plantQuestionQuery = z
  .object({
    question: z.enum(PLANT_QUESTIONS),
    order: reference,
    orderType: z.enum(ORDER_TYPES).optional(),
    item: reference,
    quantity: z
      .string()
      .regex(/^\d{1,9}(\.\d{1,6})?$/)
      .optional(),
    days: z.coerce.number().int().min(1).max(84).optional(),
  })
  .refine(({ question, order }) => question !== "why_late" || order, {
    message: "order: needed for why_late",
  });

const answerRoute = createRoute({
  method: "get",
  operationId: "answerPlantQuestion",
  path: "/{workspaceId}/plant-answers",
  tags: TAGS,
  summary: "Answer a planning question",
  description:
    "Facts from planning and scheduling. why_late: what holds up a sales, work or purchase order. can_build: how many of an item (or of what is made here) the parts in stock are enough for. runs_out: items used up or short within the days ahead. No model is involved.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: {
    params: z.object({ workspaceId: z.string() }),
    query: plantQuestionQuery,
  },
  responses: { 200: jsonResponse("The answer", plantAnswerSchema), ...ERRORS },
});

const readerOf = (c: Context): RecordReader => ({
  workspaceId: c.get("workspaceId") as string,
  api: internalApi(c),
});

/** Which project a record is in is not the reader's to know from here. */
const open = ({ projectId: _, facts, ...record }: RecordFacts) => ({
  ...record,
  facts: facts as Record<string, unknown>,
});

/** Runs a read; a refused part answers with the route's own status. */
async function reading<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (!(error instanceof RecordFactError)) throw error;
    const { status, message } = error;
    throw new HTTPException(
      status === 400 || status === 403 || status === 404 ? status : 502,
      { message },
    );
  }
}

const recordFacts = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(findRoute, async (c) => {
    const { type, q, filter, limit, item, supplier, customer, workCenter } =
      c.req.valid("query");
    const { records, more } = await reading(
      findRecordFacts(readerOf(c), {
        type,
        query: q,
        filter,
        limit,
        by: { item, supplier, customer, work_center: workCenter },
      }),
    );
    return c.json({ records: records.map(open), more }, 200);
  })
  .openapi(readRoute, async (c) => {
    const { recordType: type, recordId: id } = c.req.valid("param");
    const record = await reading(readRecordFacts(readerOf(c), { type, id }));
    return c.json(open(record), 200);
  })
  .openapi(answerRoute, async (c) => {
    const { question, order, orderType, item, quantity, days } =
      c.req.valid("query");
    const ask: PlantAsk =
      question === "why_late"
        ? { question, order: order ?? "", type: orderType }
        : question === "can_build"
          ? { question, item, quantity }
          : { question, days };
    const { projectIds: _projectIds, ...answer } = await reading(
      answerPlantQuestion(readerOf(c), ask),
    );
    return c.json(
      {
        ...answer,
        records: answer.records.map(
          ({ facts: _, projectId: __, ...record }) => record,
        ),
      },
      200,
    );
  });

export default recordFacts;
