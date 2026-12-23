import { requireAiUse } from "../ai/access";
import { aiErrorResponse } from "../ai/sse";
import { createRoute, errorResponse, jsonResponse } from "../openapi";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import {
  draftResultSchema,
  readingListSchema,
  readingMatchSchema,
  readingSchema,
} from "./response";
import {
  binaryBody,
  draftBody,
  fromFileBody,
  matchBody,
  pageParam,
  readingParam,
  undoBody,
  uploadQuery,
  workspaceParam,
} from "./schema";

// Reading documents into drafts, mounted under /ai-extract. Which app and
// which right a request needs depends on the kind of document, so the
// handlers check them (assertKindAllowed); a reading is its creator's alone.

const TAGS = ["AI"];
const access = [workspaceAccess.fromParam(), requireAiUse];
const json = <Schema>(schema: Schema) => ({
  required: true,
  content: { "application/json": { schema } },
});
const refused = aiErrorResponse(
  "AI is off here, the app is off, or the caller may not make this kind of draft",
);
const missing = errorResponse("No such document of the caller's");
const fileRefusals = {
  413: errorResponse("The file is larger than 20 MB"),
  415: errorResponse("Not a PDF file or a JPEG or PNG picture"),
};

export const uploadRoute = createRoute({
  method: "post",
  operationId: "uploadDocumentToRead",
  path: "/{workspaceId}/readings",
  tags: TAGS,
  summary: "Upload a document to read",
  description:
    "Sends a PDF, JPEG or PNG as the request body, up to 20 MB, and keeps it privately for the caller. Nothing goes to a model yet: call readDocument. `earlier` names records already made from the same file. Needs ai:use and the right to make the kind's draft.",
  middleware: access,
  request: {
    params: workspaceParam,
    query: uploadQuery,
    body: {
      required: true,
      content: { "application/octet-stream": { schema: binaryBody } },
    },
  },
  responses: {
    201: jsonResponse("The document, not read yet", readingSchema),
    400: errorResponse("No file, or an unknown kind"),
    403: refused,
    409: errorResponse("The caller has 50 unfinished documents"),
    ...fileRefusals,
  },
});

export const fromFileRoute = createRoute({
  method: "post",
  operationId: "readRecordFile",
  path: "/{workspaceId}/readings/from-file",
  tags: TAGS,
  summary: "Start from a record's file",
  description:
    "Like uploadDocumentToRead, for a file already kept on a record the caller can open.",
  middleware: access,
  request: { params: workspaceParam, body: json(fromFileBody) },
  responses: {
    201: jsonResponse("The document, not read yet", readingSchema),
    403: refused,
    404: errorResponse("No such file the caller can open"),
    409: errorResponse("The caller has 50 unfinished documents"),
    ...fileRefusals,
  },
});

export const listRoute = createRoute({
  method: "get",
  operationId: "listUnfinishedDocuments",
  path: "/{workspaceId}/readings",
  tags: TAGS,
  summary: "List the caller's unfinished documents",
  description: "Uploaded or read, without a draft yet. The last 20.",
  middleware: access,
  request: { params: workspaceParam },
  responses: {
    200: jsonResponse("The documents, latest first", readingListSchema),
    403: refused,
  },
});

export const getRoute = createRoute({
  method: "get",
  operationId: "getDocumentReading",
  path: "/{workspaceId}/readings/{readingId}",
  tags: TAGS,
  summary: "Get a document and what was read",
  description:
    "Prices are left out for callers who may not see them. Only the person who gave the document can open it.",
  middleware: access,
  request: { params: readingParam },
  responses: {
    200: jsonResponse("The document", readingSchema),
    403: refused,
    404: missing,
  },
});

export const readRoute = createRoute({
  method: "post",
  operationId: "readDocument",
  path: "/{workspaceId}/readings/{readingId}/read",
  tags: TAGS,
  summary: "Read a document",
  description:
    "Takes the text of the first 10 pages, or pictures of up to 6 pages without text, and asks the workspace's AI model to copy the fields. Code checks that each value stands in the document, turns it into a date or number, and marks what is not certain. Nothing is created.",
  middleware: access,
  request: { params: readingParam },
  responses: {
    200: jsonResponse("What was read", readingSchema),
    403: refused,
    404: missing,
    409: errorResponse("It is being read, or its draft exists"),
    410: errorResponse("The file is gone"),
    422: aiErrorResponse("The file is broken, locked or too complex"),
    429: aiErrorResponse("The AI budget or rate limit is reached"),
    502: aiErrorResponse("The AI provider failed"),
  },
});

export const pageRoute = createRoute({
  method: "get",
  operationId: "getDocumentPagePicture",
  path: "/{workspaceId}/readings/{readingId}/pages/{page}",
  tags: TAGS,
  summary: "Get a page as a picture",
  description: "A PNG of one page of the document.",
  middleware: access,
  request: { params: pageParam },
  responses: {
    200: {
      description: "The picture",
      content: {
        "image/png": {
          schema: { type: "string" as const, format: "binary" },
        },
      },
    },
    403: refused,
    404: missing,
    410: errorResponse("The file is gone"),
  },
});

export const matchRoute = createRoute({
  method: "post",
  operationId: "matchDocument",
  path: "/{workspaceId}/readings/{readingId}/match",
  tags: TAGS,
  summary: "Match a document to records",
  description:
    "The supplier or customer, order, items and lots a read document is about, found among the records the caller can open. Call it again with the supplier, customer or order a person chose. No model runs.",
  middleware: access,
  request: { params: readingParam, body: json(matchBody) },
  responses: {
    200: jsonResponse("The matches", readingMatchSchema),
    403: refused,
    404: missing,
    409: errorResponse("The document is not read yet"),
  },
});

export const draftRoute = createRoute({
  method: "post",
  operationId: "draftFromDocument",
  path: "/{workspaceId}/readings/{readingId}/draft",
  tags: TAGS,
  summary: "Make the draft",
  description:
    "Makes the record from the checked values, through the same checks as the app's own form, and keeps the document on it: a draft supplier bill, supplier quote, sales quote, sales order or stock receipt, or the certificate on lots. With `orderId`, a supplier quote fills in the quote its request waits for, and a packing slip is filed on its purchase order, where the goods are received by hand. Nothing is posted, approved or sent.",
  middleware: access,
  request: { params: readingParam, body: json(draftBody) },
  responses: {
    200: jsonResponse("The document with its record", draftResultSchema),
    400: errorResponse("A value the record's form refuses"),
    403: refused,
    404: errorResponse("The document, or a record it names, is gone"),
    409: errorResponse("Its draft exists, or the record warns"),
    410: errorResponse("The file is gone"),
    422: errorResponse("Something is missing or not valid"),
  },
});

export const undoRoute = createRoute({
  method: "post",
  operationId: "undoDocumentDraft",
  path: "/{workspaceId}/readings/{readingId}/undo",
  tags: TAGS,
  summary: "Take the draft back",
  description:
    "Deletes the draft (a supplier bill is voided instead), puts a request's quote back as it was, or takes the document off the lots or order. Only within a week, and only while nobody changed the record. The document can be used again after it.",
  middleware: access,
  request: { params: readingParam, body: json(undoBody) },
  responses: {
    200: jsonResponse("The document, read", readingSchema),
    403: refused,
    404: missing,
    409: errorResponse("Nothing to undo, or the record was changed since"),
  },
});

export const deleteRoute = createRoute({
  method: "delete",
  operationId: "deleteDocumentReading",
  path: "/{workspaceId}/readings/{readingId}",
  tags: TAGS,
  summary: "Remove an unfinished document",
  description: "Deletes the document's file and what was read from it.",
  middleware: access,
  request: { params: readingParam },
  responses: {
    204: { description: "Removed" },
    403: refused,
    404: missing,
    409: errorResponse("A draft was made from it"),
  },
});
