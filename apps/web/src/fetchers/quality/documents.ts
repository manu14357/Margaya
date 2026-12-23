import { client } from "@margaya/libs";
import type { InferRequestType, InferResponseType } from "hono/client";
import { HttpError } from "@/lib/http-error";

// Controlled documents of the Quality app (controlled_document:*): numbered
// documents with revisions that go draft, in review, approved, effective
// and retired, readers who acknowledge the revision in force, and links to
// items, operations and work instructions.

type Api = (typeof client)["quality"];
// Read on use, so modules that mock @margaya/libs can still import this file.
const api = (): Api => client.quality;
type Ws = Api["workspace"][":workspaceId"]["controlled-documents"];
type Doc = Api["controlled-document"][":documentId"];
type Rev = Doc["revisions"][":revisionId"];

export type DocumentList = InferResponseType<Ws["$get"], 200>;
export type DocumentSummary = DocumentList["documents"][number];
type InForce = Api["workspace"][":workspaceId"]["documents-in-force"];
export type DocumentsInForce = InferResponseType<InForce["$get"], 200>;
export type DocumentInForce = DocumentsInForce["documents"][number];
export type DocumentsInForceQuery = InferRequestType<InForce["$get"]>["query"];
export type DocumentListQuery = InferRequestType<Ws["$get"]>["query"];
export type DocumentDetail = InferResponseType<Doc["$get"], 200>;
export type DocumentRevision = DocumentDetail["revisions"][number];
export type DocumentKind = DocumentSummary["kind"];
export type RevisionStatus = DocumentRevision["status"];
export type CreateDocumentInput = InferRequestType<Ws["$post"]>["json"];
export type UpdateDocumentInput = InferRequestType<Doc["$patch"]>["json"];
export type CopyDocumentInput = InferRequestType<Doc["copy"]["$post"]>["json"];
export type UpdateRevisionInput = InferRequestType<Rev["$patch"]>["json"];
export type ApproveInput = InferRequestType<Rev["approve"]["$post"]>["json"];
export type RetireInput = InferRequestType<Doc["retire"]["$post"]>["json"];
export type DocumentLinkInput = InferRequestType<Doc["links"]["$post"]>["json"];

async function json<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new HttpError(response.status, await response.text());
  }
  return (await response.json()) as T;
}

const doc = () => api()["controlled-document"][":documentId"];
const rev = () => doc().revisions[":revisionId"];

export async function listDocuments(
  workspaceId: string,
  query: DocumentListQuery,
) {
  return json<DocumentList>(
    await api().workspace[":workspaceId"]["controlled-documents"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

/** The documents in force for an item, a method or a work instruction. */
export async function listDocumentsInForce(
  workspaceId: string,
  query: DocumentsInForceQuery,
) {
  return json<DocumentsInForce>(
    await api().workspace[":workspaceId"]["documents-in-force"].$get({
      param: { workspaceId },
      query,
    }),
  );
}

export async function createDocument(
  workspaceId: string,
  body: CreateDocumentInput,
) {
  return json<DocumentDetail>(
    await api().workspace[":workspaceId"]["controlled-documents"].$post({
      param: { workspaceId },
      json: body,
    }),
  );
}

/** A new draft document from this one; answers the copy. */
export async function copyDocument(
  documentId: string,
  body: CopyDocumentInput,
) {
  return json<DocumentDetail>(
    await doc().copy.$post({ param: { documentId }, json: body }),
  );
}

export async function getDocument(documentId: string) {
  return json<DocumentDetail>(await doc().$get({ param: { documentId } }));
}

export async function updateDocument(
  documentId: string,
  body: UpdateDocumentInput,
) {
  return json<DocumentDetail>(
    await doc().$patch({ param: { documentId }, json: body }),
  );
}

export async function deleteDocument(documentId: string) {
  await json<{ ok: true }>(await doc().$delete({ param: { documentId } }));
}

export async function startRevision(documentId: string) {
  return json<DocumentDetail>(
    await doc().revisions.$post({ param: { documentId } }),
  );
}

export async function updateRevision(
  documentId: string,
  revisionId: string,
  body: UpdateRevisionInput,
) {
  return json<DocumentDetail>(
    await rev().$patch({
      param: { documentId, revisionId },
      json: body,
    }),
  );
}

export async function deleteRevision(documentId: string, revisionId: string) {
  return json<DocumentDetail>(
    await rev().$delete({ param: { documentId, revisionId } }),
  );
}

/** The text kept at approval, of a revision whose text is a page. */
export async function getRevisionText(documentId: string, revisionId: string) {
  return json<InferResponseType<Rev["text"]["$get"], 200>>(
    await rev().text.$get({ param: { documentId, revisionId } }),
  );
}

export async function submitRevision(documentId: string, revisionId: string) {
  return json<DocumentDetail>(
    await rev().submit.$post({ param: { documentId, revisionId } }),
  );
}

export async function sendBackRevision(
  documentId: string,
  revisionId: string,
  note: string,
) {
  return json<DocumentDetail>(
    await rev()["send-back"].$post({
      param: { documentId, revisionId },
      json: { note },
    }),
  );
}

export async function approveRevision(
  documentId: string,
  revisionId: string,
  body: ApproveInput,
) {
  return json<DocumentDetail>(
    await rev().approve.$post({
      param: { documentId, revisionId },
      json: body,
    }),
  );
}

/** Records a periodic review of the document in force. */
export async function reviewDocument(documentId: string, note: string | null) {
  return json<DocumentDetail>(
    await doc().review.$post({ param: { documentId }, json: { note } }),
  );
}

export async function retireDocument(documentId: string, body: RetireInput) {
  return json<DocumentDetail>(
    await doc().retire.$post({ param: { documentId }, json: body }),
  );
}

export async function setDocumentReaders(
  documentId: string,
  userIds: string[],
) {
  return json<DocumentDetail>(
    await doc().readers.$put({
      param: { documentId },
      json: { userIds },
    }),
  );
}

export async function acknowledgeDocument(
  documentId: string,
  revisionId: string,
) {
  return json<DocumentDetail>(
    await doc().acknowledge.$post({
      param: { documentId },
      json: { revisionId },
    }),
  );
}

export async function linkDocument(
  documentId: string,
  body: DocumentLinkInput,
) {
  return json<DocumentDetail>(
    await doc().links.$post({ param: { documentId }, json: body }),
  );
}

export async function unlinkDocument(documentId: string, linkId: string) {
  return json<DocumentDetail>(
    await doc().links[":linkId"].$delete({
      param: { documentId, linkId },
    }),
  );
}
