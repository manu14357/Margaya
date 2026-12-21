import { and, desc, eq, lt, notInArray, or, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  qualityIssueTable,
  SCAR_SECTIONS,
  type ScarSection,
  type ScarStatus,
  supplierCarTable,
  supplierContactTable,
  supplierTable,
  taskTable,
  userTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { takeNextNumber } from "../numbering/service";
import { recordEvent } from "../record-event";
import { removeRecordData } from "../record-link/service";
import type { Transaction } from "../utils/posting";
import {
  ISSUE_SUPPLIER_EVENT,
  SCAR_EVENTS,
  SCAR_RECORD_TYPE,
  SCAR_SEQUENCE,
  type ScarEvent,
  type ScarEventName,
} from "./types";

// SCARs: one supplier's corrective action request on a supplier NCR. Every
// write locks the SCAR row and checks its state under the lock, so two
// people (or a person and the supplier) never both move it. The public
// answer goes through answerScar, also under the row lock.

export const SCAR_NOT_FOUND = "SCAR not found";

type ScarRow = typeof supplierCarTable.$inferSelect;
type Reader = Pick<typeof db, "select">;

const conflict = (message: string) => new HTTPException(409, { message });

/** Where a supplier may answer: sent, or sent back to them. */
export const ANSWERABLE: readonly ScarStatus[] = ["sent", "rejected"];
/** Where a SCAR may still be shared with the supplier. */
export const SHAREABLE: readonly ScarStatus[] = [
  "draft",
  "sent",
  "responded",
  "rejected",
];

function cleanSections(sections: readonly string[] | undefined) {
  if (!sections) return undefined;
  const picked = new Set(sections);
  return SCAR_SECTIONS.filter((section) => picked.has(section));
}

async function issueOf(reader: Reader, issueId: string) {
  const [row] = await reader
    .select({
      id: qualityIssueTable.id,
      workspaceId: qualityIssueTable.workspaceId,
      number: qualityIssueTable.number,
      supplierId: qualityIssueTable.supplierId,
      closedAt: qualityIssueTable.closedAt,
      projectId: taskTable.projectId,
      title: taskTable.title,
    })
    .from(qualityIssueTable)
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(eq(qualityIssueTable.id, issueId))
    .limit(1);
  return row ?? null;
}

async function publishScar(
  name: ScarEventName,
  scar: Pick<
    ScarRow,
    "id" | "workspaceId" | "number" | "issueId" | "supplierId" | "status"
  >,
  userId: string | null,
) {
  const issue = await issueOf(db, scar.issueId);
  const event: ScarEvent = {
    workspaceId: scar.workspaceId,
    scarId: scar.id,
    number: scar.number,
    issueId: scar.issueId,
    issueNumber: issue?.number ?? null,
    supplierId: scar.supplierId,
    status: scar.status,
    projectId: issue?.projectId ?? null,
    userId,
  };
  await publishEvent(name, event);
}

function history(
  tx: Transaction,
  scar: Pick<ScarRow, "id" | "workspaceId">,
  action: string,
  actorId: string | null,
  changes?: Record<string, unknown>,
) {
  return recordEvent(tx, {
    workspaceId: scar.workspaceId,
    recordType: SCAR_RECORD_TYPE,
    recordId: scar.id,
    action,
    actorId,
    changes: changes ?? null,
  });
}

async function lockScar(tx: Transaction, scarId: string): Promise<ScarRow> {
  const [row] = await tx
    .select()
    .from(supplierCarTable)
    .where(eq(supplierCarTable.id, scarId))
    .limit(1)
    .for("update");
  if (!row) throw new HTTPException(404, { message: SCAR_NOT_FOUND });
  return row;
}

// --- The NCR's supplier ----------------------------------------------------

/**
 * Names (or clears) the supplier of an open NCR. The supplier must be one of
 * the workspace's; an NCR with an open SCAR keeps its supplier.
 */
export async function setIssueSupplier(input: {
  workspaceId: string;
  issueId: string;
  supplierId: string | null;
  userId: string;
}) {
  const changed = await db.transaction(async (tx) => {
    const [issue] = await tx
      .select()
      .from(qualityIssueTable)
      .where(eq(qualityIssueTable.id, input.issueId))
      .limit(1)
      .for("update");
    if (!issue || issue.workspaceId !== input.workspaceId) {
      throw new HTTPException(404, { message: "NCR not found" });
    }
    if (issue.closedAt) throw conflict("This NCR is closed");
    if (issue.supplierId === input.supplierId) return false;
    if (input.supplierId) {
      const [supplier] = await tx
        .select({ id: supplierTable.id })
        .from(supplierTable)
        .where(
          and(
            eq(supplierTable.id, input.supplierId),
            eq(supplierTable.workspaceId, input.workspaceId),
          ),
        )
        .limit(1);
      if (!supplier) {
        throw new HTTPException(400, {
          message: "supplierId: unknown supplier",
        });
      }
    }
    if (issue.supplierId) {
      const [open] = await tx
        .select({ id: supplierCarTable.id })
        .from(supplierCarTable)
        .where(
          and(
            eq(supplierCarTable.issueId, issue.id),
            eq(supplierCarTable.supplierId, issue.supplierId),
            notInArray(supplierCarTable.status, ["closed"]),
          ),
        )
        .limit(1);
      if (open) {
        throw conflict(
          "Close the SCAR of this NCR before you change its supplier",
        );
      }
    }
    await tx
      .update(qualityIssueTable)
      .set({
        supplierId: input.supplierId,
        // Naming a supplier says where the problem came from.
        ...(input.supplierId && issue.source === "internal"
          ? { source: "supplier" as const }
          : {}),
      })
      .where(eq(qualityIssueTable.id, issue.id));
    await recordEvent(tx, {
      workspaceId: issue.workspaceId,
      recordType: "quality_issue",
      recordId: issue.id,
      action: "updated",
      actorId: input.userId,
      changes: { supplierId: { from: issue.supplierId, to: input.supplierId } },
    });
    return true;
  });
  if (changed) {
    await publishEvent(ISSUE_SUPPLIER_EVENT, {
      workspaceId: input.workspaceId,
      issueId: input.issueId,
      supplierId: input.supplierId,
      userId: input.userId,
    });
    // The Quality screens already refresh on an NCR update.
    await publishEvent("quality.issue_updated", {
      workspaceId: input.workspaceId,
      issueId: input.issueId,
      userId: input.userId,
      changed: ["supplierId"],
    });
  }
}

// --- Reads -------------------------------------------------------------------

const sentByUser = sql<
  string | null
>`(select ${userTable.name} from ${userTable} where ${userTable.id} = ${supplierCarTable.sentBy})`;
const decidedByUser = sql<
  string | null
>`(select ${userTable.name} from ${userTable} where ${userTable.id} = ${supplierCarTable.decidedBy})`;

function selectScars(reader: Reader = db) {
  return reader
    .select({
      scar: supplierCarTable,
      supplierName: supplierTable.name,
      supplierNumber: supplierTable.number,
      issueNumber: qualityIssueTable.number,
      issueTitle: taskTable.title,
      projectId: taskTable.projectId,
      sentByName: sentByUser,
      decidedByName: decidedByUser,
    })
    .from(supplierCarTable)
    .innerJoin(supplierTable, eq(supplierTable.id, supplierCarTable.supplierId))
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, supplierCarTable.issueId),
    )
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId));
}

type ScarJoined = Awaited<
  ReturnType<ReturnType<typeof selectScars>["where"]>
>[number];

function toSummary(row: ScarJoined) {
  const { scar } = row;
  return {
    id: scar.id,
    number: scar.number,
    status: scar.status,
    supplier: {
      id: scar.supplierId,
      number: row.supplierNumber,
      name: row.supplierName,
    },
    issue: { id: scar.issueId, number: row.issueNumber, title: row.issueTitle },
    dueDate: scar.dueDate,
    sentAt: scar.sentAt,
    respondedAt: scar.respondedAt,
    closedAt: scar.closedAt,
    createdAt: scar.createdAt,
  };
}

function toDetail(row: ScarJoined) {
  const { scar } = row;
  return {
    ...toSummary(row),
    sections: scar.sections,
    request: scar.request,
    responses: scar.responses,
    responderName: scar.responderName,
    responseCount: scar.responseCount,
    decisionNote: scar.decisionNote,
    decidedAt: scar.decidedAt,
    sentBy: scar.sentBy
      ? { id: scar.sentBy, name: row.sentByName ?? "" }
      : null,
    decidedBy: scar.decidedBy
      ? { id: scar.decidedBy, name: row.decidedByName ?? "" }
      : null,
    projectId: row.projectId,
  };
}

export type ScarDetail = ReturnType<typeof toDetail>;

export async function scarDetail(scarId: string, hidden: readonly string[]) {
  const [row] = await selectScars()
    .where(eq(supplierCarTable.id, scarId))
    .limit(1);
  if (!row || hidden.includes(row.projectId)) {
    throw new HTTPException(404, { message: SCAR_NOT_FOUND });
  }
  return toDetail(row);
}

const LIST_LIMIT = 100;

export async function listScars(input: {
  workspaceId: string;
  hidden: readonly string[];
  supplierId?: string;
  issueId?: string;
  status?: "open" | "closed" | "waiting";
  cursor?: string;
}) {
  const conditions = [eq(supplierCarTable.workspaceId, input.workspaceId)];
  if (input.hidden.length > 0) {
    conditions.push(notInArray(taskTable.projectId, [...input.hidden]));
  }
  if (input.supplierId) {
    conditions.push(eq(supplierCarTable.supplierId, input.supplierId));
  }
  if (input.issueId)
    conditions.push(eq(supplierCarTable.issueId, input.issueId));
  if (input.status === "closed") {
    conditions.push(eq(supplierCarTable.status, "closed"));
  } else if (input.status === "open") {
    conditions.push(notInArray(supplierCarTable.status, ["closed"]));
  } else if (input.status === "waiting") {
    // Waiting on us: the supplier answered.
    conditions.push(eq(supplierCarTable.status, "responded"));
  }
  if (input.cursor) {
    const [stamp, id] = Buffer.from(input.cursor, "base64url")
      .toString()
      .split("|");
    const createdAt = new Date(stamp ?? "");
    if (!id || Number.isNaN(createdAt.getTime())) {
      throw new HTTPException(400, { message: "Invalid cursor" });
    }
    const after = or(
      lt(supplierCarTable.createdAt, createdAt),
      and(
        eq(supplierCarTable.createdAt, createdAt),
        lt(supplierCarTable.id, id),
      ),
    );
    if (after) conditions.push(after);
  }
  const rows = await selectScars()
    .where(and(...conditions))
    .orderBy(desc(supplierCarTable.createdAt), desc(supplierCarTable.id))
    .limit(LIST_LIMIT + 1);
  const page = rows.slice(0, LIST_LIMIT);
  const last = page.at(-1);
  return {
    scars: page.map(toSummary),
    nextCursor:
      rows.length > LIST_LIMIT && last
        ? Buffer.from(
            `${last.scar.createdAt.toISOString()}|${last.scar.id}`,
          ).toString("base64url")
        : null,
  };
}

/**
 * A supplier's SCARs for pages outside the workspace (the supplier portal):
 * what the supplier was asked and answered, never who decided or why
 * internally. Drafts are left out: the supplier was never sent them.
 */
export async function listSupplierScars(
  workspaceId: string,
  supplierId: string,
) {
  const rows = await db
    .select({
      id: supplierCarTable.id,
      number: supplierCarTable.number,
      status: supplierCarTable.status,
      revision: supplierCarTable.revision,
      issueNumber: qualityIssueTable.number,
      sections: supplierCarTable.sections,
      request: supplierCarTable.request,
      dueDate: supplierCarTable.dueDate,
      responses: supplierCarTable.responses,
      respondedAt: supplierCarTable.respondedAt,
      decisionNote: supplierCarTable.decisionNote,
      sentAt: supplierCarTable.sentAt,
      closedAt: supplierCarTable.closedAt,
    })
    .from(supplierCarTable)
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, supplierCarTable.issueId),
    )
    .where(
      and(
        eq(supplierCarTable.workspaceId, workspaceId),
        eq(supplierCarTable.supplierId, supplierId),
        notInArray(supplierCarTable.status, ["draft"]),
      ),
    )
    .orderBy(desc(supplierCarTable.createdAt))
    .limit(200);
  return rows.map((row) => ({
    ...row,
    // The supplier answers while it is with them.
    canAnswer: ANSWERABLE.includes(row.status),
  }));
}

// --- Writes ------------------------------------------------------------------

export async function createScar(input: {
  workspaceId: string;
  issueId: string;
  userId: string;
  hidden: readonly string[];
  sections?: string[];
  request?: string | null;
  dueDate?: string | null;
}) {
  const issue = await issueOf(db, input.issueId);
  if (
    !issue ||
    issue.workspaceId !== input.workspaceId ||
    input.hidden.includes(issue.projectId)
  ) {
    throw new HTTPException(404, { message: "NCR not found" });
  }
  if (issue.closedAt) throw conflict("This NCR is closed");
  if (!issue.supplierId) {
    throw new HTTPException(422, {
      message:
        "Name the NCR's supplier before you ask them for corrective action",
    });
  }
  const supplierId = issue.supplierId;
  const sections = cleanSections(input.sections) ?? [...SCAR_SECTIONS];
  if (sections.length === 0) {
    throw new HTTPException(400, { message: "sections: pick at least one" });
  }
  const scar = await db
    .transaction(async (tx) => {
      // One open SCAR per NCR and supplier; the unique index backs it up.
      await tx
        .select({ id: qualityIssueTable.id })
        .from(qualityIssueTable)
        .where(eq(qualityIssueTable.id, issue.id))
        .for("update");
      const number = await takeNextNumber(tx, {
        workspaceId: input.workspaceId,
        sequenceKey: SCAR_SEQUENCE,
      });
      const [row] = await tx
        .insert(supplierCarTable)
        .values({
          workspaceId: input.workspaceId,
          number,
          issueId: issue.id,
          supplierId,
          sections,
          request: input.request?.trim() || null,
          dueDate: input.dueDate ?? null,
          createdBy: input.userId,
        })
        .returning();
      if (!row) throw new HTTPException(500, { message: "Failed to create" });
      await history(tx, row, "created", input.userId, { issue: issue.number });
      return row;
    })
    .catch((error: unknown) => {
      const code =
        (error as { cause?: { code?: string }; code?: string })?.cause?.code ??
        (error as { code?: string })?.code;
      if (code === "23505") {
        throw conflict("This NCR already has an open SCAR for its supplier");
      }
      throw error;
    });
  await publishScar(SCAR_EVENTS.created, scar, input.userId);
  return scarDetail(scar.id, input.hidden);
}

/**
 * Edits what is asked, while it is a draft or with the supplier. Once sent,
 * every change is a new revision, so an answer to the old text is refused.
 */
export async function updateScar(input: {
  scarId: string;
  userId: string;
  hidden: readonly string[];
  sections?: string[];
  request?: string | null;
  dueDate?: string | null;
}) {
  const scar = await db.transaction(async (tx) => {
    const row = await lockScar(tx, input.scarId);
    if (!["draft", "sent", "rejected"].includes(row.status)) {
      throw conflict("Only a SCAR with the supplier, or a draft, can change");
    }
    const changes: Partial<typeof supplierCarTable.$inferInsert> = {};
    const sections = cleanSections(input.sections);
    if (sections) {
      if (sections.length === 0) {
        throw new HTTPException(400, {
          message: "sections: pick at least one",
        });
      }
      changes.sections = sections;
    }
    if (input.request !== undefined) {
      changes.request = input.request?.trim() || null;
    }
    if (input.dueDate !== undefined) changes.dueDate = input.dueDate;
    // Saved as it was: nothing for the supplier to read again.
    if (String(changes.sections) === String(row.sections)) {
      delete changes.sections;
    }
    if (changes.request === row.request) delete changes.request;
    if (changes.dueDate === row.dueDate) delete changes.dueDate;
    if (Object.keys(changes).length === 0) return null;
    await tx
      .update(supplierCarTable)
      .set(
        row.status === "draft"
          ? changes
          : { ...changes, revision: row.revision + 1 },
      )
      .where(eq(supplierCarTable.id, row.id));
    await history(tx, row, "updated", input.userId, {
      changed: Object.keys(changes),
    });
    return row;
  });
  if (scar) await publishScar(SCAR_EVENTS.updated, scar, input.userId);
  return scarDetail(input.scarId, input.hidden);
}

/** Inside the link's transaction: a draft shared with the supplier is sent. */
export async function markScarSent(
  tx: Transaction,
  input: { workspaceId: string; scarId: string; userId: string },
) {
  const sent = await tx
    .update(supplierCarTable)
    .set({ status: "sent", sentAt: new Date(), sentBy: input.userId })
    .where(
      and(
        eq(supplierCarTable.id, input.scarId),
        eq(supplierCarTable.workspaceId, input.workspaceId),
        eq(supplierCarTable.status, "draft"),
      ),
    )
    .returning();
  const row = sent[0];
  if (!row) return null;
  await history(tx, row, "status_changed", input.userId, {
    status: { from: "draft", to: "sent" },
  });
  return row;
}

/** Marks a draft sent without a link (for one sent by mail or by hand). */
export async function sendScar(input: {
  scarId: string;
  userId: string;
  hidden: readonly string[];
}) {
  const scar = await db.transaction(async (tx) => {
    const row = await lockScar(tx, input.scarId);
    if (row.status !== "draft") throw conflict("This SCAR was sent already");
    return markScarSent(tx, {
      workspaceId: row.workspaceId,
      scarId: row.id,
      userId: input.userId,
    });
  });
  if (scar) await publishScar(SCAR_EVENTS.sent, scar, input.userId);
  return scarDetail(input.scarId, input.hidden);
}

/**
 * Accepts the supplier's answer, or sends it back with a note they read. Only
 * an answered SCAR is decided; deciding twice is refused.
 */
export async function decideScar(input: {
  scarId: string;
  userId: string;
  hidden: readonly string[];
  decision: "accept" | "reject";
  note?: string | null;
}) {
  const note = input.note?.trim() || null;
  if (input.decision === "reject" && !note) {
    throw new HTTPException(400, {
      message: "note: say what the supplier must change",
    });
  }
  const scar = await db.transaction(async (tx) => {
    const row = await lockScar(tx, input.scarId);
    if (row.status !== "responded") {
      throw conflict("Only an answered SCAR can be accepted or sent back");
    }
    const status = input.decision === "accept" ? "accepted" : "rejected";
    const [updated] = await tx
      .update(supplierCarTable)
      .set({
        status,
        decidedAt: new Date(),
        decidedBy: input.userId,
        decisionNote: note,
        // Sent back: the note is new to the supplier.
        ...(status === "rejected" ? { revision: row.revision + 1 } : {}),
      })
      .where(eq(supplierCarTable.id, row.id))
      .returning();
    await history(tx, row, "status_changed", input.userId, {
      status: { from: row.status, to: status },
    });
    return updated ?? row;
  });
  await publishScar(
    input.decision === "accept" ? SCAR_EVENTS.accepted : SCAR_EVENTS.rejected,
    scar,
    input.userId,
  );
  return scarDetail(input.scarId, input.hidden);
}

/** Closes a SCAR: after its answer was accepted, or withdrawn at any time. */
export async function closeScar(input: {
  scarId: string;
  userId: string;
  hidden: readonly string[];
}) {
  const scar = await db.transaction(async (tx) => {
    const row = await lockScar(tx, input.scarId);
    if (row.status === "closed") throw conflict("This SCAR is closed");
    if (row.status === "draft") {
      throw conflict("Delete a draft instead of closing it");
    }
    const [updated] = await tx
      .update(supplierCarTable)
      .set({ status: "closed", closedAt: new Date(), closedBy: input.userId })
      .where(eq(supplierCarTable.id, row.id))
      .returning();
    await history(tx, row, "status_changed", input.userId, {
      status: { from: row.status, to: "closed" },
    });
    return updated ?? row;
  });
  await publishScar(SCAR_EVENTS.closed, scar, input.userId);
  return scarDetail(input.scarId, input.hidden);
}

/** Deletes a draft (never sent, so the supplier never saw it). */
export async function deleteScar(input: { scarId: string; userId: string }) {
  const scar = await db.transaction(async (tx) => {
    const row = await lockScar(tx, input.scarId);
    if (row.status !== "draft") {
      throw conflict("Only a draft can be deleted; close a sent SCAR instead");
    }
    await tx.delete(supplierCarTable).where(eq(supplierCarTable.id, row.id));
    await removeRecordData(tx, {
      workspaceId: row.workspaceId,
      recordType: SCAR_RECORD_TYPE,
      recordId: row.id,
    });
    return row;
  });
  await publishScar(SCAR_EVENTS.deleted, scar, input.userId);
  return { deleted: true as const };
}

// --- The supplier's side ----------------------------------------------------

/** What the supplier sees: the request and their answer, nothing internal. */
export async function publicScarView(workspaceId: string, scarId: string) {
  const [row] = await db
    .select({
      scar: supplierCarTable,
      supplierName: supplierTable.name,
      issueNumber: qualityIssueTable.number,
    })
    .from(supplierCarTable)
    .innerJoin(supplierTable, eq(supplierTable.id, supplierCarTable.supplierId))
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, supplierCarTable.issueId),
    )
    .where(
      and(
        eq(supplierCarTable.id, scarId),
        eq(supplierCarTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  // A draft (shared and then deleted, or never sent) reads like no link.
  if (!row || row.scar.status === "draft") return null;
  const { scar } = row;
  return {
    number: scar.number,
    issueNumber: row.issueNumber,
    supplierName: row.supplierName,
    status: scar.status,
    revision: scar.revision,
    sections: scar.sections,
    request: scar.request,
    dueDate: scar.dueDate,
    responses: scar.responses,
    responderName: scar.responderName,
    respondedAt: scar.respondedAt,
    // The note travels only with a SCAR sent back to them.
    decisionNote: scar.status === "rejected" ? scar.decisionNote : null,
    canAnswer: ANSWERABLE.includes(scar.status),
  };
}

/**
 * The supplier's answer, inside the transaction that also locks the link.
 * Counts once per send: after it, the SCAR waits for our decision (409). It
 * names the revision the supplier read; the row lock keeps an edit from
 * slipping in between the check and the write.
 */
export async function answerScar(
  tx: Transaction,
  input: {
    workspaceId: string;
    scarId: string;
    name: string;
    /** The revision on the supplier's page. */
    revision: number;
    responses: Partial<Record<ScarSection, string>>;
  },
) {
  const row = await lockScar(tx, input.scarId);
  if (row.workspaceId !== input.workspaceId || row.status === "draft") {
    throw new HTTPException(404, { message: SCAR_NOT_FOUND });
  }
  if (!ANSWERABLE.includes(row.status)) {
    throw conflict("This request was answered already, or is closed");
  }
  if (input.revision !== row.revision) {
    throw conflict(
      "This request changed since you opened it. Read the new text, then send your answer again.",
    );
  }
  const responses: Partial<Record<ScarSection, string>> = {};
  for (const section of row.sections) {
    const text = input.responses[section]?.trim();
    if (!text) {
      throw new HTTPException(400, {
        message: `responses.${section}: required`,
      });
    }
    responses[section] = text;
  }
  const [updated] = await tx
    .update(supplierCarTable)
    .set({
      status: "responded",
      responses,
      responderName: input.name.trim(),
      respondedAt: new Date(),
      responseCount: sql`${supplierCarTable.responseCount} + 1`,
    })
    .where(eq(supplierCarTable.id, row.id))
    .returning();
  await history(tx, row, "supplier_answered", null, {
    status: { from: row.status, to: "responded" },
  });
  return updated ?? row;
}

export async function afterAnswer(scar: ScarRow) {
  await publishScar(SCAR_EVENTS.responded, scar, null);
}

// --- Sharing -----------------------------------------------------------------

/** Locks a SCAR for a new link and names who it is for (the default contact). */
export async function lockScarForLink(
  tx: Transaction,
  ref: { workspaceId: string; recordId: string },
) {
  const row = await lockScar(tx, ref.recordId).catch(() => null);
  if (!row || row.workspaceId !== ref.workspaceId) {
    throw new HTTPException(404, { message: SCAR_NOT_FOUND });
  }
  if (!SHAREABLE.includes(row.status)) {
    throw new HTTPException(422, {
      message: "A closed or accepted SCAR can't be shared",
    });
  }
  const [contact] = await tx
    .select({
      name: supplierContactTable.name,
      email: supplierContactTable.email,
    })
    .from(supplierContactTable)
    .where(
      and(
        eq(supplierContactTable.supplierId, row.supplierId),
        eq(supplierContactTable.isDefault, true),
      ),
    )
    .limit(1);
  if (contact) return { contact };
  const [supplier] = await tx
    .select({ name: supplierTable.name, email: supplierTable.email })
    .from(supplierTable)
    .where(eq(supplierTable.id, row.supplierId))
    .limit(1);
  return {
    contact: supplier ? { name: supplier.name, email: supplier.email } : null,
  };
}

/** The SCAR's NCR project, and the SCAR row, for checks outside a route. */
export async function scarAndProject(scarId: string) {
  const [row] = await db
    .select({
      scar: supplierCarTable,
      projectId: taskTable.projectId,
    })
    .from(supplierCarTable)
    .innerJoin(
      qualityIssueTable,
      eq(qualityIssueTable.id, supplierCarTable.issueId),
    )
    .innerJoin(taskTable, eq(taskTable.id, qualityIssueTable.taskId))
    .where(eq(supplierCarTable.id, scarId))
    .limit(1);
  return row ?? null;
}
