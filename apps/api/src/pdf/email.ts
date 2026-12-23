import { isSmtpConfigured, sendSupplierOrderEmail } from "@margaya/email";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import { loadCompanyProfile } from "../company-profile/service";
import db from "../database";
import { recordEventTable, userTable } from "../database/schema";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
  z,
} from "../openapi";
import { requestLocale } from "../project-template/create";
import { recordEvent } from "../record-event/service";
import { ccField, emailAddresses } from "../utils/document-email";
import {
  acknowledgedWarningsField,
  assertPreflight,
  type PostingProblem,
  preflightResponses,
} from "../utils/posting";
import { createRateLimiter, enforceRateLimits } from "../utils/rate-limit";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { recordPdfParam } from "./schema";
import { findRecordPdfDocument, renderRecordPdf } from "./service";
import { pdfTranslator } from "./text";

// Emailing a record's document to its customer: the service report, the
// return slip, any document whose registration sets `email`. Sending is
// acting for the company, so it needs the record type's update right (and
// any right the document asks for). The mail goes first and the history
// entry after it, so the history never claims a mail that didn't go. The
// same people again within two minutes is asked about (409) first.

const EMAILED = "document_emailed";
const AGAIN_WITHIN_MS = 2 * 60 * 1000;
const DOCUMENT_EMAILS = createRateLimiter({
  name: "record-document-email",
  windowSeconds: 60 * 60,
  max: 200,
});

type Params = z.infer<typeof recordPdfParam>;

async function emailableDocument(c: Context, params: Params) {
  const { workspaceId, recordType, recordId, document } = params;
  const { viewer } = await assertRecordAccess(c, {
    workspaceId,
    recordType,
    recordId,
    need: "update",
  });
  const definition = findRecordPdfDocument(recordType, document);
  if (!definition?.email) {
    throw new HTTPException(404, {
      message: "Unknown document, or one that isn't sent by email",
    });
  }
  if (
    definition.permission &&
    !(await hasWorkspacePermission(c, definition.permission))
  ) {
    throw new HTTPException(403, { message: "Insufficient permissions" });
  }
  return { viewer, definition, email: definition.email };
}

async function senderOf(userId: string) {
  const [user] = await db
    .select({ name: userTable.name, email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .limit(1);
  return user ?? { name: "", email: "" };
}

async function lastSent(params: Params) {
  const [row] = await db
    .select({
      at: recordEventTable.createdAt,
      to: sql<string | null>`${recordEventTable.changes}->>'to'`,
    })
    .from(recordEventTable)
    .where(
      and(
        eq(recordEventTable.workspaceId, params.workspaceId),
        eq(recordEventTable.recordType, params.recordType),
        eq(recordEventTable.recordId, params.recordId),
        eq(recordEventTable.action, EMAILED),
        sql`${recordEventTable.changes}->>'document' = ${params.document}`,
      ),
    )
    .orderBy(desc(recordEventTable.createdAt))
    .limit(1);
  return row?.to ? { at: row.at, to: row.to } : null;
}

const draftSchema = z
  .object({
    available: z.boolean().openapi({
      description: "Whether this server can send email.",
    }),
    to: z.array(z.string()),
    subject: z.string(),
    message: z.string(),
    lastSent: z
      .object({ at: z.string(), to: z.string() })
      .nullable()
      .openapi({ description: "The last time this document was emailed." }),
  })
  .openapi("RecordPdfEmailDraft");

const sentSchema = z
  .object({ sent: z.literal(true), to: z.string() })
  .openapi("RecordPdfEmailSent");

const localeField = z.string().max(35).optional().openapi({
  description:
    "Language to write and print in, for example de-DE. Your saved language when left out.",
});

const emailBody = z
  .object({
    to: z.array(z.string().trim().toLowerCase().pipe(z.email())).min(1).max(10),
    cc: ccField,
    subject: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[^\r\n]*$/, { message: "One line only" }),
    message: z.string().trim().min(1).max(5_000),
    locale: localeField,
    paper: z.enum(["a4", "letter"]).optional(),
    acknowledgedWarnings: acknowledgedWarningsField,
  })
  .openapi("EmailRecordPdfInput");

const denied = errorResponse(
  "No workspace access, missing the record type's update permission or a permission the document needs, or its app is off (code APP_DISABLED)",
);
const missing = errorResponse(
  "Unknown record type, a document that isn't sent by email, or a record you can't see",
);

const draftRoute = createRoute({
  method: "get",
  operationId: "getRecordPdfEmail",
  path: "/{workspaceId}/records/{recordType}/{recordId}/pdf/{document}/email",
  tags: ["App records"],
  summary: "Get the email a record's document is sent with",
  description:
    "The address, subject and text the send dialog starts with, whether this server can send email, and when the document was last sent. Only documents that go to the customer (the service report, the return slip) have one. Needs the record type's update permission.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: {
    params: recordPdfParam,
    query: z.object({ locale: localeField }),
  },
  responses: {
    200: jsonResponse("The draft", draftSchema),
    403: denied,
    404: missing,
  },
});

const sendRoute = createRoute({
  method: "post",
  operationId: "emailRecordPdf",
  path: "/{workspaceId}/records/{recordType}/{recordId}/pdf/{document}/email",
  tags: ["App records"],
  summary: "Email a record's document",
  description:
    "Sends the document as a PDF with your text; replies come to you and cc gets a copy. The record's history notes who it went to. Sending to the same people again within two minutes asks first (409). Needs the record type's update permission.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: {
    params: recordPdfParam,
    body: { content: { "application/json": { schema: emailBody } } },
  },
  responses: {
    200: jsonResponse("Sent", sentSchema),
    400: errorResponse("Invalid addresses or text"),
    403: denied,
    404: missing,
    ...preflightResponses,
    429: errorResponse("Too many document emails from this workspace"),
    502: errorResponse("The mail server didn't take the email"),
  },
});

const recordPdfEmail = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(draftRoute, async (c) => {
    const params = c.req.valid("param");
    const { email } = await emailableDocument(c, params);
    const locale = await requestLocale(c, c.req.valid("query").locale);
    const [{ number, contact }, { displayName: company }, sender, last] =
      await Promise.all([
        email.recipient(params.workspaceId, params.recordId),
        loadCompanyProfile(db, params.workspaceId),
        senderOf(c.get("userId")),
        lastSent(params),
      ]);
    const t = pdfTranslator(locale);
    const values = { number, company };
    return c.json(
      {
        available: isSmtpConfigured(),
        to: contact?.email ? [contact.email] : [],
        subject: t(`${email.copy}.subject`, values),
        message: [
          contact
            ? t("records:email.greeting", { name: contact.name })
            : t("records:email.greetingNoName"),
          t(`${email.copy}.body`, values),
          [sender.name, company].filter(Boolean).join("\n"),
        ].join("\n\n"),
        lastSent: last && { at: last.at.toISOString(), to: last.to },
      },
      200,
    );
  })
  .openapi(sendRoute, async (c) => {
    const params = c.req.valid("param");
    const body = c.req.valid("json");
    const userId = c.get("userId");
    const { viewer, definition, email } = await emailableDocument(c, params);
    if (!isSmtpConfigured()) {
      assertPreflight([
        {
          code: "email_off",
          severity: "block",
          message: "Email isn't set up on this server",
        },
      ]);
    }
    const { to, cc } = emailAddresses(body.to, body.cc);
    const last = await lastSent(params);
    const again: PostingProblem[] =
      last && last.to === to && Date.now() - last.at.getTime() < AGAIN_WITHIN_MS
        ? [
            {
              code: "recently_sent",
              severity: "warn",
              message: `This document was sent to ${to} a moment ago.`,
              values: { to },
            },
          ]
        : [];
    assertPreflight(again, body.acknowledgedWarnings);
    await enforceRateLimits([[DOCUMENT_EMAILS, params.workspaceId]]);

    const locale = await requestLocale(c, body.locale);
    const [pdf, { displayName: company }, sender] = await Promise.all([
      renderRecordPdf({
        document: definition,
        viewer,
        recordId: params.recordId,
        recordType: params.recordType,
        locale,
        paper:
          body.paper === "letter" ? "LETTER" : body.paper ? "A4" : undefined,
      }),
      loadCompanyProfile(db, params.workspaceId),
      senderOf(userId),
    ]);
    const t = pdfTranslator(locale);
    try {
      const result = await sendSupplierOrderEmail(
        to,
        body.subject,
        {
          title: body.subject,
          message: body.message,
          link: null,
          footer: t(`${email.copy}.footer`, { company }),
        },
        {
          ...(sender.email ? { replyTo: sender.email } : {}),
          ...(cc ? { cc } : {}),
          attachments: [
            {
              filename: pdf.fileName,
              content: pdf.bytes,
              contentType: "application/pdf",
            },
          ],
        },
      );
      if (!result.success) throw new Error(result.reason);
    } catch (error) {
      console.error(
        "Record document: the mail was not sent",
        error instanceof Error ? error.message : error,
      );
      throw new HTTPException(502, {
        message: "The mail server didn't take the email. Nothing was sent",
      });
    }
    await recordEvent(db, {
      workspaceId: params.workspaceId,
      recordType: params.recordType,
      recordId: params.recordId,
      action: EMAILED,
      actorId: userId,
      changes: {
        document: params.document,
        file: pdf.fileName,
        to,
        ...(cc ? { cc } : {}),
      },
    });
    return c.json({ sent: true as const, to }, 200);
  });

export default recordPdfEmail;
