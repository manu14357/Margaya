import { HTTPException } from "hono/http-exception";
import { assertRecordAccess } from "../app-record/access";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
} from "../openapi";
import { requestLocale } from "../project-template/create";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import "./documents";
import recordPdfEmail from "./email";
import { recordPdfParam, recordPdfQuery } from "./schema";
import { findRecordPdfDocument, renderRecordPdf } from "./service";

export { renderPdf } from "./render";
export type { PdfBlock, PdfLabel, PdfSpec, PdfValue } from "./spec";
export { storeRecordPdf } from "./store";

// Server PDFs of app records (tag "App records"), one fixed layout per
// document, printed in the requester's language. Mounted under /workspace.

const recordPdfRoute = createRoute({
  method: "get",
  operationId: "getRecordPdf",
  path: "/{workspaceId}/records/{recordType}/{recordId}/pdf/{document}",
  tags: ["App records"],
  summary: "Download a record as PDF",
  description:
    "One record's document as a PDF attachment (for example an item's sheet or its bill of materials), in your language, with an optional note printed on this copy only. Needs the record type's read permission, any extra permission the document asks for, and its app on. Costs are never printed.",
  middleware: [workspaceAccess.fromParam()] as const,
  request: { params: recordPdfParam, query: recordPdfQuery },
  responses: {
    200: {
      description: "The PDF file",
      content: {
        "application/pdf": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: errorResponse(
      "No workspace access, missing a permission the document needs, or its app is off (code APP_DISABLED)",
    ),
    404: errorResponse(
      "Unknown record type or document, or a record you can't see",
    ),
  },
});

const pdf = apiRouter<BaseVariables & { workspaceId: string }>()
  .openapi(recordPdfRoute, async (c) => {
    const { workspaceId, recordType, recordId, document } =
      c.req.valid("param");
    const query = c.req.valid("query");
    const { viewer } = await assertRecordAccess(c, {
      workspaceId,
      recordType,
      recordId,
      need: "read",
    });
    const definition = findRecordPdfDocument(recordType, document);
    if (!definition) {
      throw new HTTPException(404, { message: "Unknown document" });
    }
    if (
      definition.permission &&
      !(await hasWorkspacePermission(c, definition.permission))
    ) {
      throw new HTTPException(403, { message: "Insufficient permissions" });
    }
    const rendered = await renderRecordPdf({
      document: definition,
      viewer,
      recordId,
      recordType,
      locale: await requestLocale(c, query.locale),
      note: query.note,
      paper:
        query.paper === "letter" ? "LETTER" : query.paper ? "A4" : undefined,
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
  // Emailing the documents that go to the customer.
  .route("/", recordPdfEmail);

export default pdf;
