import { eq } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import { HTTPException } from "hono/http-exception";
import { sharedFiles } from "../customer/shared-files";
import { openPortalFile } from "../customer-portal/files";
import { makerStillMay } from "../customer-portal/scope";
import db from "../database";
import { customerTable, serviceUnitTable } from "../database/schema";
import {
  apiRouter,
  createRoute,
  errorResponse,
  jsonResponse,
  nullableResponseTimestamp,
  responseTimestamp,
  z,
} from "../openapi";
import { pdfLocale } from "../pdf/text";
import { perIpLimit, publicResponseHeaders } from "../public-board/gate";
import { PUBLIC_LIMITS } from "../public-board/limits";
import { currencyDigits } from "../purchase-order/money";
import { contentDisposition } from "../record-file/disposition";
import { SERVICE_JOB_RECORD_TYPE } from "../service/types";
import { publicCompany } from "../share-link/company";
import {
  lockShareLink,
  markShareLinkAnswered,
  recordShareLinkOpened,
  resolveShareLink,
  type ShareLinkRow,
  shareLinkUnavailable,
} from "../share-link/service";
import { boundedRequestBody } from "../utils/bounded-request-body";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { onJob } from "./action";
import { estimateOf, writeAnswer } from "./estimate";
import { renderEstimatePdf } from "./estimate-pdf";
import { MAX_DESCRIPTION, MAX_TEXT } from "./limits";
import { loadServiceJob, type ServiceJobRow } from "./service";
import {
  decodeSignature,
  MAX_SIGNATURE_BYTES,
  signatureOf,
  writeSignature,
} from "./signature";
import { isOpenJob } from "./status";

// The two pages a customer opens about a job: its status, and its estimate.
// Mounted under /public-customer before the app-wide auth middleware: the
// link's token authenticates, nobody signs in. It comes in the X-Share-Token
// header, never in the URL, so no log keeps it. The status page has no
// prices, no names of ours and not why a job waits. The estimate is the one
// that was sent, and is answered once.

const TAGS = ["Public customer pages"];
const LINK_404 =
  "The link is unknown, over, turned off, or its job is no longer open to you";
const MAX_BODY_BYTES = 16 * 1024;
// Base64 of the largest drawing, and a data URL prefix.
const SIGNATURE_BODY_CHARS = Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 64;

const LINK_READS = createRateLimiter({
  name: "service-link-read",
  windowSeconds: 60,
  max: 120,
});
const LINK_FILES = createRateLimiter({
  name: "service-link-file",
  windowSeconds: 60,
  max: 60,
});
const LINK_PDFS = createRateLimiter({
  name: "service-link-pdf",
  windowSeconds: 60 * 60,
  max: 60,
});
const LINK_WRITES = createRateLimiter({
  name: "service-link-write",
  windowSeconds: 60,
  max: 10,
});

const read: MiddlewareHandler[] = [perIpLimit(PUBLIC_LIMITS.read)];

// Optional here, so a request without it gets the same 404 as a wrong one.
const tokenHeader = z.object({
  "x-share-token": z.string().optional().openapi({
    description: "The token at the end of the page's address",
  }),
});

const company = z.object({
  name: z.string(),
  address: z.array(z.string()),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  website: z.string().nullable(),
});
const unit = z
  .object({ name: z.string(), serialNumber: z.string().nullable() })
  .nullable();

const statusSchema = z
  .object({
    company,
    number: z.string(),
    status: z.enum(["open", "in_progress", "on_hold", "completed"]),
    customerName: z.string(),
    customerReference: z.string().nullable(),
    unit,
    message: z.string().nullable().openapi({
      description: "What the company wrote for this page",
    }),
    estimateWaiting: z.boolean().openapi({
      description:
        "An estimate waits for an answer; it has a link of its own, sent to the contact.",
    }),
    canSign: z.boolean().openapi({
      description:
        "The job is finished and nobody signed for it yet: the customer may sign here, once.",
    }),
    signedBy: z.string().nullable(),
    signedAt: nullableResponseTimestamp,
    openedAt: responseTimestamp,
    startedAt: nullableResponseTimestamp,
    completedAt: nullableResponseTimestamp,
    files: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        type: z.enum(["image", "pdf"]),
        size: z.number(),
        sharedAt: responseTimestamp,
      }),
    ),
  })
  .openapi("PublicServiceJob");

const estimateSchema = z
  .object({
    company,
    number: z.string(),
    status: z.enum(["open", "approved", "declined", "closed"]),
    canAnswer: z.boolean(),
    date: z.string(),
    customerName: z.string(),
    contactName: z.string().nullable(),
    customerReference: z.string().nullable(),
    unit,
    problem: z.string().nullable(),
    findings: z.string().nullable(),
    fixedPrice: z.boolean().openapi({
      description:
        "True: one price for the whole job. False: hours and parts as they come.",
    }),
    terms: z.string().nullable(),
    currency: z.string(),
    currencyDigits: z.number().int(),
    taxPercent: z.string(),
    lines: z.array(
      z.object({
        kind: z.enum(["labour", "part", "charge"]),
        description: z.string(),
        quantity: z.string(),
        unitPrice: z.string(),
        amount: z.string(),
      }),
    ),
    subtotal: z.string(),
    tax: z.string(),
    total: z.string(),
    answer: z
      .object({
        answeredAt: nullableResponseTimestamp,
        name: z.string().nullable(),
        note: z.string().nullable(),
      })
      .nullable(),
  })
  .openapi("PublicServiceEstimate");

const answerBody = z
  .strictObject({
    answer: z.enum(["approved", "declined"]),
    name: z
      .string()
      .trim()
      .transform((value) => value.replace(/\s+/g, " "))
      .pipe(z.string().min(1).max(MAX_TEXT))
      .openapi({ type: "string", description: "Who answers, as they type it" }),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(MAX_TEXT)
      .pipe(z.email())
      .nullish()
      .openapi({ type: "string" }),
    note: z.string().trim().max(MAX_DESCRIPTION).nullish(),
  })
  .openapi("AnswerPublicServiceEstimate");

const signBody = z
  .strictObject({
    name: z
      .string()
      .trim()
      .transform((value) => value.replace(/\s+/g, " "))
      .pipe(z.string().min(1).max(MAX_TEXT))
      .openapi({ type: "string", description: "Who signs, as they type it" }),
    data: z
      .string()
      .min(1)
      .max(SIGNATURE_BODY_CHARS)
      .openapi({ description: "The drawing as a PNG, base64 encoded." }),
  })
  .openapi("SignPublicServiceJob");

const refusals = {
  404: errorResponse(LINK_404),
  429: errorResponse("Too many requests; see Retry-After"),
};
const binary = (type: string, description: string) => ({
  description,
  content: {
    [type]: { schema: { type: "string" as const, format: "binary" } },
  },
});

const statusRoute = createRoute({
  method: "get",
  operationId: "getPublicServiceJob",
  path: "/service-job",
  tags: TAGS,
  summary: "Get the status of a service job by link",
  description:
    "How the job stands, the message the company wrote for the customer, and the files it shared. No prices and nothing internal.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: { 200: jsonResponse("The job", statusSchema), ...refusals },
});

const fileRoute = createRoute({
  method: "get",
  operationId: "getPublicServiceJobFile",
  path: "/service-job/files/{fileId}",
  tags: TAGS,
  summary: "Download a shared file of a service job by link",
  description:
    "An image or PDF someone shared with the customer, always as a download.",
  security: [],
  middleware: read,
  request: {
    headers: tokenHeader,
    params: z.object({ fileId: z.string().min(1).max(64) }),
  },
  responses: {
    200: binary("application/octet-stream", "The file"),
    ...refusals,
  },
});

const estimateRoute = createRoute({
  method: "get",
  operationId: "getPublicServiceEstimate",
  path: "/estimate",
  tags: TAGS,
  summary: "Get the estimate of a service job by link",
  description:
    "The estimate as it was sent, and the answer if there is one. Nothing internal: no costs and no notes of ours.",
  security: [],
  middleware: read,
  request: { headers: tokenHeader },
  responses: { 200: jsonResponse("The estimate", estimateSchema), ...refusals },
});

const estimatePdfRoute = createRoute({
  method: "get",
  operationId: "getPublicServiceEstimatePdf",
  path: "/estimate/pdf",
  tags: TAGS,
  summary: "Download the estimate of a service job by link",
  description: "The estimate as it was sent, as a PDF.",
  security: [],
  middleware: read,
  request: {
    headers: tokenHeader,
    query: z.object({ locale: z.string().max(35).optional() }),
  },
  responses: { 200: binary("application/pdf", "The PDF file"), ...refusals },
});

const answerRoute = createRoute({
  method: "post",
  operationId: "answerPublicServiceEstimate",
  path: "/estimate/answer",
  tags: TAGS,
  summary: "Approve or decline an estimate by link",
  description:
    "The first answer counts; a second one is refused (409). It approves the prices that were sent.",
  security: [],
  middleware: [
    perIpLimit(PUBLIC_LIMITS.write),
    boundedRequestBody(MAX_BODY_BYTES),
  ],
  request: {
    headers: tokenHeader,
    body: {
      required: true,
      content: { "application/json": { schema: answerBody } },
    },
  },
  responses: {
    200: jsonResponse("The answered estimate", estimateSchema),
    ...refusals,
    400: errorResponse("An invalid field"),
    409: errorResponse("Answered already, or the job is over"),
    413: errorResponse("The answer is too large"),
  },
});

const signRoute = createRoute({
  method: "post",
  operationId: "signPublicServiceJob",
  path: "/service-job/signature",
  tags: TAGS,
  summary: "Sign for a finished service job by link",
  description:
    "The customer draws their signature and types their name. Only once the job is finished, and only once; a second one is refused (409).",
  security: [],
  middleware: [
    perIpLimit(PUBLIC_LIMITS.write),
    boundedRequestBody(SIGNATURE_BODY_CHARS + 2048),
  ],
  request: {
    headers: tokenHeader,
    body: {
      required: true,
      content: { "application/json": { schema: signBody } },
    },
  },
  responses: {
    200: jsonResponse("The job", statusSchema),
    ...refusals,
    400: errorResponse("Not a PNG, or an invalid field"),
    409: errorResponse("Signed already, or the job is not finished"),
    413: errorResponse("The signature is too large"),
  },
});

/** The job of a link; the one neutral 404 when it is cancelled or gone. */
async function jobOf(link: ShareLinkRow): Promise<ServiceJobRow> {
  const job = await loadServiceJob(db, link.workspaceId, link.recordId).catch(
    (error) => {
      if (error instanceof HTTPException) throw shareLinkUnavailable();
      throw error;
    },
  );
  if (job.status === "cancelled") throw shareLinkUnavailable();
  return job;
}

/**
 * What making each link needed: sharing the status page, or sending the
 * estimate. Its maker must still have it, and still see the job's project,
 * each time the link opens; else the neutral 404.
 */
const MAKER_RIGHTS: Record<
  "service_status" | "service_estimate",
  Record<string, string[]>
> = {
  service_status: { service_job: ["read", "update"] },
  service_estimate: { service_job: ["read", "bill"], sales_price: ["read"] },
};

async function openLink(
  token: string | undefined,
  kind: "service_status" | "service_estimate",
  limit: typeof LINK_READS,
) {
  const link = await resolveShareLink(token, kind);
  await enforceRateLimits([[limit, link.id]]);
  const job = await jobOf(link);
  if (!(await makerStillMay(link, MAKER_RIGHTS[kind], job.projectId))) {
    throw shareLinkUnavailable();
  }
  return { link, job };
}

const filesOf = (job: ServiceJobRow) =>
  sharedFiles({
    workspaceId: job.workspaceId,
    customerId: job.customerId,
    recordType: SERVICE_JOB_RECORD_TYPE,
    recordId: job.id,
  });

async function statusView(
  job: ServiceJobRow,
): Promise<z.input<typeof statusSchema>> {
  const [from, [customer], [itsUnit], files, signature] = await Promise.all([
    publicCompany(db, job.workspaceId),
    db
      .select({ name: customerTable.name })
      .from(customerTable)
      .where(eq(customerTable.id, job.customerId)),
    job.unitId
      ? db
          .select({
            name: serviceUnitTable.name,
            serialNumber: serviceUnitTable.serialNumber,
          })
          .from(serviceUnitTable)
          .where(eq(serviceUnitTable.id, job.unitId))
      : [],
    filesOf(job),
    signatureOf(db, job.id),
  ]);
  return {
    company: from,
    number: job.number,
    status: job.status === "cancelled" ? "completed" : job.status,
    customerName: customer?.name ?? "",
    customerReference: job.customerReference,
    unit: itsUnit ?? null,
    message: job.customerMessage,
    estimateWaiting: job.estimateStatus === "sent" && isOpenJob(job.status),
    canSign: job.status === "completed" && !signature,
    signedBy: signature?.name ?? null,
    signedAt: signature?.signedAt ?? null,
    openedAt: job.createdAt,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    files: files.map((file) => ({
      id: file.id,
      name: file.fileName,
      type: file.mimeType.toLowerCase().startsWith("image/") ? "image" : "pdf",
      size: file.size,
      sharedAt: file.sharedAt,
    })),
  };
}

/** Names every field, so a new one in the snapshot never leaks by itself. */
async function estimateView(
  job: ServiceJobRow,
): Promise<z.input<typeof estimateSchema>> {
  const sent = estimateOf(job);
  if (!sent) throw shareLinkUnavailable();
  const { estimateStatus } = job;
  const answered =
    estimateStatus === "approved" || estimateStatus === "declined";
  const canAnswer = estimateStatus === "sent" && isOpenJob(job.status);
  return {
    company: await publicCompany(db, job.workspaceId),
    number: sent.number,
    status: answered ? estimateStatus : canAnswer ? "open" : "closed",
    canAnswer,
    date: sent.date,
    customerName: sent.customer.name,
    contactName: sent.contact,
    customerReference: sent.customerReference,
    unit: sent.unit && {
      name: sent.unit.name,
      serialNumber: sent.unit.serialNumber,
    },
    problem: sent.problem,
    findings: sent.findings,
    fixedPrice: sent.billing === "fixed",
    terms: sent.terms,
    currency: sent.currency,
    currencyDigits: currencyDigits(sent.currency),
    taxPercent: sent.taxPercent,
    lines: sent.lines.map((line) => ({
      kind: line.kind,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      amount: line.amount,
    })),
    subtotal: sent.subtotal,
    tax: sent.tax,
    total: sent.total,
    answer: answered
      ? {
          answeredAt: job.estimateAnsweredAt,
          name: job.estimateAnsweredByName,
          // What we wrote down ourselves may hold words meant for us.
          note: job.estimateRecordedBy ? null : job.estimateAnswerNote,
        }
      : null,
  };
}

const router = apiRouter();
router.use("*", publicResponseHeaders());

const publicServiceJob = router
  .openapi(statusRoute, async (c) => {
    const { link, job } = await openLink(
      c.req.valid("header")["x-share-token"],
      "service_status",
      LINK_READS,
    );
    const view = await statusView(job);
    await recordShareLinkOpened(link.id);
    return c.json(view, 200);
  })
  .openapi(fileRoute, async (c) => {
    const { job } = await openLink(
      c.req.valid("header")["x-share-token"],
      "service_status",
      LINK_FILES,
    );
    const { fileId } = c.req.valid("param");
    // Only this job's own files, not everything the customer may have.
    const file = (await filesOf(job)).some(({ id }) => id === fileId)
      ? await openPortalFile(
          {
            workspaceId: job.workspaceId,
            customerId: job.customerId,
            customerName: "",
            prices: false,
            sales: false,
            service: true,
          },
          fileId,
        )
      : null;
    if (!file) throw shareLinkUnavailable();
    return new Response(file.body as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": contentDisposition(file.name, false),
        ...(file.size ? { "Content-Length": String(file.size) } : {}),
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "X-Content-Type-Options": "nosniff",
      },
    });
  })
  .openapi(estimateRoute, async (c) => {
    const { link, job } = await openLink(
      c.req.valid("header")["x-share-token"],
      "service_estimate",
      LINK_READS,
    );
    const view = await estimateView(job);
    await recordShareLinkOpened(link.id);
    return c.json(view, 200);
  })
  .openapi(estimatePdfRoute, async (c) => {
    const { job } = await openLink(
      c.req.valid("header")["x-share-token"],
      "service_estimate",
      LINK_PDFS,
    );
    if (!estimateOf(job)) throw shareLinkUnavailable();
    const pdf = await renderEstimatePdf({
      job,
      locale: pdfLocale(c.req.valid("query").locale),
    });
    return new Response(new Uint8Array(pdf.bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": contentDisposition(pdf.fileName, false),
        "Cache-Control": "no-store",
      },
    });
  })
  .openapi(answerRoute, async (c) => {
    const { link, job } = await openLink(
      c.req.valid("header")["x-share-token"],
      "service_estimate",
      LINK_WRITES,
    );
    const body = c.req.valid("json");
    // The job first, then its link read again under a lock: a link turned
    // off a moment ago, or a second answer, writes nothing.
    await onJob(
      { workspaceId: job.workspaceId, jobId: job.id, userId: null },
      "estimate_answer_link",
      async (locked, context) => {
        await lockShareLink(context, link.id);
        await writeAnswer(context, locked, { ...body, userId: null });
        await markShareLinkAnswered(context, link.id);
        return null;
      },
    );
    return c.json(await estimateView(await jobOf(link)), 200);
  })
  .openapi(signRoute, async (c) => {
    const { link, job } = await openLink(
      c.req.valid("header")["x-share-token"],
      "service_status",
      LINK_WRITES,
    );
    const body = c.req.valid("json");
    const image = decodeSignature(body.data);
    await onJob(
      { workspaceId: job.workspaceId, jobId: job.id, userId: null },
      "job_sign_link",
      async (locked, context) => {
        await lockShareLink(context, link.id);
        if (locked.status !== "completed") {
          throw new HTTPException(409, {
            message: "The job is not finished yet",
          });
        }
        if (await signatureOf(context.tx, locked.id)) {
          throw new HTTPException(409, { message: "Signed already" });
        }
        await writeSignature(context, locked, {
          name: body.name,
          image,
          via: "link",
          userId: null,
        });
        return null;
      },
    );
    return c.json(await statusView(await jobOf(link)), 200);
  });

export default publicServiceJob;
