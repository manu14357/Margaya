import type { Context } from "hono";
import db from "../database";
import type { ConfiguredRecordType } from "../database/schema";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import { maySeeSalesPrices } from "../sales/platform";
import { loadOrder, loadOrderLines } from "../sales-order/core";
import { loadQuote, loadQuoteLines } from "../sales-quote/core";
import { preflightResponses } from "../utils/posting";
import {
  clearWorkOrderConfiguration,
  configurationOf,
  configurationsOf,
  configureQuoteLine,
  configureWorkOrder,
  evaluateConfiguration,
  loadConfiguration,
} from "./configure";
import {
  deleteGroup,
  deleteParameter,
  deleteRule,
  listFamilies,
  makeConfigurable,
  saveGroup,
  saveParameter,
  saveRule,
  stopConfiguring,
} from "./family";
import {
  configurationSchema,
  familyListSchema,
  familySchema,
  lineConfigurationsSchema,
  maybeConfigurationSchema,
  okSchema,
  previewSchema,
  quoteConfigureSchema,
} from "./response";
import {
  conflict,
  denied,
  invalid,
  itemGone,
  json,
  onItem,
  onQuote,
  onWorkOrder,
  onWorkspace,
  unprocessable,
  type Variables,
} from "./route-kit";
import {
  answersBody,
  configurationParam,
  groupBody,
  groupParam,
  itemParam,
  orderParam,
  parameterBody,
  parameterParam,
  quoteConfigureBody,
  quoteLineParam,
  quoteParam,
  ruleBody,
  ruleParam,
  workspaceParam,
} from "./schema";
import { configurationView, familyView, previewView } from "./views";

// Configurable items (tag "Configurator"): questions, groups and rules on a
// made item, a test run of answers, and answers applied to a draft work
// order or a draft quote line. Reading needs configurator:read, defining
// configurator:update. Prices only with sales_price:read.

const TAGS = ["Configurator"];
const READ = { configurator: ["read"] };
const WRITE = { configurator: ["read", "update"] };
const writeErrors = {
  400: invalid,
  403: denied("configurator:update"),
  404: itemGone,
  409: conflict,
  422: unprocessable,
};

const userOf = (c: Context) => c.get("userId") as string;

const listRoute = createRoute({
  method: "get",
  operationId: "listConfiguratorFamilies",
  path: "/{workspaceId}/families",
  tags: TAGS,
  summary: "List configurable items",
  description:
    "Every configurable item with how many questions and rules it has. Needs configurator:read.",
  middleware: onWorkspace(READ),
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The configurable items", familyListSchema),
    403: denied("configurator:read"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getConfiguratorFamily",
  path: "/item/{itemId}",
  tags: TAGS,
  summary: "Get an item's questions and rules",
  description:
    "Whether the item is configurable, its groups, questions and rules (expressions as typed), and the lines and steps of its active method that rules can pick. A price rule's name, expressions and message need sales_price:read. Needs configurator:read.",
  middleware: onItem(READ),
  request: { params: itemParam },
  responses: {
    200: jsonResponse("The family", familySchema),
    403: denied("configurator:read"),
    404: itemGone,
  },
});

const enableRoute = createRoute({
  method: "post",
  operationId: "makeItemConfigurable",
  path: "/item/{itemId}",
  tags: TAGS,
  summary: "Make an item configurable",
  description:
    "Only an item that is made. Price rules add in the workspace currency. Needs configurator:update.",
  middleware: onItem(WRITE),
  request: { params: itemParam },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const disableRoute = createRoute({
  method: "delete",
  operationId: "stopConfiguringItem",
  path: "/item/{itemId}",
  tags: TAGS,
  summary: "Stop configuring an item",
  description:
    "Its questions and rules go. Work orders and quote lines configured before keep what they froze. Needs configurator:update.",
  middleware: onItem(WRITE),
  request: { params: itemParam },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const saveGroupRoute = createRoute({
  method: "put",
  operationId: "saveConfiguratorGroup",
  path: "/item/{itemId}/groups",
  tags: TAGS,
  summary: "Add or rename a question group",
  description: "Needs configurator:update.",
  middleware: onItem(WRITE),
  request: { params: itemParam, body: json(groupBody) },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const deleteGroupRoute = createRoute({
  method: "delete",
  operationId: "deleteConfiguratorGroup",
  path: "/item/{itemId}/groups/{groupId}",
  tags: TAGS,
  summary: "Delete a question group",
  description: "Its questions stay, ungrouped. Needs configurator:update.",
  middleware: onItem(WRITE),
  request: { params: groupParam },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const saveParameterRoute = createRoute({
  method: "put",
  operationId: "saveConfiguratorParameter",
  path: "/item/{itemId}/parameters",
  tags: TAGS,
  summary: "Add or change a question",
  description:
    "A number (with an optional range and unit), a choice (with its options) or yes/no. The key and type can't change while rules use the question. Needs configurator:update.",
  middleware: onItem(WRITE),
  request: { params: itemParam, body: json(parameterBody) },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const deleteParameterRoute = createRoute({
  method: "delete",
  operationId: "deleteConfiguratorParameter",
  path: "/item/{itemId}/parameters/{parameterId}",
  tags: TAGS,
  summary: "Delete a question",
  description: "Refused while a rule uses it. Needs configurator:update.",
  middleware: onItem(WRITE),
  request: { params: parameterParam },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const saveRuleRoute = createRoute({
  method: "put",
  operationId: "saveConfiguratorRule",
  path: "/item/{itemId}/rules",
  tags: TAGS,
  summary: "Add or change a rule",
  description:
    "line: keeps a BOM line when `when` holds, with `quantity`; operation: keeps a step, with `setup` and `run` minutes; price: adds `amount` per piece; allowed: narrows a question to `min`/`max` or `options` when `when` holds. Expressions are checked when saved; 400 names the problem. Needs configurator:update, and sales_price:read for a price rule.",
  middleware: onItem(WRITE),
  request: { params: itemParam, body: json(ruleBody) },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const deleteRuleRoute = createRoute({
  method: "delete",
  operationId: "deleteConfiguratorRule",
  path: "/item/{itemId}/rules/{ruleId}",
  tags: TAGS,
  summary: "Delete a rule",
  description:
    "Needs configurator:update, and sales_price:read for a price rule.",
  middleware: onItem(WRITE),
  request: { params: ruleParam },
  responses: { 200: jsonResponse("The family", familySchema), ...writeErrors },
});

const previewRoute = createRoute({
  method: "post",
  operationId: "previewConfiguration",
  path: "/item/{itemId}/preview",
  tags: TAGS,
  summary: "Test answers",
  description:
    "Runs the rules for these answers without saving anything: the problems, the allowed values, the BOM lines and steps kept and left out, and the price change (null without sales_price:read). Needs configurator:read.",
  middleware: onItem(READ),
  request: { params: itemParam, body: json(answersBody) },
  responses: {
    200: jsonResponse("The result", previewSchema),
    400: invalid,
    403: denied("configurator:read"),
    404: itemGone,
    409: conflict,
  },
});

const getConfigurationRoute = createRoute({
  method: "get",
  operationId: "getItemConfiguration",
  path: "/{workspaceId}/configurations/{configurationId}",
  tags: TAGS,
  summary: "Get a saved configuration",
  description:
    "Its answers, BOM, steps and price change (null without sales_price:read). Needs configurator:read.",
  middleware: onWorkspace(READ),
  request: { params: configurationParam },
  responses: {
    200: jsonResponse("The configuration", configurationSchema),
    403: denied("configurator:read"),
    404: errorResponse("Unknown configuration"),
  },
});

const orderConfigurationRoute = createRoute({
  method: "get",
  operationId: "getWorkOrderConfiguration",
  path: "/{workspaceId}/orders/{orderId}/configuration",
  tags: TAGS,
  summary: "Get a work order's configuration",
  description: "Null when the order is not configured. Needs work_order:read.",
  middleware: onWorkOrder({ work_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The configuration, or null", maybeConfigurationSchema),
    403: denied("work_order:read", "Production"),
    404: errorResponse("Unknown work order, or one in a project you can't see"),
  },
});

const configureOrderRoute = createRoute({
  method: "post",
  operationId: "configureWorkOrder",
  path: "/{workspaceId}/orders/{orderId}/configuration",
  tags: TAGS,
  summary: "Configure a draft work order",
  description:
    "Saves the configuration for these answers (the same answers reuse the saved one) and gives the draft its steps, minutes and materials. 422 CONFIGURATION_PROBLEMS lists what the answers break. Needs work_order:update and configurator:read.",
  middleware: onWorkOrder({ work_order: ["update"] }, READ),
  request: { params: orderParam, body: json(answersBody) },
  responses: {
    200: jsonResponse("The configuration", configurationSchema),
    400: invalid,
    403: denied("work_order:update and configurator:read", "Production"),
    404: errorResponse("Unknown work order, or one in a project you can't see"),
    409: conflict,
    422: unprocessable,
  },
});

const clearOrderRoute = createRoute({
  method: "delete",
  operationId: "clearWorkOrderConfiguration",
  path: "/{workspaceId}/orders/{orderId}/configuration",
  tags: TAGS,
  summary: "Take the configuration off a draft work order",
  description:
    "The draft gets the item's active method again. Needs work_order:update.",
  middleware: onWorkOrder({ work_order: ["update"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("Done", okSchema),
    403: denied("work_order:update", "Production"),
    404: errorResponse("Unknown work order, or one in a project you can't see"),
    409: conflict,
  },
});

const quoteConfigurationsRoute = createRoute({
  method: "get",
  operationId: "listQuoteLineConfigurations",
  path: "/{workspaceId}/quotes/{quoteId}/configurations",
  tags: TAGS,
  summary: "Get the configurations of a quote's lines",
  description:
    "By line id; lines that are not configured are left out. Prices need sales_price:read. Needs sales_quote:read.",
  middleware: onQuote({ sales_quote: ["read"] }),
  request: { params: quoteParam },
  responses: {
    200: jsonResponse("The configurations", lineConfigurationsSchema),
    403: denied("sales_quote:read", "Sales"),
    404: errorResponse("Unknown quote"),
  },
});

const salesOrderConfigurationsRoute = createRoute({
  method: "get",
  operationId: "listSalesOrderLineConfigurations",
  path: "/{workspaceId}/sales-orders/{orderId}/configurations",
  tags: TAGS,
  summary: "Get the configurations of a sales order's lines",
  description:
    "By line id; lines without chosen options are left out. Prices need sales_price:read. Needs sales_order:read.",
  middleware: onQuote({ sales_order: ["read"] }),
  request: { params: orderParam },
  responses: {
    200: jsonResponse("The configurations", lineConfigurationsSchema),
    403: denied("sales_order:read", "Sales"),
    404: errorResponse("Unknown sales order"),
  },
});

const configureQuoteLineRoute = createRoute({
  method: "post",
  operationId: "configureQuoteLine",
  path: "/{workspaceId}/quotes/{quoteId}/lines/{lineId}/configuration",
  tags: TAGS,
  summary: "Configure a draft quote line",
  description:
    "Saves the configuration and links it to the line. With sales_price:read and the quote in the configurator's currency, each quantity is priced at the list price plus the price rules; a quantity without a list price keeps its price. Needs sales_quote:update and configurator:read.",
  middleware: onQuote({ sales_quote: ["update"] }, READ),
  request: { params: quoteLineParam, body: json(quoteConfigureBody) },
  responses: {
    200: jsonResponse("The configuration", quoteConfigureSchema),
    400: invalid,
    403: denied("sales_quote:update and configurator:read", "Sales"),
    404: errorResponse("Unknown quote or line"),
    409: preflightResponses[409],
    422: preflightResponses[422],
  },
});

const family = async (c: Context<{ Variables: Variables }>) =>
  familyView(c.get("item"), await maySeeSalesPrices(c));

/** The configurations of a document's lines, by line id. */
async function ofLines(
  c: Context,
  recordType: ConfiguredRecordType,
  lines: readonly { id: string }[],
) {
  const rows = await configurationsOf(
    db,
    recordType,
    lines.map((line) => line.id),
  );
  const prices = await maySeeSalesPrices(c);
  return Object.fromEntries(
    [...rows].map(([lineId, row]) => [lineId, configurationView(row, prices)]),
  );
}

const configureRoutes = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const rows = await listFamilies(c.req.valid("param").workspaceId);
    return c.json(rows, 200);
  })
  .openapi(getRoute, async (c) => c.json(await family(c), 200))
  .openapi(enableRoute, async (c) => {
    await makeConfigurable(c.get("item"), userOf(c));
    return c.json(await family(c), 200);
  })
  .openapi(disableRoute, async (c) => {
    await stopConfiguring(c.get("item"), userOf(c));
    return c.json(await family(c), 200);
  })
  .openapi(saveGroupRoute, async (c) => {
    await saveGroup(c.get("item"), userOf(c), c.req.valid("json"));
    return c.json(await family(c), 200);
  })
  .openapi(deleteGroupRoute, async (c) => {
    await deleteGroup(c.get("item"), userOf(c), c.req.valid("param").groupId);
    return c.json(await family(c), 200);
  })
  .openapi(saveParameterRoute, async (c) => {
    await saveParameter(c.get("item"), userOf(c), c.req.valid("json"));
    return c.json(await family(c), 200);
  })
  .openapi(deleteParameterRoute, async (c) => {
    await deleteParameter(
      c.get("item"),
      userOf(c),
      c.req.valid("param").parameterId,
    );
    return c.json(await family(c), 200);
  })
  .openapi(saveRuleRoute, async (c) => {
    await saveRule(
      c.get("item"),
      userOf(c),
      c.req.valid("json"),
      await maySeeSalesPrices(c),
    );
    return c.json(await family(c), 200);
  })
  .openapi(deleteRuleRoute, async (c) => {
    await deleteRule(
      c.get("item"),
      userOf(c),
      c.req.valid("param").ruleId,
      await maySeeSalesPrices(c),
    );
    return c.json(await family(c), 200);
  })
  .openapi(previewRoute, async (c) => {
    const evaluated = await evaluateConfiguration(
      db,
      c.get("item"),
      c.req.valid("json").answers,
    );
    return c.json(previewView(evaluated, await maySeeSalesPrices(c)), 200);
  })
  .openapi(getConfigurationRoute, async (c) => {
    const { workspaceId, configurationId } = c.req.valid("param");
    const row = await loadConfiguration(workspaceId, configurationId);
    return c.json(configurationView(row, await maySeeSalesPrices(c)), 200);
  })
  .openapi(orderConfigurationRoute, async (c) => {
    const row = await configurationOf(
      db,
      "work_order",
      c.req.valid("param").orderId,
    );
    return c.json(
      row ? configurationView(row, await maySeeSalesPrices(c)) : null,
      200,
    );
  })
  .openapi(configureOrderRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const row = await configureWorkOrder({
      workspaceId,
      orderId,
      userId: userOf(c),
      answers: c.req.valid("json").answers,
    });
    return c.json(configurationView(row, await maySeeSalesPrices(c)), 200);
  })
  .openapi(clearOrderRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    await clearWorkOrderConfiguration({
      workspaceId,
      orderId,
      userId: userOf(c),
    });
    return c.json({ ok: true as const }, 200);
  })
  .openapi(quoteConfigurationsRoute, async (c) => {
    const { workspaceId, quoteId } = c.req.valid("param");
    const quote = await loadQuote(db, workspaceId, quoteId);
    const lines = await loadQuoteLines(db, quote.id);
    return c.json(await ofLines(c, "sales_quote_line", lines), 200);
  })
  .openapi(salesOrderConfigurationsRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    const order = await loadOrder(db, workspaceId, orderId);
    const lines = await loadOrderLines(db, order.id);
    return c.json(await ofLines(c, "sales_order_line", lines), 200);
  })
  .openapi(configureQuoteLineRoute, async (c) => {
    const { workspaceId, quoteId, lineId } = c.req.valid("param");
    const body = c.req.valid("json");
    const prices = await maySeeSalesPrices(c);
    const done = await configureQuoteLine({
      workspaceId,
      quoteId,
      lineId,
      userId: userOf(c),
      answers: body.answers,
      acknowledgedWarnings: body.acknowledgedWarnings,
      setPrice: prices,
    });
    return c.json(
      {
        configuration: configurationView(done.configuration, prices),
        priced: done.priced,
      },
      200,
    );
  });

export default configureRoutes;
