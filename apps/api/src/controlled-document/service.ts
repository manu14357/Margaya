import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import {
  assertSelfApproval,
  auditSelfApproval,
  type SelfApproved,
  selfApproval,
  writeSelfApproval,
} from "../approval-policy/self-approval";
import db from "../database";
import {
  type ControlledDocumentKind,
  controlledDocumentAckTable,
  controlledDocumentAssigneeTable,
  controlledDocumentLinkTable,
  controlledDocumentRevisionTable,
  controlledDocumentTable,
  itemMethodOperationTable,
  itemTable,
  pageTable,
  recordAttachmentTable,
  userTable,
  workInstructionTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { lineageOf } from "../inspection-plan/method-operations";
import { takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { removeRecordData } from "../record-link/service";
import { escapeLikePattern } from "../search/like-pattern";
import { filterAssignableUsers } from "../utils/assert-assignable-user";
import { earliestTime } from "../utils/clock";
import { workspaceToday } from "../utils/timezone";
import { REVISION_UPDATED, wroteRevision } from "./authors";
import {
  type ApprovedBody,
  approvedBody,
  bodyPage,
  fileHash,
  mayReadCopy,
  savePageBody,
} from "./body";
import {
  documentState,
  effectiveDay,
  effectiveRevision,
  isDue,
  mayDelete,
  newRevisionProblem,
  nextRevisionNumber,
  pendingRevision,
  type RevisionAction,
  reviewDueOn,
  transitionProblem,
} from "./rules";
import {
  type ControlledDocumentEvent,
  CONTROLLED_DOCUMENT_EVENTS as EVENTS,
  CONTROLLED_DOCUMENT_RECORD_TYPE as RECORD_TYPE,
} from "./types";

// Controlled documents: one function per step, used by the routes (and so
// by API keys and MCP through them). Every step that moves a revision locks
// the document row first, so two people can't approve or start a revision
// at the same moment. Readers are asked to read each revision that takes
// effect; their acknowledgement belongs to that revision.

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type DocumentRow = typeof controlledDocumentTable.$inferSelect;
type RevisionRow = typeof controlledDocumentRevisionTable.$inferSelect;

export const DOCUMENT_NOT_FOUND = "Controlled document not found";
const bad = (message: string) => new HTTPException(400, { message });
const conflict = (message: string) => new HTTPException(409, { message });
const notFound = (message: string) => new HTTPException(404, { message });

/**
 * Who is asking: their id, the projects hidden from them, and whether they
 * may approve documents (asked for where the approved text is read).
 */
export type Viewer = {
  userId: string;
  hiddenProjectIds: readonly string[];
  mayApprove?: boolean;
  guest?: boolean;
  /** An API key or a shared device limited to some projects. */
  limited?: boolean;
};

export async function findDocument(id: string): Promise<DocumentRow | null> {
  const [row] = await db
    .select()
    .from(controlledDocumentTable)
    .where(eq(controlledDocumentTable.id, id))
    .limit(1);
  return row ?? null;
}

async function lockDocument(tx: Tx, documentId: string) {
  await tx.execute(
    sql`select 1 from ${controlledDocumentTable} where ${controlledDocumentTable.id} = ${documentId} for update`,
  );
}

async function revisionsOf(executor: Tx | typeof db, documentId: string) {
  return executor
    .select()
    .from(controlledDocumentRevisionTable)
    .where(eq(controlledDocumentRevisionTable.documentId, documentId))
    .orderBy(desc(controlledDocumentRevisionTable.revision));
}

async function emit(
  name: (typeof EVENTS)[keyof typeof EVENTS],
  document: Pick<DocumentRow, "id" | "workspaceId" | "number">,
  userId: string | null,
  extra: Partial<ControlledDocumentEvent> = {},
) {
  await publishEvent(name, {
    workspaceId: document.workspaceId,
    userId,
    documentId: document.id,
    number: document.number,
    ...extra,
  } satisfies ControlledDocumentEvent);
}

function history(
  tx: Tx,
  document: Pick<DocumentRow, "id" | "workspaceId">,
  actorId: string | null,
  action: string,
  changes: Record<string, unknown> | null = null,
) {
  return recordEvent(tx, {
    workspaceId: document.workspaceId,
    recordType: RECORD_TYPE,
    recordId: document.id,
    action,
    actorId,
    changes,
  });
}

async function assertMembers(workspaceId: string, ids: readonly string[]) {
  const unique = [...new Set(ids)];
  const members = await filterAssignableUsers(unique, workspaceId);
  const missing = unique.find((id) => !members.has(id));
  if (missing) throw bad("A person named is not a member of this workspace");
}

/** A body page must be one every reader of its project can open. */
async function assertPage(workspaceId: string, pageId: string, viewer: Viewer) {
  const page = await bodyPage(db, workspaceId, pageId, viewer);
  if (!page) throw notFound("Page not found");
  if (page.isPrivate) {
    throw bad(
      "bodyPageId: a private page can't be the text of a controlled document",
    );
  }
}

/** A body file must be one of this document's own record files. */
async function assertFile(document: DocumentRow, fileId: string) {
  const [file] = await db
    .select({ id: recordAttachmentTable.id })
    .from(recordAttachmentTable)
    .where(
      and(
        eq(recordAttachmentTable.id, fileId),
        eq(recordAttachmentTable.workspaceId, document.workspaceId),
        eq(recordAttachmentTable.recordType, RECORD_TYPE),
        eq(recordAttachmentTable.recordId, document.id),
      ),
    )
    .limit(1);
  if (!file) throw notFound("File not found on this document");
}

// --- reading -----------------------------------------------------------------

type Person = { id: string; name: string } | null;

async function peopleByIds(ids: readonly (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (wanted.length === 0)
    return new Map<string, { id: string; name: string }>();
  const rows = await db
    .select({ id: userTable.id, name: userTable.name })
    .from(userTable)
    .where(inArray(userTable.id, wanted));
  return new Map(rows.map((row) => [row.id, row]));
}

export type ListQuery = {
  q?: string;
  kind?: ControlledDocumentKind;
  state?: "draft" | "effective" | "retired" | "in_review" | "review_due";
  toRead?: "true" | "false";
  itemId?: string;
  operationId?: string;
  workInstructionId?: string;
};

const LIST_MAX = 500;

export async function listDocuments(
  workspaceId: string,
  userId: string,
  query: ListQuery,
) {
  const where: SQL[] = [eq(controlledDocumentTable.workspaceId, workspaceId)];
  const text = query.q?.trim();
  if (text) {
    const pattern = `%${escapeLikePattern(text)}%`;
    const match = or(
      ilike(controlledDocumentTable.number, pattern),
      ilike(controlledDocumentTable.title, pattern),
    );
    if (match) where.push(match);
  }
  if (query.kind) where.push(eq(controlledDocumentTable.kind, query.kind));
  const linked =
    (query.itemId && eq(controlledDocumentLinkTable.itemId, query.itemId)) ||
    (query.operationId &&
      // The same operation in any version of the method.
      sql`${controlledDocumentLinkTable.operationId} in (select ${itemMethodOperationTable.id} from ${itemMethodOperationTable} where ${itemMethodOperationTable.lineageId} = ${lineageOf(query.operationId)} and ${itemMethodOperationTable.workspaceId} = ${workspaceId})`) ||
    (query.workInstructionId &&
      eq(
        controlledDocumentLinkTable.workInstructionId,
        query.workInstructionId,
      ));
  if (linked) {
    where.push(
      sql`exists (select 1 from ${controlledDocumentLinkTable} where ${controlledDocumentLinkTable.documentId} = ${controlledDocumentTable.id} and ${linked})`,
    );
  }
  const documents = await db
    .select()
    .from(controlledDocumentTable)
    .where(and(...where))
    .orderBy(asc(controlledDocumentTable.number))
    .limit(LIST_MAX);
  const rows = await summarize(workspaceId, userId, documents);
  return rows.filter((row) => {
    if (query.toRead === "true" && !row.mustRead) return false;
    if (!query.state) return true;
    if (query.state === "in_review") return row.pending?.status === "in_review";
    if (query.state === "review_due") return row.review.due;
    return row.state === query.state;
  });
}

async function summarize(
  workspaceId: string,
  userId: string,
  documents: readonly DocumentRow[],
) {
  if (documents.length === 0) return [];
  const ids = documents.map((row) => row.id);
  const [revisions, assignees, acks] = await Promise.all([
    db
      .select()
      .from(controlledDocumentRevisionTable)
      .where(inArray(controlledDocumentRevisionTable.documentId, ids))
      .orderBy(desc(controlledDocumentRevisionTable.revision)),
    db
      .select({
        documentId: controlledDocumentAssigneeTable.documentId,
        userId: controlledDocumentAssigneeTable.userId,
      })
      .from(controlledDocumentAssigneeTable)
      .where(inArray(controlledDocumentAssigneeTable.documentId, ids)),
    db
      .select({
        revisionId: controlledDocumentAckTable.revisionId,
        userId: controlledDocumentAckTable.userId,
      })
      .from(controlledDocumentAckTable)
      .innerJoin(
        controlledDocumentRevisionTable,
        eq(
          controlledDocumentRevisionTable.id,
          controlledDocumentAckTable.revisionId,
        ),
      )
      .where(
        and(
          eq(controlledDocumentAckTable.workspaceId, workspaceId),
          inArray(controlledDocumentRevisionTable.documentId, ids),
          eq(controlledDocumentRevisionTable.status, "effective"),
        ),
      ),
  ]);
  const [people, today] = await Promise.all([
    peopleByIds(documents.flatMap((row) => [row.ownerId, row.lastReviewedBy])),
    workspaceToday(workspaceId),
  ]);
  const ackSet = new Set(acks.map((row) => `${row.revisionId}|${row.userId}`));
  return documents.map((document) => {
    const own = revisions.filter((row) => row.documentId === document.id);
    const effective = effectiveRevision(own);
    const pending = pendingRevision(own);
    const readers = assignees.filter((row) => row.documentId === document.id);
    const acknowledged = effective
      ? readers.filter((row) => ackSet.has(`${effective.id}|${row.userId}`))
          .length
      : 0;
    const assigned = readers.some((row) => row.userId === userId);
    const state = documentState(own);
    const dueOn =
      state === "effective"
        ? reviewDueOn(
            document.reviewIntervalMonths,
            effective?.effectiveAt ?? null,
            document.lastReviewedAt,
          )
        : null;
    return {
      id: document.id,
      number: document.number,
      title: document.title,
      kind: document.kind,
      owner: (document.ownerId && people.get(document.ownerId)) || null,
      state,
      review: {
        intervalMonths: document.reviewIntervalMonths,
        lastReviewedAt: document.lastReviewedAt,
        lastReviewedBy:
          (document.lastReviewedBy && people.get(document.lastReviewedBy)) ||
          null,
        dueOn,
        due: dueOn !== null && dueOn <= today,
      },
      effective: effective
        ? {
            revisionId: effective.id,
            revision: effective.revision,
            effectiveFrom: effective.effectiveFrom,
          }
        : null,
      pending: pending
        ? {
            revisionId: pending.id,
            revision: pending.revision,
            status: pending.status,
            effectiveFrom: pending.effectiveFrom,
          }
        : null,
      readers: { assigned: readers.length, acknowledged },
      mustRead: Boolean(
        effective && assigned && !ackSet.has(`${effective.id}|${userId}`),
      ),
      updatedAt: document.updatedAt,
    };
  });
}

/** The document page: header, revisions and readers; its links: links.ts. */
export async function documentDetail(document: DocumentRow, viewer: Viewer) {
  const [summary] = await summarize(document.workspaceId, viewer.userId, [
    document,
  ]);
  if (!summary) throw new Error(`Document ${document.id} did not summarize`);
  const revisions = await revisionsOf(db, document.id);
  const effective = effectiveRevision(revisions);
  const pending = pendingRevision(revisions);
  const [assignees, acks, own] = await Promise.all([
    db
      .select({ userId: controlledDocumentAssigneeTable.userId })
      .from(controlledDocumentAssigneeTable)
      .where(eq(controlledDocumentAssigneeTable.documentId, document.id)),
    effective
      ? db
          .select({
            userId: controlledDocumentAckTable.userId,
            userName: controlledDocumentAckTable.userName,
            acknowledgedAt: controlledDocumentAckTable.acknowledgedAt,
          })
          .from(controlledDocumentAckTable)
          .where(eq(controlledDocumentAckTable.revisionId, effective.id))
      : Promise.resolve([]),
    // Only a revision still to be approved needs the question answered.
    pending
      ? wroteRevision(db, pending, viewer.userId)
      : Promise.resolve(false),
  ]);
  const selfAnswer = own
    ? await selfApproval(db, {
        workspaceId: document.workspaceId,
        userId: viewer.userId,
        ...APPROVE_DOCUMENTS,
      })
    : null;
  const pageIds = revisions.flatMap((row) => row.bodyPageId ?? []);
  const fileIds = revisions.flatMap((row) => row.bodyFileId ?? []);
  const [pages, files] = await Promise.all([
    pageIds.length
      ? db
          .select({
            id: pageTable.id,
            title: pageTable.title,
            projectId: pageTable.projectId,
            access: pageTable.access,
            ownerId: pageTable.ownerId,
            deletedAt: pageTable.deletedAt,
          })
          .from(pageTable)
          .where(inArray(pageTable.id, pageIds))
      : Promise.resolve([]),
    fileIds.length
      ? db
          .select({
            id: recordAttachmentTable.id,
            fileName: recordAttachmentTable.fileName,
          })
          .from(recordAttachmentTable)
          .where(inArray(recordAttachmentTable.id, fileIds))
      : Promise.resolve([]),
  ]);
  const hidden = new Set(viewer.hiddenProjectIds);
  const pageById = new Map(pages.map((row) => [row.id, row]));
  const fileById = new Map(files.map((row) => [row.id, row]));
  const people = await peopleByIds([
    ...assignees.map((row) => row.userId),
    ...revisions.flatMap((row) => [
      row.submittedBy,
      row.approvedBy,
      row.retiredBy,
    ]),
  ]);
  const person = (id: string | null): Person => (id && people.get(id)) || null;
  const ackBy = new Map(acks.map((row) => [row.userId, row.acknowledgedAt]));
  const asked = new Set(assignees.map((row) => row.userId));
  const body = (row: RevisionRow) => {
    if (row.bodyMarkdown !== null) {
      const visible = mayReadCopy(row, viewer);
      return {
        kind: "page" as const,
        id: row.bodyPageId,
        name: visible ? row.bodyTitle || "" : null,
        projectId: visible ? row.bodyProjectId : null,
        copied: true,
      };
    }
    if (row.bodyPageId) {
      const page = pageById.get(row.bodyPageId);
      // A page the viewer can't see keeps its title to itself.
      const visible =
        page &&
        !page.deletedAt &&
        (page.access === "public" || page.ownerId === viewer.userId) &&
        !(page.projectId && hidden.has(page.projectId));
      return {
        kind: "page" as const,
        id: row.bodyPageId,
        name: visible ? page.title || null : null,
        projectId: visible ? (page.projectId ?? null) : null,
        copied: false,
      };
    }
    if (row.bodyFileId) {
      return {
        kind: "file" as const,
        id: row.bodyFileId,
        name: fileById.get(row.bodyFileId)?.fileName ?? null,
        projectId: null,
        copied: false,
      };
    }
    return null;
  };
  return {
    ...summary,
    revisions: revisions.map((row) => ({
      id: row.id,
      revision: row.revision,
      status: row.status,
      changeSummary: row.changeSummary,
      body: body(row),
      effectiveFrom: row.effectiveFrom,
      own: own && row.id === pending?.id,
      selfApproval: row.id === pending?.id ? selfAnswer : null,
      submittedBy: person(row.submittedBy),
      submittedAt: row.submittedAt,
      reviewNote: row.reviewNote,
      approvedBy: person(row.approvedBy),
      approvedAt: row.approvedAt,
      effectiveAt: row.effectiveAt,
      retiredAt: row.retiredAt,
      retiredBy: person(row.retiredBy),
      createdAt: row.createdAt,
    })),
    assignees: assignees
      .map((row) => ({
        id: row.userId,
        name: people.get(row.userId)?.name ?? "",
        acknowledgedAt: ackBy.get(row.userId) ?? null,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    // Who read it and is not asked any more, also when their account is gone.
    formerReaders: acks
      .filter((row) => !row.userId || !asked.has(row.userId))
      .map((row) => ({
        name: row.userName,
        acknowledgedAt: row.acknowledgedAt,
      }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    mayDelete: mayDelete(revisions),
  };
}

// --- the document --------------------------------------------------------------

export async function createDocument(input: {
  workspaceId: string;
  userId: string;
  hiddenProjectIds: readonly string[];
  title: string;
  kind?: ControlledDocumentKind;
  ownerId?: string | null;
  changeSummary?: string | null;
  bodyPageId?: string | null;
  reviewIntervalMonths?: number | null;
  /** The document this one is a copy of, named in the history. */
  copiedFrom?: Pick<DocumentRow, "id" | "number">;
}) {
  const ownerId = input.ownerId === undefined ? input.userId : input.ownerId;
  if (ownerId) await assertMembers(input.workspaceId, [ownerId]);
  if (input.bodyPageId) {
    await assertPage(input.workspaceId, input.bodyPageId, input);
  }
  const document = await db.transaction(async (tx) => {
    const number = await takeNextNumber(tx, {
      workspaceId: input.workspaceId,
      sequenceKey: RECORD_TYPE,
    });
    const [row] = await tx
      .insert(controlledDocumentTable)
      .values({
        workspaceId: input.workspaceId,
        number,
        title: input.title.trim(),
        kind: input.kind ?? "procedure",
        ownerId,
        reviewIntervalMonths: input.reviewIntervalMonths ?? null,
        createdBy: input.userId,
      })
      .returning();
    if (!row) throw new Error("controlled document insert returned nothing");
    await tx.insert(controlledDocumentRevisionTable).values({
      workspaceId: input.workspaceId,
      documentId: row.id,
      revision: 1,
      changeSummary: input.changeSummary?.trim() || null,
      bodyPageId: input.bodyPageId ?? null,
      createdBy: input.userId,
      createdAt: earliestTime(),
    });
    await history(
      tx,
      row,
      input.userId,
      input.copiedFrom ? "copied" : "created",
      input.copiedFrom
        ? { fromId: input.copiedFrom.id, fromNumber: input.copiedFrom.number }
        : null,
    );
    return row;
  });
  await emit(EVENTS.created, document, input.userId, {
    revision: 1,
    status: "draft",
  });
  return document;
}

/** "{title} (copy)", cut to fit the 200-character title. */
export function copyTitle(title: string) {
  const suffix = " (copy)";
  return `${title.slice(0, 200 - suffix.length)}${suffix}`;
}

/**
 * A new document from another: same kind and review interval, the caller as
 * owner, revision 1 a draft. Its text is the given page, else the newest
 * revision's page when the caller may read it. A file body is one of the
 * source's own record files, so it never carries over.
 */
export async function copyDocument(
  source: DocumentRow,
  input: {
    userId: string;
    hiddenProjectIds: readonly string[];
    title?: string;
    bodyPageId?: string | null;
  },
) {
  let bodyPageId = input.bodyPageId;
  if (bodyPageId === undefined) {
    const [newest] = await revisionsOf(db, source.id);
    const pageId = newest?.bodyPageId ?? null;
    const page = pageId
      ? await bodyPage(db, source.workspaceId, pageId, input)
      : null;
    bodyPageId = page && !page.isPrivate ? pageId : null;
  }
  return createDocument({
    workspaceId: source.workspaceId,
    userId: input.userId,
    hiddenProjectIds: input.hiddenProjectIds,
    title: input.title?.trim() || copyTitle(source.title),
    kind: source.kind,
    ownerId: input.userId,
    bodyPageId,
    reviewIntervalMonths: source.reviewIntervalMonths,
    copiedFrom: source,
  });
}

export async function updateDocument(
  document: DocumentRow,
  userId: string,
  patch: {
    title?: string;
    kind?: ControlledDocumentKind;
    ownerId?: string | null;
    reviewIntervalMonths?: number | null;
  },
) {
  if (patch.ownerId) await assertMembers(document.workspaceId, [patch.ownerId]);
  const values: Partial<DocumentRow> = {};
  const changes: Record<string, unknown> = {};
  if (patch.title !== undefined && patch.title.trim() !== document.title) {
    values.title = patch.title.trim();
    changes.title = { from: document.title, to: values.title };
  }
  if (patch.kind !== undefined && patch.kind !== document.kind) {
    values.kind = patch.kind;
    changes.kind = { from: document.kind, to: patch.kind };
  }
  if (patch.ownerId !== undefined && patch.ownerId !== document.ownerId) {
    values.ownerId = patch.ownerId;
    changes.ownerId = { from: document.ownerId, to: patch.ownerId };
  }
  if (
    patch.reviewIntervalMonths !== undefined &&
    patch.reviewIntervalMonths !== document.reviewIntervalMonths
  ) {
    values.reviewIntervalMonths = patch.reviewIntervalMonths;
    changes.reviewIntervalMonths = {
      from: document.reviewIntervalMonths,
      to: patch.reviewIntervalMonths,
    };
  }
  if (Object.keys(values).length === 0) return;
  await db.transaction(async (tx) => {
    await tx
      .update(controlledDocumentTable)
      .set(values)
      .where(eq(controlledDocumentTable.id, document.id));
    await history(tx, document, userId, "updated", changes);
  });
  await emit(EVENTS.updated, document, userId, {
    changed: Object.keys(changes),
  });
}

/**
 * The periodic review: someone confirms the revision in force is still
 * right, which starts the next interval. Only a document in force.
 */
export async function markReviewed(
  document: DocumentRow,
  userId: string,
  note: string | null,
) {
  await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revisions = await revisionsOf(tx, document.id);
    if (documentState(revisions) !== "effective") {
      throw new HTTPException(409, {
        message: "Only a document in force can be reviewed",
      });
    }
    await tx
      .update(controlledDocumentTable)
      .set({ lastReviewedAt: new Date(), lastReviewedBy: userId })
      .where(eq(controlledDocumentTable.id, document.id));
    await history(tx, document, userId, "periodic_review", {
      revision: effectiveRevision(revisions)?.revision ?? null,
      note: note?.trim() || null,
    });
  });
  await emit(EVENTS.updated, document, userId, { changed: ["review"] });
}

/** Only a document that was never approved: later ones are evidence. */
export async function deleteDocument(document: DocumentRow, userId: string) {
  await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    if (!mayDelete(await revisionsOf(tx, document.id))) {
      throw conflict(
        "A document that was approved can't be deleted. Retire it instead.",
      );
    }
    await removeRecordData(tx, {
      workspaceId: document.workspaceId,
      recordType: RECORD_TYPE,
      recordId: document.id,
    });
    await tx
      .delete(controlledDocumentTable)
      .where(eq(controlledDocumentTable.id, document.id));
  });
  await emit(EVENTS.deleted, document, userId);
}

// --- revisions -----------------------------------------------------------------

async function revisionOf(
  tx: Pick<Tx, "select">,
  document: DocumentRow,
  revisionId: string,
) {
  const [row] = await tx
    .select()
    .from(controlledDocumentRevisionTable)
    .where(
      and(
        eq(controlledDocumentRevisionTable.id, revisionId),
        eq(controlledDocumentRevisionTable.documentId, document.id),
      ),
    )
    .limit(1);
  if (!row) throw notFound("Revision not found");
  return row;
}

function assertStep(row: RevisionRow, action: RevisionAction) {
  const problem = transitionProblem(row.status, action);
  if (problem) throw conflict(problem);
}

/** The text a revision was approved with, for people who may see it. */
export async function revisionText(
  document: DocumentRow,
  revisionId: string,
  viewer: Viewer,
  { inForceOnly = false }: { inForceOnly?: boolean } = {},
) {
  const row = await revisionOf(db, document, revisionId);
  if (
    row.bodyMarkdown === null ||
    !mayReadCopy(row, viewer) ||
    (inForceOnly && row.status !== "effective")
  ) {
    throw notFound("This revision has no approved text you can read");
  }
  return {
    title: row.bodyTitle ?? "",
    markdown: row.bodyMarkdown,
    hash: row.bodyHash ?? "",
  };
}

/** A new draft revision, starting from the newest revision's body. */
export async function startRevision(document: DocumentRow, userId: string) {
  const created = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revisions = await revisionsOf(tx, document.id);
    const problem = newRevisionProblem(revisions);
    if (problem) throw conflict(problem);
    const newest = revisions[0];
    const revision = nextRevisionNumber(revisions);
    const [row] = await tx
      .insert(controlledDocumentRevisionTable)
      .values({
        workspaceId: document.workspaceId,
        documentId: document.id,
        revision,
        bodyPageId: newest?.bodyPageId ?? null,
        bodyFileId: newest?.bodyFileId ?? null,
        createdBy: userId,
        createdAt: earliestTime(),
      })
      .returning();
    await history(tx, document, userId, "revision_started", { revision });
    return row;
  });
  await emit(EVENTS.revisionChanged, document, userId, {
    revisionId: created?.id ?? null,
    revision: created?.revision ?? null,
    status: "draft",
  });
}

export async function updateRevision(
  document: DocumentRow,
  revisionId: string,
  viewer: Viewer,
  patch: {
    changeSummary?: string | null;
    bodyPageId?: string | null;
    bodyFileId?: string | null;
  },
) {
  if (patch.bodyPageId) {
    await assertPage(document.workspaceId, patch.bodyPageId, viewer);
  }
  if (patch.bodyFileId) await assertFile(document, patch.bodyFileId);
  const row = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revision = await revisionOf(tx, document, revisionId);
    assertStep(revision, "edit");
    const values: Partial<
      Pick<RevisionRow, "changeSummary" | "bodyPageId" | "bodyFileId">
    > = {};
    if (patch.changeSummary !== undefined) {
      values.changeSummary = patch.changeSummary?.trim() || null;
    }
    // A body is a page or a file: naming one clears the other.
    if (patch.bodyPageId !== undefined) {
      values.bodyPageId = patch.bodyPageId;
      if (patch.bodyPageId) values.bodyFileId = null;
    }
    if (patch.bodyFileId !== undefined) {
      values.bodyFileId = patch.bodyFileId;
      if (patch.bodyFileId) values.bodyPageId = null;
    }
    const changed = (Object.keys(values) as (keyof typeof values)[]).filter(
      (field) => values[field] !== revision[field],
    );
    if (changed.length === 0) return null;
    await tx
      .update(controlledDocumentRevisionTable)
      .set(values)
      .where(eq(controlledDocumentRevisionTable.id, revision.id));
    // Says who may not approve it (authors.ts); never the text itself.
    await history(tx, document, viewer.userId, REVISION_UPDATED, {
      revision: revision.revision,
      revisionId: revision.id,
      changed,
    });
    return revision;
  });
  if (!row) return;
  await emit(EVENTS.revisionChanged, document, viewer.userId, {
    revisionId: row.id,
    revision: row.revision,
    status: row.status,
  });
}

export async function deleteRevision(
  document: DocumentRow,
  revisionId: string,
  userId: string,
) {
  const row = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revision = await revisionOf(tx, document, revisionId);
    assertStep(revision, "delete");
    const revisions = await revisionsOf(tx, document.id);
    if (revisions.length === 1) {
      throw conflict(
        "A document keeps at least one revision. Delete the document instead.",
      );
    }
    await tx
      .delete(controlledDocumentRevisionTable)
      .where(eq(controlledDocumentRevisionTable.id, revision.id));
    await history(tx, document, userId, "revision_deleted", {
      revision: revision.revision,
    });
    return revision;
  });
  await emit(EVENTS.revisionChanged, document, userId, {
    revisionId: row.id,
    revision: row.revision,
    status: "deleted",
  });
}

export async function submitRevision(
  document: DocumentRow,
  revisionId: string,
  viewer: Viewer,
) {
  const { userId } = viewer;
  const row = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revision = await revisionOf(tx, document, revisionId);
    assertStep(revision, "submit");
    if (!revision.bodyPageId && !revision.bodyFileId) {
      throw conflict("Choose a page or a file as the body first");
    }
    if (revision.bodyPageId) {
      // It may have been deleted or made private since it was chosen.
      await assertPage(document.workspaceId, revision.bodyPageId, viewer);
    }
    await tx
      .update(controlledDocumentRevisionTable)
      .set({
        status: "in_review",
        submittedBy: userId,
        submittedAt: new Date(),
      })
      .where(eq(controlledDocumentRevisionTable.id, revision.id));
    await history(tx, document, userId, "revision_submitted", {
      revision: revision.revision,
    });
    return revision;
  });
  await emit(EVENTS.submitted, document, userId, {
    revisionId: row.id,
    revision: row.revision,
    status: "in_review",
  });
}

export async function sendBackRevision(
  document: DocumentRow,
  revisionId: string,
  userId: string,
  note: string,
) {
  const row = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revision = await revisionOf(tx, document, revisionId);
    assertStep(revision, "send_back");
    await tx
      .update(controlledDocumentRevisionTable)
      .set({ status: "draft", reviewNote: note.trim() })
      .where(eq(controlledDocumentRevisionTable.id, revision.id));
    // The note is the reviewer's text: it stays on the revision, not here.
    await history(tx, document, userId, "revision_sent_back", {
      revision: revision.revision,
    });
    return revision;
  });
  await emit(EVENTS.sentBack, document, userId, {
    revisionId: row.id,
    revision: row.revision,
    status: "draft",
  });
}

export const SELF_APPROVAL_MESSAGE =
  "Ask someone else: you can't approve a revision you started, changed or sent for review.";

const APPROVE_DOCUMENTS = {
  needed: { controlled_document: ["approve"] },
  signatureKind: "controlled_document",
} as const;

const approvedAlone = (document: DocumentRow): SelfApproved => ({
  workspaceId: document.workspaceId,
  recordType: RECORD_TYPE,
  recordId: document.id,
  label: document.number,
});

/**
 * What a signature covers: the revision as it is approved, with the hash of
 * its text, so a change of the page or the file would show.
 */
export function signedContent(
  document: DocumentRow,
  revision: Omit<RevisionRow, keyof ApprovedBody>,
  bodyHash: string | null,
) {
  return {
    documentId: document.id,
    number: document.number,
    title: document.title,
    revision: revision.revision,
    changeSummary: revision.changeSummary,
    bodyPageId: revision.bodyPageId,
    bodyFileId: revision.bodyFileId,
    bodyHash,
  };
}

/**
 * Approves a revision in review. From its effective day (today by default)
 * it is in force and retires the revision before it. `sign` records the
 * e-signature inside the same transaction when the workspace asks for one.
 * The page's text is copied in that transaction too.
 */
export async function approveRevision(
  document: DocumentRow,
  revisionId: string,
  viewer: Viewer,
  input: {
    effectiveFrom?: string | null;
    sign: (tx: Tx, content: Record<string, unknown>) => Promise<unknown>;
  },
) {
  const { userId } = viewer;
  const today = await workspaceToday(document.workspaceId);
  const day = effectiveDay(input.effectiveFrom, today);
  if ("problem" in day) throw bad(day.problem);
  // Outside the transaction: a large file takes a while to read.
  const before = await revisionOf(db, document, revisionId);
  assertStep(before, "approve");
  const mayAlone = {
    workspaceId: document.workspaceId,
    userId,
    ...APPROVE_DOCUMENTS,
    refusal: SELF_APPROVAL_MESSAGE,
  };
  if (await wroteRevision(db, before, userId)) {
    await assertSelfApproval(db, mayAlone);
  }
  await savePageBody(before.bodyPageId);
  const hash = before.bodyFileId ? await fileHash(db, before.bodyFileId) : null;
  const outcome = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revision = await revisionOf(tx, document, revisionId);
    assertStep(revision, "approve");
    const alone = await wroteRevision(tx, revision, userId);
    if (alone) {
      await assertSelfApproval(tx, mayAlone);
      await writeSelfApproval(tx, approvedAlone(document), userId);
    }
    if (revision.bodyFileId !== before.bodyFileId) {
      throw conflict("The revision changed. Open it again.");
    }
    const body = await approvedBody(tx, revision, viewer, hash);
    await input.sign(tx, signedContent(document, revision, body.bodyHash));
    await tx
      .update(controlledDocumentRevisionTable)
      .set({
        status: "approved",
        approvedBy: userId,
        approvedAt: new Date(),
        effectiveFrom: day.day,
        ...body,
      })
      .where(eq(controlledDocumentRevisionTable.id, revision.id));
    await history(tx, document, userId, "revision_approved", {
      revision: revision.revision,
      effectiveFrom: day.day,
    });
    const promoted =
      day.day <= today ? await promote(tx, document, revision, userId) : null;
    return { revision, promoted, alone };
  });
  if (outcome.alone) await auditSelfApproval(approvedAlone(document), userId);
  await emit(EVENTS.approved, document, userId, {
    revisionId: outcome.revision.id,
    revision: outcome.revision.revision,
    status: outcome.promoted ? "effective" : "approved",
  });
  if (outcome.promoted)
    await announceEffective(document, outcome.promoted, userId);
}

type Promoted = {
  revisionId: string;
  revision: number;
  retired: number | null;
};

/** Puts an approved revision in force and retires the one before. */
async function promote(
  tx: Tx,
  document: Pick<DocumentRow, "id" | "workspaceId">,
  revision: Pick<RevisionRow, "id" | "revision">,
  actorId: string | null,
): Promise<Promoted> {
  const [previous] = await tx
    .update(controlledDocumentRevisionTable)
    .set({ status: "retired", retiredAt: new Date(), retiredBy: actorId })
    .where(
      and(
        eq(controlledDocumentRevisionTable.documentId, document.id),
        eq(controlledDocumentRevisionTable.status, "effective"),
      ),
    )
    .returning({ revision: controlledDocumentRevisionTable.revision });
  await tx
    .update(controlledDocumentRevisionTable)
    .set({ status: "effective", effectiveAt: new Date() })
    .where(eq(controlledDocumentRevisionTable.id, revision.id));
  await tx
    .update(controlledDocumentTable)
    .set({ updatedAt: new Date() })
    .where(eq(controlledDocumentTable.id, document.id));
  await history(tx, document, actorId, "revision_effective", {
    revision: revision.revision,
    ...(previous ? { retired: previous.revision } : {}),
  });
  return {
    revisionId: revision.id,
    revision: revision.revision,
    retired: previous?.revision ?? null,
  };
}

async function announceEffective(
  document: Pick<DocumentRow, "id" | "workspaceId" | "number">,
  promoted: Promoted,
  userId: string | null,
) {
  await emit(EVENTS.effective, document, userId, {
    revisionId: promoted.revisionId,
    revision: promoted.revision,
    status: "effective",
  });
}

/** Withdraws the revision in force; nothing replaces it. */
export async function retireDocument(
  document: DocumentRow,
  userId: string,
  sign: (tx: Tx, content: Record<string, unknown>) => Promise<unknown>,
) {
  const retired = await db.transaction(async (tx) => {
    await lockDocument(tx, document.id);
    const revisions = await revisionsOf(tx, document.id);
    const effective = effectiveRevision(revisions);
    if (!effective) throw conflict("Only a document in force is retired");
    if (pendingRevision(revisions)?.status === "approved") {
      throw conflict(
        "An approved revision waits to take effect. Delete it or let it take effect first.",
      );
    }
    await sign(tx, {
      ...signedContent(document, effective, effective.bodyHash),
      retire: true,
    });
    await tx
      .update(controlledDocumentRevisionTable)
      .set({ status: "retired", retiredAt: new Date(), retiredBy: userId })
      .where(eq(controlledDocumentRevisionTable.id, effective.id));
    await history(tx, document, userId, "retired", {
      revision: effective.revision,
    });
    return effective;
  });
  await emit(EVENTS.retired, document, userId, {
    revisionId: retired.id,
    revision: retired.revision,
    status: "retired",
  });
}

/**
 * The hourly job: approved revisions whose effective day has come, in each
 * workspace's own calendar. Returns how many took effect.
 */
export async function promoteDueRevisions(now = new Date()): Promise<number> {
  const candidates = await db
    .select({
      id: controlledDocumentRevisionTable.id,
      documentId: controlledDocumentRevisionTable.documentId,
      workspaceId: controlledDocumentRevisionTable.workspaceId,
      revision: controlledDocumentRevisionTable.revision,
      status: controlledDocumentRevisionTable.status,
      effectiveFrom: controlledDocumentRevisionTable.effectiveFrom,
    })
    .from(controlledDocumentRevisionTable)
    .where(
      and(
        eq(controlledDocumentRevisionTable.status, "approved"),
        // A day of slack either side: each workspace's own today decides.
        sql`${controlledDocumentRevisionTable.effectiveFrom} <= (now() + interval '1 day')::date`,
      ),
    )
    .limit(500);
  let count = 0;
  const todays = new Map<string, string>();
  for (const candidate of candidates) {
    let today = todays.get(candidate.workspaceId);
    if (!today) {
      today = await workspaceToday(candidate.workspaceId, db, now);
      todays.set(candidate.workspaceId, today);
    }
    if (!isDue(candidate, today)) continue;
    const document = await findDocument(candidate.documentId);
    if (!document) continue;
    const promoted = await db.transaction(async (tx) => {
      await lockDocument(tx, document.id);
      const [still] = await tx
        .select({ status: controlledDocumentRevisionTable.status })
        .from(controlledDocumentRevisionTable)
        .where(eq(controlledDocumentRevisionTable.id, candidate.id))
        .limit(1);
      if (still?.status !== "approved") return null;
      return promote(tx, document, candidate, null);
    });
    if (promoted) {
      count += 1;
      await announceEffective(document, promoted, null);
    }
  }
  return count;
}

// --- readers -------------------------------------------------------------------

/** Replaces the people who must read the document. */
export async function setAssignees(
  document: DocumentRow,
  userId: string,
  userIds: readonly string[],
) {
  const wanted = [...new Set(userIds)];
  await assertMembers(document.workspaceId, wanted);
  const added = await db.transaction(async (tx) => {
    const current = await tx
      .select({ userId: controlledDocumentAssigneeTable.userId })
      .from(controlledDocumentAssigneeTable)
      .where(eq(controlledDocumentAssigneeTable.documentId, document.id));
    const had = new Set(current.map((row) => row.userId));
    const toAdd = wanted.filter((id) => !had.has(id));
    const toRemove = [...had].filter((id) => !wanted.includes(id));
    if (toRemove.length > 0) {
      await tx
        .delete(controlledDocumentAssigneeTable)
        .where(
          and(
            eq(controlledDocumentAssigneeTable.documentId, document.id),
            inArray(controlledDocumentAssigneeTable.userId, toRemove),
          ),
        );
    }
    if (toAdd.length > 0) {
      await tx.insert(controlledDocumentAssigneeTable).values(
        toAdd.map((id) => ({
          documentId: document.id,
          workspaceId: document.workspaceId,
          userId: id,
          createdBy: userId,
        })),
      );
    }
    if (toAdd.length + toRemove.length > 0) {
      await history(tx, document, userId, "readers_changed", {
        added: toAdd.length,
        removed: toRemove.length,
      });
    }
    return toAdd;
  });
  await emit(EVENTS.updated, document, userId, {
    changed: ["readers"],
    addedUserIds: added,
  });
}

/** The caller says they read the revision in force. Repeats change nothing. */
export async function acknowledge(
  document: DocumentRow,
  userId: string,
  revisionId: string,
) {
  const [assigned] = await db
    .select({ userId: controlledDocumentAssigneeTable.userId })
    .from(controlledDocumentAssigneeTable)
    .where(
      and(
        eq(controlledDocumentAssigneeTable.documentId, document.id),
        eq(controlledDocumentAssigneeTable.userId, userId),
      ),
    )
    .limit(1);
  if (!assigned) throw conflict("You are not asked to read this document");
  const revisions = await revisionsOf(db, document.id);
  const effective = effectiveRevision(revisions);
  if (!effective || effective.id !== revisionId) {
    throw conflict("Only the revision in force is acknowledged");
  }
  const reader = (await peopleByIds([userId])).get(userId);
  const inserted = await db
    .insert(controlledDocumentAckTable)
    .values({
      workspaceId: document.workspaceId,
      revisionId,
      userId,
      userName: reader?.name ?? "",
    })
    .onConflictDoNothing()
    .returning({ id: controlledDocumentAckTable.id });
  if (inserted.length > 0) {
    await emit(EVENTS.acknowledged, document, userId, {
      revisionId,
      revision: effective.revision,
    });
  }
}

/** Assigned people who have not read the revision in force yet. */
export async function unreadAssignees(documentId: string, revisionId: string) {
  const rows = await db
    .select({ userId: controlledDocumentAssigneeTable.userId })
    .from(controlledDocumentAssigneeTable)
    .where(
      and(
        eq(controlledDocumentAssigneeTable.documentId, documentId),
        sql`not exists (select 1 from ${controlledDocumentAckTable} where ${controlledDocumentAckTable.revisionId} = ${revisionId} and ${controlledDocumentAckTable.userId} = ${controlledDocumentAssigneeTable.userId})`,
      ),
    );
  return rows.map((row) => row.userId);
}

/** The revision in force of a document, if any (for notices). */
export async function effectiveOf(documentId: string) {
  return effectiveRevision(await revisionsOf(db, documentId));
}

// --- links ---------------------------------------------------------------------

export type LinkInput =
  | { targetType: "item"; targetId: string }
  | { targetType: "operation"; targetId: string }
  | { targetType: "work_instruction"; targetId: string };

async function assertTarget(workspaceId: string, link: LinkInput) {
  const table =
    link.targetType === "item"
      ? itemTable
      : link.targetType === "operation"
        ? itemMethodOperationTable
        : workInstructionTable;
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.id, link.targetId), eq(table.workspaceId, workspaceId)))
    .limit(1);
  if (!row) throw notFound("Item, operation or work instruction not found");
}

export async function addLink(
  document: DocumentRow,
  userId: string,
  link: LinkInput,
) {
  await assertTarget(document.workspaceId, link);
  const inserted = await db.transaction(async (tx) => {
    const rows = await tx
      .insert(controlledDocumentLinkTable)
      .values({
        workspaceId: document.workspaceId,
        documentId: document.id,
        targetType: link.targetType,
        itemId: link.targetType === "item" ? link.targetId : null,
        operationId: link.targetType === "operation" ? link.targetId : null,
        workInstructionId:
          link.targetType === "work_instruction" ? link.targetId : null,
        createdBy: userId,
      })
      .onConflictDoNothing()
      .returning({ id: controlledDocumentLinkTable.id });
    if (rows.length > 0) {
      await history(tx, document, userId, "link_added", {
        targetType: link.targetType,
      });
    }
    return rows.length > 0;
  });
  if (inserted)
    await emit(EVENTS.updated, document, userId, { changed: ["links"] });
}

export async function removeLink(
  document: DocumentRow,
  userId: string,
  linkId: string,
) {
  const removed = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(controlledDocumentLinkTable)
      .where(
        and(
          eq(controlledDocumentLinkTable.id, linkId),
          eq(controlledDocumentLinkTable.documentId, document.id),
        ),
      )
      .returning({ targetType: controlledDocumentLinkTable.targetType });
    if (rows[0]) {
      await history(tx, document, userId, "link_removed", {
        targetType: rows[0].targetType,
      });
    }
    return rows.length > 0;
  });
  if (!removed) throw notFound("Link not found");
  await emit(EVENTS.updated, document, userId, { changed: ["links"] });
}
