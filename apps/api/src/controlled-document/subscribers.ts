import type { AuditAction } from "../audit-log/actions";
import { recordAudit, trackAudit } from "../audit-log/record";
import { subscribeToEvent } from "../events";
import { notifySystem } from "../notification/system";
import { memberIdsWith } from "../utils/member-ids-with";
import { hintRecordReaders } from "../ws/record-hints";
import { effectiveOf, findDocument, unreadAssignees } from "./service";
import {
  CONTROLLED_DOCUMENT_RECORD_TYPE,
  type ControlledDocumentEvent,
  DOCUMENT_TO_READ_TYPE,
  CONTROLLED_DOCUMENT_EVENTS as EVENTS,
} from "./types";

// Side effects of controlled documents: the hint that refreshes open
// Quality screens (ids only, to members who may read documents), audit
// entries for approvals, retirements and deletions, and the notice that
// asks assigned people to read a revision that took effect.

const READERS = { controlled_document: ["read"] } as const;

for (const name of Object.values(EVENTS)) {
  void subscribeToEvent<ControlledDocumentEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.documentId) return;
    await hintRecordReaders(
      {
        workspaceId: data.workspaceId,
        type: "QUALITY_CHANGED",
        recordType: CONTROLLED_DOCUMENT_RECORD_TYPE,
        recordId: data.documentId,
      },
      READERS,
    );
  });
}

const AUDITED: Partial<
  Record<(typeof EVENTS)[keyof typeof EVENTS], AuditAction>
> = {
  [EVENTS.approved]: "quality.document_revision_approved",
  [EVENTS.retired]: "quality.document_retired",
  [EVENTS.deleted]: "quality.document_deleted",
};

for (const [name, action] of Object.entries(AUDITED)) {
  void subscribeToEvent<ControlledDocumentEvent>(name, async (data) => {
    if (!data?.workspaceId || !data.documentId || !action) return;
    await trackAudit(() =>
      recordAudit({
        workspaceId: data.workspaceId,
        action,
        target: {
          type: CONTROLLED_DOCUMENT_RECORD_TYPE,
          id: data.documentId,
          label: data.number,
        },
        metadata: {
          revision: data.revision ?? null,
          status: data.status ?? null,
        },
        actor: { userId: data.userId },
      }),
    );
  });
}

/** Asks each person to read the revision in force; never its content. */
async function askToRead(
  data: ControlledDocumentEvent,
  userIds: readonly string[],
) {
  if (userIds.length === 0) return;
  const document = await findDocument(data.documentId);
  const effective = await effectiveOf(data.documentId);
  if (!document || !effective) return;
  const readers = new Set(await memberIdsWith(data.workspaceId, READERS));
  for (const userId of userIds) {
    if (!readers.has(userId) || userId === data.userId) continue;
    await notifySystem({
      userId,
      type: DOCUMENT_TO_READ_TYPE,
      // English fallbacks for email and digests; the web renders the type.
      title: `Please read: ${document.number} ${document.title} (revision ${effective.revision})`,
      content: 'Open the document, read it, then select "I have read it".',
      eventData: {
        workspaceId: data.workspaceId,
        documentId: document.id,
        number: document.number,
        title: document.title,
        revision: effective.revision,
      },
      resourceId: data.workspaceId,
      resourceType: "workspace",
      actorId: data.userId,
    });
  }
}

void subscribeToEvent<ControlledDocumentEvent>(
  EVENTS.effective,
  async (data) => {
    if (!data?.workspaceId || !data.documentId || !data.revisionId) return;
    await askToRead(
      data,
      await unreadAssignees(data.documentId, data.revisionId),
    );
  },
);

void subscribeToEvent<ControlledDocumentEvent>(EVENTS.updated, async (data) => {
  if (!data?.workspaceId || !data.addedUserIds?.length) return;
  await askToRead(data, data.addedUserIds);
});
