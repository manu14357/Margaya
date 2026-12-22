import type { Context } from "hono";
import {
  apiRouter,
  type BaseVariables,
  createRoute,
  errorResponse,
  jsonResponse,
} from "../openapi";
import {
  isWorkspaceGuest,
  requestHiddenProjectIds,
} from "../project/visibility";
import { requireQualityApp } from "../quality/platform";
import { requireSignature } from "../signature";
import type { SignatureBody } from "../signature/schema";
import type { SignatureRequest } from "../signature/service";
import { requireUserSession } from "../utils/require-user-session";
import {
  hasWorkspacePermission,
  requireWorkspacePermission,
} from "../utils/require-workspace-permission";
import { workspaceAccess } from "../utils/workspace-access-middleware";
import { documentAccess } from "./access";
import { documentsInForce } from "./in-force";
import { documentLinks } from "./links";
import {
  documentDetailSchema,
  documentListSchema,
  documentsInForceSchema,
  okSchema,
  revisionTextSchema,
} from "./response";
import {
  acknowledgeBody,
  approveBody,
  assigneesBody,
  copyDocumentBody,
  createDocumentBody,
  documentIdParam,
  inForceQuery,
  linkBody,
  linkParam,
  listDocumentsQuery,
  retireBody,
  reviewDocumentBody,
  revisionParam,
  sendBackBody,
  updateDocumentBody,
  updateRevisionBody,
  workspaceIdParam,
} from "./schema";
import {
  acknowledge,
  addLink,
  approveRevision,
  copyDocument,
  createDocument,
  type DocumentRow,
  deleteDocument,
  deleteRevision,
  documentDetail,
  findDocument,
  listDocuments,
  markReviewed,
  removeLink,
  retireDocument,
  revisionText,
  sendBackRevision,
  setAssignees,
  startRevision,
  submitRevision,
  updateDocument,
  updateRevision,
  type Viewer,
} from "./service";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "./types";
import "./records";
import "./subscribers";

// Quality II: controlled documents. Mounted on the Quality
// router (quality/index.ts), so every path sits under /api/quality. Each
// route checks its controlled_document right, then the Quality app gate.

const TAGS = ["Quality"];
const APP_OFF = "the Quality app is off (code APP_DISABLED)";
const SIGNATURE_400 =
  "SIGNATURE_REQUIRED, SIGNATURE_MEANING or SIGNATURE_NO_PASSWORD (JSON {code, message}), or a field that does not fit";
const SIGNATURE_403 =
  "Missing controlled_document:approve, the app is off, SIGNATURE_SESSION_REQUIRED (API keys can't sign) or SIGNATURE_INVALID";

type Variables = BaseVariables & {
  workspaceId: string;
  controlledDocument: DocumentRow;
};

function jsonBody<T>(schema: T) {
  return { required: true, content: { "application/json": { schema } } };
}

type Needs = Parameters<typeof requireWorkspacePermission>[0];
const inWorkspace = (needs: Needs) =>
  [
    workspaceAccess.fromParam(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;
const onDocument = (needs: Needs) =>
  [
    documentAccess(),
    requireWorkspacePermission(needs),
    requireQualityApp(),
  ] as const;

const READ = { controlled_document: ["read"] };
const CREATE = { controlled_document: ["create"] };
const UPDATE = { controlled_document: ["update"] };
const APPROVE = { controlled_document: ["approve"] };
const DELETE = { controlled_document: ["delete"] };

const detailResponses = (
  needs: string,
  extra: Record<number, string> = {},
) => ({
  200: jsonResponse("The document", documentDetailSchema),
  403: errorResponse(`Missing controlled_document:${needs}, or ${APP_OFF}`),
  404: errorResponse("Document not found"),
  ...Object.fromEntries(
    Object.entries(extra).map(([code, text]) => [code, errorResponse(text)]),
  ),
});

const listRoute = createRoute({
  method: "get",
  operationId: "listControlledDocuments",
  path: "/workspace/{workspaceId}/controlled-documents",
  tags: TAGS,
  summary: "List controlled documents",
  description:
    "Up to 500 documents by number, with the revision in force, the one being worked on and how many readers acknowledged it. Filters: text, kind, state, to read by me, and linked item, operation or work instruction. Needs controlled_document:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: listDocumentsQuery },
  responses: {
    200: jsonResponse("The documents", documentListSchema),
    403: errorResponse(`Missing controlled_document:read, or ${APP_OFF}`),
  },
});

const inForceRoute = createRoute({
  method: "get",
  operationId: "listControlledDocumentsInForce",
  path: "/workspace/{workspaceId}/documents-in-force",
  tags: TAGS,
  summary: "List the documents in force where work happens",
  description:
    "The effective revision of each document linked to an item, to the operations of a make method version, or to a work instruction; name at least one. Needs controlled_document:read.",
  middleware: [...inWorkspace(READ)] as const,
  request: { params: workspaceIdParam, query: inForceQuery },
  responses: {
    200: jsonResponse("The documents in force", documentsInForceSchema),
    400: errorResponse("No item, method or work instruction named"),
    403: errorResponse(`Missing controlled_document:read, or ${APP_OFF}`),
  },
});

const createDocumentRoute = createRoute({
  method: "post",
  operationId: "createControlledDocument",
  path: "/workspace/{workspaceId}/controlled-documents",
  tags: TAGS,
  summary: "Create a controlled document",
  description:
    "Takes the next number and makes revision 1 as a draft. Needs controlled_document:create.",
  middleware: [...inWorkspace(CREATE)] as const,
  request: { params: workspaceIdParam, body: jsonBody(createDocumentBody) },
  responses: {
    200: jsonResponse("The document", documentDetailSchema),
    400: errorResponse("The owner is not a member"),
    403: errorResponse(`Missing controlled_document:create, or ${APP_OFF}`),
    404: errorResponse("Page not found"),
  },
});

const copyRoute = createRoute({
  method: "post",
  operationId: "copyControlledDocument",
  path: "/controlled-document/{documentId}/copy",
  tags: TAGS,
  summary: "Copy a controlled document",
  description:
    "A new document with the next number, the same kind and review interval, and the caller as owner. Revision 1 is a draft on the newest revision's page (or the page given); a file body is not copied, and readers, links and revisions stay with the original. Needs controlled_document:read and controlled_document:create.",
  middleware: [
    documentAccess(),
    requireWorkspacePermission({ controlled_document: ["read", "create"] }),
    requireQualityApp(),
  ] as const,
  request: { params: documentIdParam, body: jsonBody(copyDocumentBody) },
  responses: {
    200: jsonResponse("The copy", documentDetailSchema),
    400: errorResponse("The page is private"),
    403: errorResponse(`Missing controlled_document:create, or ${APP_OFF}`),
    404: errorResponse("Document or page not found"),
  },
});

const getRoute = createRoute({
  method: "get",
  operationId: "getControlledDocument",
  path: "/controlled-document/{documentId}",
  tags: TAGS,
  summary: "Get a controlled document",
  description:
    "Its revisions (newest first), readers with their acknowledgement of the revision in force, and links. Needs controlled_document:read.",
  middleware: [...onDocument(READ)] as const,
  request: { params: documentIdParam },
  responses: detailResponses("read"),
});

const updateRoute = createRoute({
  method: "patch",
  operationId: "updateControlledDocument",
  path: "/controlled-document/{documentId}",
  tags: TAGS,
  summary: "Edit a controlled document",
  description:
    "Title, kind, owner and the months between periodic reviews. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: documentIdParam, body: jsonBody(updateDocumentBody) },
  responses: detailResponses("update", { 400: "The owner is not a member" }),
});

const reviewRoute = createRoute({
  method: "post",
  operationId: "reviewControlledDocument",
  path: "/controlled-document/{documentId}/review",
  tags: TAGS,
  summary: "Record a periodic review",
  description:
    "Confirms the revision in force is still right, with an optional note for the history; the next periodic review falls the document's interval later. Needs controlled_document:approve.",
  middleware: [...onDocument(APPROVE)] as const,
  request: { params: documentIdParam, body: jsonBody(reviewDocumentBody) },
  responses: detailResponses("approve", { 409: "Not in force" }),
});

const deleteRouteDef = createRoute({
  method: "delete",
  operationId: "deleteControlledDocument",
  path: "/controlled-document/{documentId}",
  tags: TAGS,
  summary: "Delete a controlled document",
  description:
    "Only while no revision was ever approved; a document that was in force is retired instead. Needs controlled_document:delete.",
  middleware: [...onDocument(DELETE)] as const,
  request: { params: documentIdParam },
  responses: {
    200: jsonResponse("Deleted", okSchema),
    403: errorResponse(`Missing controlled_document:delete, or ${APP_OFF}`),
    404: errorResponse("Document not found"),
    409: errorResponse("A revision was approved"),
  },
});

const startRevisionRoute = createRoute({
  method: "post",
  operationId: "startControlledDocumentRevision",
  path: "/controlled-document/{documentId}/revisions",
  tags: TAGS,
  summary: "Start a new revision",
  description:
    "A draft with the next number, starting from the newest revision's body. Refused while a revision is being worked on. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: documentIdParam },
  responses: detailResponses("update", {
    409: "A revision is being worked on",
  }),
});

const updateRevisionRoute = createRoute({
  method: "patch",
  operationId: "updateControlledDocumentRevision",
  path: "/controlled-document/{documentId}/revisions/{revisionId}",
  tags: TAGS,
  summary: "Edit a draft revision",
  description:
    "The change summary and the body: a page, or one of the document's own files. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: revisionParam, body: jsonBody(updateRevisionBody) },
  responses: detailResponses("update", {
    409: "Not a draft",
  }),
});

const revisionTextRoute = createRoute({
  method: "get",
  operationId: "getControlledDocumentText",
  path: "/controlled-document/{documentId}/revisions/{revisionId}/text",
  tags: TAGS,
  summary: "Read the approved text of a revision",
  description:
    "The page as it was when the revision was approved; later edits of the page don't change it. 404 for a draft, a revision in review, one whose text is a file, or a page of a project you can't see. Needs controlled_document:read.",
  middleware: [...onDocument(READ)] as const,
  request: { params: revisionParam },
  responses: {
    200: jsonResponse("The approved text", revisionTextSchema),
    403: errorResponse(`Missing controlled_document:read, or ${APP_OFF}`),
    404: errorResponse("Document, revision or text not found"),
  },
});

const deleteRevisionRoute = createRoute({
  method: "delete",
  operationId: "deleteControlledDocumentRevision",
  path: "/controlled-document/{documentId}/revisions/{revisionId}",
  tags: TAGS,
  summary: "Delete a draft revision",
  description:
    "A document keeps at least one revision. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: revisionParam },
  responses: detailResponses("update", {
    409: "Not a draft, or the only revision",
  }),
});

const submitRoute = createRoute({
  method: "post",
  operationId: "submitControlledDocumentRevision",
  path: "/controlled-document/{documentId}/revisions/{revisionId}/submit",
  tags: TAGS,
  summary: "Send a revision for review",
  description:
    "A draft with a body goes to review. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: revisionParam },
  responses: detailResponses("update", { 409: "Not a draft, or no body yet" }),
});

const sendBackRoute = createRoute({
  method: "post",
  operationId: "sendBackControlledDocumentRevision",
  path: "/controlled-document/{documentId}/revisions/{revisionId}/send-back",
  tags: TAGS,
  summary: "Send a revision back to draft",
  description:
    "With a note saying what to change. Needs controlled_document:approve.",
  middleware: [...onDocument(APPROVE)] as const,
  request: { params: revisionParam, body: jsonBody(sendBackBody) },
  responses: detailResponses("approve", { 409: "Not in review" }),
});

const approveRoute = createRoute({
  method: "post",
  operationId: "approveControlledDocumentRevision",
  path: "/controlled-document/{documentId}/revisions/{revisionId}/approve",
  tags: TAGS,
  summary: "Approve a revision",
  description:
    "It takes effect on `effectiveFrom` (today when left out) and retires the revision before it; assigned readers are asked to read it. When the workspace asks for e-signatures on controlled documents, `signature` (password and meaning approved) is required. The page's text is copied, and the page or file hashed, so the approved text can't change. Refused (403) for whoever started the revision, changed it or its text since, or sent it for review, and for API keys. Needs controlled_document:approve.",
  middleware: [...onDocument(APPROVE), requireUserSession] as const,
  request: { params: revisionParam, body: jsonBody(approveBody) },
  responses: {
    200: jsonResponse("The document", documentDetailSchema),
    400: errorResponse(SIGNATURE_400),
    403: errorResponse(SIGNATURE_403),
    404: errorResponse("Document or revision not found"),
    409: errorResponse(
      "Not in review, changed meanwhile, or its page or file is gone or private",
    ),
    429: errorResponse("Too many signing attempts"),
  },
});

const retireRoute = createRoute({
  method: "post",
  operationId: "retireControlledDocument",
  path: "/controlled-document/{documentId}/retire",
  tags: TAGS,
  summary: "Retire a controlled document",
  description:
    "Withdraws the revision in force with nothing to replace it. Signed like an approval when the workspace asks for it. Needs controlled_document:approve.",
  middleware: [...onDocument(APPROVE)] as const,
  request: { params: documentIdParam, body: jsonBody(retireBody) },
  responses: {
    200: jsonResponse("The document", documentDetailSchema),
    400: errorResponse(SIGNATURE_400),
    403: errorResponse(SIGNATURE_403),
    404: errorResponse("Document not found"),
    409: errorResponse("Not in force, or an approved revision waits"),
    429: errorResponse("Too many signing attempts"),
  },
});

const assigneesRoute = createRoute({
  method: "put",
  operationId: "setControlledDocumentReaders",
  path: "/controlled-document/{documentId}/readers",
  tags: TAGS,
  summary: "Set who must read a document",
  description:
    "Replaces the list. People added are asked to read the revision in force. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: documentIdParam, body: jsonBody(assigneesBody) },
  responses: detailResponses("update", { 400: "Someone is not a member" }),
});

const acknowledgeRoute = createRoute({
  method: "post",
  operationId: "acknowledgeControlledDocument",
  path: "/controlled-document/{documentId}/acknowledge",
  tags: TAGS,
  summary: "Mark a document as read",
  description:
    "The caller, who is asked to read it, acknowledges the revision in force. Needs controlled_document:read.",
  middleware: [...onDocument(READ)] as const,
  request: { params: documentIdParam, body: jsonBody(acknowledgeBody) },
  responses: detailResponses("read", {
    409: "Not asked to read it, or not the revision in force",
  }),
});

const addLinkRoute = createRoute({
  method: "post",
  operationId: "linkControlledDocument",
  path: "/controlled-document/{documentId}/links",
  tags: TAGS,
  summary: "Link a document to an item, operation or work instruction",
  description: "A repeat changes nothing. Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: documentIdParam, body: jsonBody(linkBody) },
  responses: detailResponses("update"),
});

const removeLinkRoute = createRoute({
  method: "delete",
  operationId: "unlinkControlledDocument",
  path: "/controlled-document/{documentId}/links/{linkId}",
  tags: TAGS,
  summary: "Remove a link",
  description: "Needs controlled_document:update.",
  middleware: [...onDocument(UPDATE)] as const,
  request: { params: linkParam },
  responses: detailResponses("update"),
});

/** The caller; the request's workspace is already checked. */
export async function viewerOf(c: Context): Promise<Viewer> {
  const userId = c.get("userId") as string;
  return {
    userId,
    hiddenProjectIds: await requestHiddenProjectIds(c),
    mayApprove: await hasWorkspacePermission(c, APPROVE),
    guest: await isWorkspaceGuest(userId, c.get("workspaceId")),
    limited: Boolean(c.get("apiKey")?.projectIds?.length),
  };
}

async function detailOf(c: Context, id: string) {
  const document = await findDocument(id);
  if (!document) throw new Error("document vanished");
  const [detail, links] = await Promise.all([
    documentDetail(document, await viewerOf(c)),
    documentLinks(c, document),
  ]);
  return { ...detail, links };
}

/** Signs inside the step's transaction when the workspace asks for it. */
function signer(
  c: Context,
  document: DocumentRow,
  signature: SignatureBody | undefined,
) {
  return (tx: SignatureRequest["tx"], content: Record<string, unknown>) =>
    requireSignature(c, {
      workspaceId: document.workspaceId,
      kind: "controlled_document",
      recordType: CONTROLLED_DOCUMENT_RECORD_TYPE,
      recordId: document.id,
      content,
      signature,
      meanings: ["approved"],
      tx,
    });
}

const controlledDocuments = apiRouter<Variables>()
  .openapi(listRoute, async (c) =>
    c.json(
      {
        documents: await listDocuments(
          c.req.valid("param").workspaceId,
          c.get("userId"),
          c.req.valid("query"),
        ),
      },
      200,
    ),
  )
  .openapi(inForceRoute, async (c) =>
    c.json(
      {
        documents: await documentsInForce(
          c.req.valid("param").workspaceId,
          await viewerOf(c),
          c.req.valid("query"),
        ),
      },
      200,
    ),
  )
  .openapi(createDocumentRoute, async (c) => {
    const document = await createDocument({
      workspaceId: c.req.valid("param").workspaceId,
      userId: c.get("userId"),
      hiddenProjectIds: await requestHiddenProjectIds(c),
      ...c.req.valid("json"),
    });
    const detail = await detailOf(c, document.id);
    return c.json(detail, 200);
  })
  .openapi(copyRoute, async (c) => {
    const copy = await copyDocument(c.get("controlledDocument"), {
      userId: c.get("userId"),
      hiddenProjectIds: await requestHiddenProjectIds(c),
      ...c.req.valid("json"),
    });
    return c.json(await detailOf(c, copy.id), 200);
  })
  .openapi(getRoute, async (c) =>
    c.json(await detailOf(c, c.get("controlledDocument").id), 200),
  )
  .openapi(updateRoute, async (c) => {
    const document = c.get("controlledDocument");
    await updateDocument(document, c.get("userId"), c.req.valid("json"));
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(reviewRoute, async (c) => {
    const document = c.get("controlledDocument");
    await markReviewed(
      document,
      c.get("userId"),
      c.req.valid("json").note ?? null,
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(deleteRouteDef, async (c) => {
    await deleteDocument(c.get("controlledDocument"), c.get("userId"));
    return c.json({ ok: true as const }, 200);
  })
  .openapi(startRevisionRoute, async (c) => {
    const document = c.get("controlledDocument");
    await startRevision(document, c.get("userId"));
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(updateRevisionRoute, async (c) => {
    const document = c.get("controlledDocument");
    await updateRevision(
      document,
      c.req.valid("param").revisionId,
      await viewerOf(c),
      c.req.valid("json"),
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(revisionTextRoute, async (c) =>
    c.json(
      await revisionText(
        c.get("controlledDocument"),
        c.req.valid("param").revisionId,
        await viewerOf(c),
        // On a shared device only what is in force, as its panel shows.
        { inForceOnly: Boolean(c.get("apiKey")?.sharedDevice) },
      ),
      200,
    ),
  )
  .openapi(deleteRevisionRoute, async (c) => {
    const document = c.get("controlledDocument");
    await deleteRevision(
      document,
      c.req.valid("param").revisionId,
      c.get("userId"),
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(submitRoute, async (c) => {
    const document = c.get("controlledDocument");
    await submitRevision(
      document,
      c.req.valid("param").revisionId,
      await viewerOf(c),
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(sendBackRoute, async (c) => {
    const document = c.get("controlledDocument");
    await sendBackRevision(
      document,
      c.req.valid("param").revisionId,
      c.get("userId"),
      c.req.valid("json").note,
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(approveRoute, async (c) => {
    const document = c.get("controlledDocument");
    const body = c.req.valid("json");
    await approveRevision(
      document,
      c.req.valid("param").revisionId,
      await viewerOf(c),
      {
        effectiveFrom: body.effectiveFrom,
        sign: signer(c, document, body.signature),
      },
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(retireRoute, async (c) => {
    const document = c.get("controlledDocument");
    await retireDocument(
      document,
      c.get("userId"),
      signer(c, document, c.req.valid("json").signature),
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(assigneesRoute, async (c) => {
    const document = c.get("controlledDocument");
    await setAssignees(document, c.get("userId"), c.req.valid("json").userIds);
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(acknowledgeRoute, async (c) => {
    const document = c.get("controlledDocument");
    await acknowledge(
      document,
      c.get("userId"),
      c.req.valid("json").revisionId,
    );
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(addLinkRoute, async (c) => {
    const document = c.get("controlledDocument");
    await addLink(document, c.get("userId"), c.req.valid("json"));
    return c.json(await detailOf(c, document.id), 200);
  })
  .openapi(removeLinkRoute, async (c) => {
    const document = c.get("controlledDocument");
    await removeLink(document, c.get("userId"), c.req.valid("param").linkId);
    return c.json(await detailOf(c, document.id), 200);
  });

export default controlledDocuments;
