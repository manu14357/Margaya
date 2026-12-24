import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { publishEvent } from "../events";
import { apiRouter, type BaseVariables } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { loadWorkspaceTask } from "../record-link/service";
import { maySeeSalesPrices } from "../sales/platform";
import { SALES_QUOTE_RECORD_TYPE } from "../sales/types";
import { withSafePosting } from "../utils/posting";
import {
  hasWorkspacePermission,
  workspacePermissionChecker,
} from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import { acceptQuoteByHand, loseQuote } from "./answer";
import { convertQuote } from "./convert";
import { loadQuote } from "./core";
import {
  addQuoteLines,
  removeQuoteLine,
  repriceQuote,
  sortQuoteLines,
  updateQuote,
  updateQuoteLine,
} from "./edit";
import { quoteCsv } from "./export";
import {
  cancelQuote,
  deleteQuote,
  duplicateQuote,
  reviseQuote,
} from "./lifecycle";
import type { QuoteLineInput } from "./lines";
import { renderQuotePdf } from "./pdf";
import {
  listQuotes,
  type QuoteReader,
  type QuoteSort,
  quoteComparison,
  quoteDetail,
} from "./queries";
import {
  acceptRoute,
  addLinesRoute,
  cancelRoute,
  compareRoute,
  convertRoute,
  copyRoute,
  createQuoteRoute,
  deleteLineRoute,
  deleteRoute,
  emailDraftRoute,
  emailRoute,
  exportRoute,
  getRoute,
  listRoute,
  loseRoute,
  pdfRoute,
  repriceRoute,
  reviseRoute,
  sendRoute,
  sortLinesRoute,
  updateLineRoute,
  updateRoute,
} from "./routes";
import { emailQuote, quoteEmailDraft, sendQuote } from "./send";
import { createSalesQuote } from "./service";
import "./records";
import "./share";
import "./subscribers";

// Sales quotes: what each route (routes.ts) does. Who sees prices and costs
// is decided here, per request, and passed on.

type Variables = BaseVariables & { workspaceId: string };

export async function quoteReader(c: Context): Promise<QuoteReader> {
  const [hiddenProjectIds, can] = await Promise.all([
    requestHiddenProjectIds(c),
    workspacePermissionChecker(c),
  ]);
  const prices = can({ sales_price: ["read"] });
  return {
    workspaceId: c.get("workspaceId"),
    hiddenProjectIds,
    prices,
    costs: prices && can({ cost: ["read"] }),
    can,
  };
}

const detailOf = async (c: Context, quoteId: string) =>
  quoteDetail(await quoteReader(c), quoteId);

const callOf = (c: Context, quoteId: string) => ({
  workspaceId: c.get("workspaceId") as string,
  userId: c.get("userId") as string,
  quoteId,
});

const paperOf = (paper: "a4" | "letter" | undefined) =>
  paper === "letter" ? "LETTER" : paper ? "A4" : undefined;

/** Only people who see prices or costs may write them. */
async function checkMoney(
  c: Context,
  lines: readonly QuoteLineInput[],
  taxPercent?: string,
) {
  const priced =
    taxPercent !== undefined ||
    lines.some((line) =>
      line.breaks?.some(
        (entry) => entry.unitPrice || entry.discountPercent !== undefined,
      ),
    );
  if (priced && !(await maySeeSalesPrices(c))) {
    throw new HTTPException(403, {
      message: "Your role can't see sales prices, so it can't set them",
    });
  }
  const costed = lines.some((line) => line.unitCost !== undefined);
  if (costed && !(await hasWorkspacePermission(c, { cost: ["read"] }))) {
    throw new HTTPException(403, {
      message: "Your role can't see costs, so it can't set them",
    });
  }
}

/** 404 for a task that is missing, elsewhere, or in a hidden project. */
async function checkTask(c: Context, taskId: string | null | undefined) {
  if (!taskId) return;
  const task = await loadWorkspaceTask(db, c.get("workspaceId"), taskId);
  if (!task || (await requestHiddenProjectIds(c)).includes(task.projectId)) {
    throw new HTTPException(404, { message: "Task not found" });
  }
}

const salesQuote = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { sort, limit, offset, ...filter } = c.req.valid("query");
    return c.json(
      await listQuotes(await quoteReader(c), filter, {
        sort: sort.replace("-", "") as QuoteSort,
        desc: sort.startsWith("-"),
        limit,
        offset,
      }),
      200,
    );
  })
  .openapi(exportRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { csv, rows, truncated } = await quoteCsv(
      await quoteReader(c),
      c.req.valid("query"),
    );
    await publishEvent("record.list_exported", {
      workspaceId,
      recordType: SALES_QUOTE_RECORD_TYPE,
      userId: c.get("userId"),
      rows,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="sales-quotes-${await workspaceToday(workspaceId)}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(createQuoteRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { idempotencyKey, ...body } = c.req.valid("json");
    const userId = c.get("userId");
    await checkMoney(c, body.lines, body.taxPercent);
    await checkTask(c, body.opportunityTaskId);
    await checkTask(c, body.requestTaskId);
    const { result } = await withSafePosting(
      {
        workspaceId,
        userId,
        scope: "sales.quote_create",
        recordType: SALES_QUOTE_RECORD_TYPE,
        // There is no quote to lock yet; the key makes a retry safe.
        recordId: "new",
        idempotencyKey,
        lock: async () => true,
      },
      (_, context) =>
        createSalesQuote(context, { ...body, workspaceId, userId }),
    );
    return c.json(result, 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.req.valid("param").quoteId), 200),
  )
  .openapi(compareRoute, async (c) =>
    c.json(
      await quoteComparison(
        await quoteReader(c),
        c.req.valid("param").quoteId,
        c.req.valid("query").with,
      ),
      200,
    ),
  )
  .openapi(pdfRoute, async (c) => {
    const { workspaceId, quoteId } = c.req.valid("param");
    const query = c.req.valid("query");
    const rendered = await renderQuotePdf({
      quote: await loadQuote(db, workspaceId, quoteId),
      prices: await maySeeSalesPrices(c),
      locale: await requestLocale(c, query.locale),
      paper: paperOf(query.paper),
    });
    return new Response(new Uint8Array(rendered.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${rendered.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(updateRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const { acknowledgedWarnings, readAt, ...patch } = c.req.valid("json");
    await checkMoney(c, [], patch.taxPercent);
    await updateQuote({
      ...callOf(c, quoteId),
      readAt,
      patch,
      acknowledgedWarnings,
    });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(addLinesRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const body = c.req.valid("json");
    await checkMoney(c, body.lines);
    await addQuoteLines({ ...callOf(c, quoteId), ...body });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(sortLinesRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await sortQuoteLines({ ...callOf(c, quoteId), ...c.req.valid("json") });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(updateLineRoute, async (c) => {
    const { quoteId, lineId } = c.req.valid("param");
    const { acknowledgedWarnings, readAt, ...patch } = c.req.valid("json");
    await checkMoney(c, [patch]);
    await updateQuoteLine({
      ...callOf(c, quoteId),
      readAt,
      lineId,
      patch,
      acknowledgedWarnings,
    });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const { quoteId, lineId } = c.req.valid("param");
    await removeQuoteLine({ ...callOf(c, quoteId), lineId });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(repriceRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    const { changed } = await repriceQuote(callOf(c, quoteId));
    return c.json({ changed, quote: await detailOf(c, quoteId) }, 200);
  })
  .openapi(deleteRoute, async (c) =>
    c.json(await deleteQuote(callOf(c, c.req.valid("param").quoteId)), 200),
  )
  .openapi(emailDraftRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").quoteId);
    const locale = await requestLocale(c, c.req.valid("query").locale);
    return c.json(await quoteEmailDraft({ ...call, locale }), 200);
  })
  .openapi(sendRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").quoteId);
    const { email, locale, paper, ...body } = c.req.valid("json");
    const sent = await sendQuote({
      ...call,
      ...body,
      ...(email
        ? {
            email: {
              ...email,
              locale: await requestLocale(c, locale),
              paper: paperOf(paper),
            },
          }
        : {}),
    });
    return c.json(sent, 200);
  })
  .openapi(emailRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").quoteId);
    const { idempotencyKey, locale, paper, ...email } = c.req.valid("json");
    const sent = await emailQuote({
      ...call,
      idempotencyKey,
      email: {
        ...email,
        locale: await requestLocale(c, locale),
        paper: paperOf(paper),
      },
    });
    return c.json(sent, 200);
  })
  .openapi(acceptRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await acceptQuoteByHand({ ...callOf(c, quoteId), ...c.req.valid("json") });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(loseRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await loseQuote({ ...callOf(c, quoteId), ...c.req.valid("json") });
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(reviseRoute, async (c) =>
    c.json(await reviseQuote(callOf(c, c.req.valid("param").quoteId)), 200),
  )
  .openapi(copyRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").quoteId);
    const copy = await duplicateQuote({ ...call, ...c.req.valid("json") });
    return c.json(copy, 200);
  })
  .openapi(cancelRoute, async (c) => {
    const { quoteId } = c.req.valid("param");
    await cancelQuote(callOf(c, quoteId));
    return c.json(await detailOf(c, quoteId), 200);
  })
  .openapi(convertRoute, async (c) => {
    const call = callOf(c, c.req.valid("param").quoteId);
    return c.json(await convertQuote({ ...call, ...c.req.valid("json") }), 200);
  });

export default salesQuote;
