import { numberedRecordQueries } from "../app-record/numbered-queries";
import { registerAppRecordType } from "../app-record/registry";
import { controlledDocumentTable } from "../database/schema";
import { revisionFileInUse } from "./body";
import { CONTROLLED_DOCUMENT_RECORD_TYPE } from "./types";

// Controlled documents as app records: history, files (a revision's body
// file is one of them), signatures, search, scan lookup and task links.
// Workspace records with no project, read with controlled_document:read. The
// file a revision sent for review or approved shows can't be deleted.

registerAppRecordType({
  type: CONTROLLED_DOCUMENT_RECORD_TYPE,
  appKey: "quality",
  icon: "file-check-2",
  permissions: {
    read: { controlled_document: ["read"] },
    update: { controlled_document: ["update"] },
  },
  ...numberedRecordQueries({
    table: controlledDocumentTable,
    columns: {
      id: controlledDocumentTable.id,
      workspaceId: controlledDocumentTable.workspaceId,
      number: controlledDocumentTable.number,
      title: controlledDocumentTable.title,
      status: controlledDocumentTable.kind,
      createdAt: controlledDocumentTable.createdAt,
    },
    path: (id) => `quality/documents/${id}`,
  }),
  fileInUse: revisionFileInUse,
});
