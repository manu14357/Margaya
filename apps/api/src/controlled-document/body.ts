import { createHash } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  controlledDocumentRevisionTable,
  pageTable,
  projectTable,
  recordAttachmentTable,
} from "../database/schema";
import { loadedPageRoom } from "../page/collab/rooms";
import { isMissingObject, storageUnavailable } from "../storage/read-errors";
import { getPrivateObject } from "../storage/s3";

// What a revision says. Until it is approved the text is the live page or
// file. Approval keeps a copy of the page and a hash of either, so what was
// approved and signed can't change when someone edits the page later.

type Reader = Pick<typeof db, "select">;
type RevisionRow = typeof controlledDocumentRevisionTable.$inferSelect;

export type ApprovedBody = Pick<
  RevisionRow,
  "bodyTitle" | "bodyMarkdown" | "bodyProjectId" | "bodyRestricted" | "bodyHash"
>;

const sha256 = (text: string) =>
  createHash("sha256").update(text, "utf8").digest("hex");

const conflict = (message: string) => new HTTPException(409, { message });

/**
 * A page others can read: in the workspace, not deleted, not private, in a
 * project the caller sees. Null when it isn't one for this caller; a private
 * page of someone else's reads as missing.
 */
export async function bodyPage(
  reader: Reader,
  workspaceId: string,
  pageId: string,
  viewer: { userId: string; hiddenProjectIds: readonly string[] },
) {
  const [page] = await reader
    .select({
      title: pageTable.title,
      markdown: pageTable.contentMarkdown,
      projectId: pageTable.projectId,
      access: pageTable.access,
      ownerId: pageTable.ownerId,
      deletedAt: pageTable.deletedAt,
    })
    .from(pageTable)
    .where(
      and(eq(pageTable.id, pageId), eq(pageTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (
    !page ||
    page.deletedAt ||
    (page.projectId && viewer.hiddenProjectIds.includes(page.projectId)) ||
    (page.access !== "public" && page.ownerId !== viewer.userId)
  ) {
    return null;
  }
  return { ...page, isPrivate: page.access !== "public" };
}

/** The hash of a file's bytes. A file's bytes never change under its id. */
export async function fileHash(reader: Reader, fileId: string) {
  const [file] = await reader
    .select({ objectKey: recordAttachmentTable.objectKey })
    .from(recordAttachmentTable)
    .where(eq(recordAttachmentTable.id, fileId))
    .limit(1);
  if (!file) throw conflict("The file is gone. Choose the text again.");
  const hash = createHash("sha256");
  try {
    const { body } = await getPrivateObject(file.objectKey);
    for await (const chunk of body as AsyncIterable<Uint8Array>) {
      hash.update(chunk);
    }
  } catch (error) {
    if (isMissingObject(error)) {
      throw conflict("The file is gone. Choose the text again.");
    }
    throw storageUnavailable();
  }
  return hash.digest("hex");
}

/** Saves what people are typing on the page right now, before it is copied. */
export async function savePageBody(pageId: string | null) {
  if (pageId) await loadedPageRoom(pageId)?.flush();
}

/**
 * Locks the project, so a change of who sees it waits for the approval and
 * then finds its copy (copies.ts).
 */
async function isRestricted(reader: Reader, projectId: string | null) {
  if (!projectId) return false;
  const [project] = await reader
    .select({ visibility: projectTable.visibility })
    .from(projectTable)
    .where(eq(projectTable.id, projectId))
    .for("share");
  return project?.visibility === "restricted";
}

/**
 * Whether someone may read an approved copy: not while its project is hidden
 * from them. Once the project is gone nobody can say who saw it. People who
 * may approve documents read the copy then, and everyone else only when the
 * project was open. Never a guest, who sees no project they were not added
 * to, and a key or device limited to projects only while the page is there.
 */
export function mayReadCopy(
  revision: Pick<
    RevisionRow,
    "bodyPageId" | "bodyProjectId" | "bodyRestricted"
  >,
  viewer: {
    hiddenProjectIds: readonly string[];
    mayApprove?: boolean;
    guest?: boolean;
    limited?: boolean;
  },
): boolean {
  if (revision.bodyProjectId) {
    return !viewer.hiddenProjectIds.includes(revision.bodyProjectId);
  }
  if (viewer.mayApprove) return true;
  if (revision.bodyRestricted || viewer.guest) return false;
  return !viewer.limited || revision.bodyPageId !== null;
}

/** The copy an approval keeps: the page as it stands, or the file's hash. */
export async function approvedBody(
  reader: Reader,
  revision: RevisionRow,
  viewer: { userId: string; hiddenProjectIds: readonly string[] },
  hashOfFile: string | null,
): Promise<ApprovedBody> {
  if (revision.bodyPageId) {
    const page = await bodyPage(
      reader,
      revision.workspaceId,
      revision.bodyPageId,
      viewer,
    );
    if (!page || page.isPrivate) {
      throw conflict(
        "The page with the text was deleted or made private, or you can't see it. Choose the text again.",
      );
    }
    return {
      bodyTitle: page.title,
      bodyMarkdown: page.markdown,
      bodyProjectId: page.projectId,
      bodyRestricted: await isRestricted(reader, page.projectId),
      bodyHash: sha256(`${page.title}\n${page.markdown}`),
    };
  }
  if (!revision.bodyFileId || !hashOfFile) {
    throw conflict("The text is gone. Choose a page or a file again.");
  }
  return {
    bodyTitle: null,
    bodyMarkdown: null,
    bodyProjectId: null,
    bodyRestricted: false,
    bodyHash: hashOfFile,
  };
}

/** Whether the file is the text of the document's revision in force. */
export async function fileInForce(
  documentId: string,
  fileId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: controlledDocumentRevisionTable.id })
    .from(controlledDocumentRevisionTable)
    .where(
      and(
        eq(controlledDocumentRevisionTable.documentId, documentId),
        eq(controlledDocumentRevisionTable.bodyFileId, fileId),
        eq(controlledDocumentRevisionTable.status, "effective"),
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** A file a revision sent for review, or approved since, has as its text. */
export async function revisionFileInUse(
  reader: Reader,
  documentId: string,
  fileId: string,
): Promise<boolean> {
  const [row] = await reader
    .select({ id: controlledDocumentRevisionTable.id })
    .from(controlledDocumentRevisionTable)
    .where(
      and(
        eq(controlledDocumentRevisionTable.documentId, documentId),
        eq(controlledDocumentRevisionTable.bodyFileId, fileId),
        ne(controlledDocumentRevisionTable.status, "draft"),
      ),
    )
    .limit(1);
  return Boolean(row);
}
