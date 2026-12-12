import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { publishEvent } from "../events";
import { apiRouter, type BaseVariables } from "../openapi";
import { requestHiddenProjectIds } from "../project/visibility";
import { requestLocale } from "../project-template/create";
import { maySeeSalesPrices } from "../sales/platform";
import { SALES_INVOICE_RECORD_TYPE } from "../sales/types";
import { workspacePermissionChecker } from "../utils/require-workspace-permission";
import { workspaceToday } from "../utils/timezone";
import type { InvoiceCall } from "./action";
import { loadInvoice } from "./core";
import {
  copyInvoice,
  createInvoice,
  lineDefaults,
  orderLinesToInvoice,
} from "./create";
import {
  addLine,
  deleteInvoice,
  removeLine,
  updateInvoice,
  updateLine,
} from "./edit";
import { emailDraft, sendInvoiceEmail } from "./email";
import { invoiceCsv } from "./export";
import { markPaid, markSent, markUnpaid, voidInvoice } from "./lifecycle";
import { renderInvoicePdf } from "./pdf";
import {
  type InvoiceReader,
  type InvoiceSort,
  invoiceDetail,
  invoiceSummary,
  listInvoices,
  ordersToInvoice,
} from "./queries";
import {
  addLineRoute,
  copyRoute,
  createInvoiceRoute,
  deleteLineRoute,
  deleteRoute,
  emailDraftRoute,
  emailRoute,
  exportRoute,
  getRoute,
  lineDefaultsRoute,
  listRoute,
  orderLinesRoute,
  ordersRoute,
  payRoute,
  pdfRoute,
  sendRoute,
  summaryRoute,
  unpayRoute,
  updateLineRoute,
  updateRoute,
  voidRoute,
} from "./routes";
import "./records";
import "./subscribers";

// Invoices: what each route (routes.ts) does. Prices and totals are null
// without sales_price:read; that is decided here, per request.

type Variables = BaseVariables & { workspaceId: string };

async function invoiceReader(c: Context): Promise<InvoiceReader> {
  const [hiddenProjectIds, prices] = await Promise.all([
    requestHiddenProjectIds(c),
    maySeeSalesPrices(c),
  ]);
  return { workspaceId: c.get("workspaceId"), hiddenProjectIds, prices };
}

async function detailOf(c: Context, invoiceId: string) {
  const [reader, can] = await Promise.all([
    invoiceReader(c),
    workspacePermissionChecker(c),
  ]);
  return invoiceDetail({ ...reader, can }, invoiceId);
}

const callOf = (c: Context): InvoiceCall => ({
  workspaceId: c.get("workspaceId"),
  userId: c.get("userId"),
  invoiceId: c.req.param("invoiceId") ?? "",
});

const paperOf = (paper: "a4" | "letter" | undefined) =>
  paper === "letter" ? "LETTER" : paper ? "A4" : undefined;

/** Only people who see prices may write them. */
async function checkPrices(
  c: Context,
  lines: readonly {
    unitPrice?: string | null;
    discountPercent?: string | null;
  }[] = [],
) {
  const named = lines.some((line) => line.unitPrice || line.discountPercent);
  if (named && !(await maySeeSalesPrices(c))) {
    throw new HTTPException(403, {
      message: "Your role can't see prices, so it can't set them",
    });
  }
}

const salesInvoice = apiRouter<Variables>()
  .openapi(listRoute, async (c) => {
    const { sort, limit, offset, ...filter } = c.req.valid("query");
    return c.json(
      await listInvoices(await invoiceReader(c), filter, {
        sort: sort.replace("-", "") as InvoiceSort,
        desc: sort.startsWith("-"),
        limit,
        offset,
      }),
      200,
    );
  })
  .openapi(exportRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const { csv, rows, truncated } = await invoiceCsv(
      await invoiceReader(c),
      c.req.valid("query"),
    );
    await publishEvent("record.list_exported", {
      workspaceId,
      recordType: SALES_INVOICE_RECORD_TYPE,
      userId: c.get("userId"),
      rows,
    });
    return new Response(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="invoices-${await workspaceToday(workspaceId)}.csv"`,
        "Cache-Control": "no-store",
        "X-Margaya-Truncated": String(truncated),
      },
    });
  })
  .openapi(summaryRoute, async (c) =>
    c.json(
      await invoiceSummary(await invoiceReader(c), c.req.valid("query")),
      200,
    ),
  )
  .openapi(ordersRoute, async (c) =>
    c.json(
      {
        orders: await ordersToInvoice(c.req.valid("param").workspaceId, {
          ...c.req.valid("query"),
          limit: 50,
        }),
      },
      200,
    ),
  )
  .openapi(orderLinesRoute, async (c) => {
    const { workspaceId, orderId } = c.req.valid("param");
    return c.json(await orderLinesToInvoice(workspaceId, orderId), 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.req.valid("param").invoiceId), 200),
  )
  .openapi(pdfRoute, async (c) => {
    const query = c.req.valid("query");
    const pdf = await renderInvoicePdf({
      ...callOf(c),
      prices: await maySeeSalesPrices(c),
      locale: await requestLocale(c, query.locale),
      paper: paperOf(query.paper),
    });
    return new Response(new Uint8Array(pdf.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${pdf.fileName}"`,
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(createInvoiceRoute, async (c) => {
    const { workspaceId } = c.req.valid("param");
    const body = c.req.valid("json");
    await checkPrices(c, body.lines);
    return c.json(
      await createInvoice({ ...body, workspaceId, userId: c.get("userId") }),
      200,
    );
  })
  .openapi(updateRoute, async (c) => {
    await updateInvoice({ ...callOf(c), patch: c.req.valid("json") });
    return c.json(await detailOf(c, c.req.valid("param").invoiceId), 200);
  })
  .openapi(deleteRoute, async (c) => {
    await deleteInvoice(callOf(c));
    return c.body(null, 204);
  })
  .openapi(lineDefaultsRoute, async (c) => {
    const { workspaceId, invoiceId } = c.req.valid("param");
    const invoice = await loadInvoice(db, workspaceId, invoiceId);
    return c.json(
      await lineDefaults(db, {
        ...c.req.valid("query"),
        workspaceId,
        customerId: invoice.customerId,
        currency: invoice.currency,
        prices: await maySeeSalesPrices(c),
      }),
      200,
    );
  })
  .openapi(addLineRoute, async (c) => {
    const line = c.req.valid("json");
    await checkPrices(c, [line]);
    await addLine({ ...callOf(c), line });
    return c.json(await detailOf(c, c.req.valid("param").invoiceId), 200);
  })
  .openapi(updateLineRoute, async (c) => {
    const { invoiceId, lineId } = c.req.valid("param");
    const { acknowledgedWarnings, ...patch } = c.req.valid("json");
    await checkPrices(c, [patch]);
    await updateLine({ ...callOf(c), lineId, patch, acknowledgedWarnings });
    return c.json(await detailOf(c, invoiceId), 200);
  })
  .openapi(deleteLineRoute, async (c) => {
    const { invoiceId, lineId } = c.req.valid("param");
    await removeLine({ ...callOf(c), lineId });
    return c.json(await detailOf(c, invoiceId), 200);
  })
  .openapi(copyRoute, async (c) =>
    c.json(await copyInvoice({ ...callOf(c), ...c.req.valid("json") }), 200),
  )
  .openapi(sendRoute, async (c) => {
    await markSent({ ...callOf(c), ...c.req.valid("json") });
    return c.json(await detailOf(c, c.req.valid("param").invoiceId), 200);
  })
  .openapi(emailDraftRoute, async (c) => {
    const locale = await requestLocale(c, c.req.valid("query").locale);
    return c.json(await emailDraft({ ...callOf(c), locale }), 200);
  })
  .openapi(emailRoute, async (c) => {
    const { paper, locale, ...body } = c.req.valid("json");
    if (!(await maySeeSalesPrices(c))) {
      throw new HTTPException(403, {
        message: "The invoice holds prices your role can't see",
      });
    }
    const sent = await sendInvoiceEmail({
      ...callOf(c),
      ...body,
      locale: await requestLocale(c, locale),
      paper: paperOf(paper),
    });
    return c.json(sent, 200);
  })
  .openapi(payRoute, async (c) => {
    await markPaid({ ...callOf(c), ...c.req.valid("json") });
    return c.json(await detailOf(c, c.req.valid("param").invoiceId), 200);
  })
  .openapi(unpayRoute, async (c) => {
    await markUnpaid(callOf(c));
    return c.json(await detailOf(c, c.req.valid("param").invoiceId), 200);
  })
  .openapi(voidRoute, async (c) => {
    await voidInvoice({ ...callOf(c), ...c.req.valid("json") });
    return c.json(await detailOf(c, c.req.valid("param").invoiceId), 200);
  });

export default salesInvoice;
