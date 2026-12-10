import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { readableRecordTypes, recordViewer } from "../app-record/access";
import {
  type AppRecordSummary,
  appRecordTypes,
  visibleSummaries,
} from "../app-record/registry";
import { itemFileMetaTable, recordAttachmentTable } from "../database/schema";
import { MODEL_FILE_EXTENSIONS } from "../storage/s3";
import { hasWorkspacePermission } from "../utils/require-workspace-permission";
import { enabledWorkspaceApps } from "../workspace-app/gate";
import { storedFileFilter } from "./access";
import {
  canReadFile,
  canWriteFile,
  memberRole,
  type RecordFileRow,
  selectRecordFiles,
  toRecordFile,
} from "./service";

// The workspace file library: every record file the caller may open, newest
// first, each with a link back to its record. It reads record_attachment
// only (no second storage model). Rows are filtered after the read (record
// visibility, restriction groups), so a page may hold fewer rows than asked
// for; the cursor still moves past every row scanned.

export type LibraryType =
  | "model"
  | "drawing"
  | "pdf"
  | "image"
  | "document"
  | "other";

const DOCUMENT_EXTENSIONS = [
  "doc",
  "docx",
  "xls",
  "xlsx",
  "csv",
  "ppt",
  "pptx",
  "odt",
  "ods",
  "txt",
  "md",
  "rtf",
];

function extensionMatch(extensions: readonly string[]): SQL {
  return or(
    ...extensions.map((extension) =>
      ilike(recordAttachmentTable.fileName, `%.${extension}`),
    ),
  ) as SQL;
}

/** The SQL condition of a type family; "other" is none of the rest. */
export function libraryTypeCondition(type: LibraryType): SQL {
  const model = extensionMatch([...MODEL_FILE_EXTENSIONS]);
  const pdf = eq(recordAttachmentTable.mimeType, "application/pdf");
  const image = sql`${recordAttachmentTable.mimeType} like 'image/%'`;
  const documents = extensionMatch(DOCUMENT_EXTENSIONS);
  switch (type) {
    case "model":
      return model;
    case "drawing":
      return eq(itemFileMetaTable.role, "drawing");
    case "pdf":
      return pdf;
    case "image":
      return image;
    case "document":
      return documents;
    default:
      return sql`not (${model}) and not (${pdf}) and not (${image}) and not (${documents})`;
  }
}

type Cursor = { createdAt: Date; id: string };

export function encodeLibraryCursor(cursor: Cursor): string {
  return Buffer.from(
    JSON.stringify([cursor.createdAt.toISOString(), cursor.id]),
  ).toString("base64url");
}

export function decodeLibraryCursor(value: string): Cursor | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(value, "base64url").toString("utf8"),
    );
    if (
      !Array.isArray(parsed) ||
      typeof parsed[0] !== "string" ||
      typeof parsed[1] !== "string"
    ) {
      return null;
    }
    const createdAt = new Date(parsed[0]);
    if (Number.isNaN(createdAt.getTime())) return null;
    return { createdAt, id: parsed[1] };
  } catch {
    return null;
  }
}

/** Escapes LIKE wildcards in user text. */
function likePattern(text: string) {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

export async function listFileLibrary(
  c: Context,
  input: {
    workspaceId: string;
    apiBaseUrl: string;
    q?: string;
    recordType?: string;
    type?: LibraryType;
    cursor?: string;
    limit: number;
  },
) {
  const readable = await readableRecordTypes(
    c,
    input.workspaceId,
    await enabledWorkspaceApps(input.workspaceId),
    appRecordTypes(),
  );
  const recordTypes = readable.map((definition) => definition.type);
  const types = input.recordType
    ? recordTypes.filter((type) => type === input.recordType)
    : recordTypes;
  if (types.length === 0) {
    return { entries: [], nextCursor: null, recordTypes };
  }
  const cursor = input.cursor ? decodeLibraryCursor(input.cursor) : null;
  if (input.cursor && !cursor) {
    throw new HTTPException(400, { message: "cursor: invalid" });
  }

  const conditions: SQL[] = [
    eq(recordAttachmentTable.workspaceId, input.workspaceId),
    inArray(recordAttachmentTable.recordType, types),
    // Thumbnails are pictures of their record, not documents.
    sql`${recordAttachmentTable.kind} <> 'thumbnail'`,
  ];
  const words = input.q?.trim();
  if (words) {
    conditions.push(ilike(recordAttachmentTable.fileName, likePattern(words)));
  }
  if (input.type) conditions.push(libraryTypeCondition(input.type));
  if (cursor) {
    // The stored time has microseconds and the cursor only milliseconds, so
    // the last row's own time is read back (the cursor's, once it is gone):
    // files saved in the same millisecond would be skipped otherwise.
    conditions.push(
      sql`(${recordAttachmentTable.createdAt}, ${recordAttachmentTable.id}) < (coalesce((select last.created_at from record_attachment last where last.id = ${cursor.id}), ${cursor.createdAt.toISOString()}::timestamptz), ${cursor.id})`,
    );
  }
  const rows = (await selectRecordFiles()
    .where(and(...conditions))
    .orderBy(
      desc(recordAttachmentTable.createdAt),
      desc(recordAttachmentTable.id),
    )
    .limit(input.limit + 1)) as RecordFileRow[];
  const page = rows.slice(0, input.limit);
  const last = page.at(-1);
  const nextCursor =
    rows.length > input.limit && last
      ? encodeLibraryCursor({ createdAt: last.createdAt, id: last.id })
      : null;

  const viewer = await recordViewer(c.get("userId"), input.workspaceId);
  const role = await memberRole(c.get("userId"), input.workspaceId);
  const storedVisible = await storedFileFilter(c, types);
  const summaries = new Map<string, AppRecordSummary>();
  const editableTypes = new Set<string>();
  for (const definition of readable) {
    const ids = [
      ...new Set(
        page
          .filter((row) => row.recordType === definition.type)
          .map((row) => row.recordId),
      ),
    ];
    if (ids.length === 0) continue;
    const visible = await visibleSummaries(
      definition,
      viewer,
      (await definition.load(input.workspaceId, ids)).values(),
    );
    for (const summary of visible) {
      summaries.set(`${definition.type}:${summary.id}`, summary);
    }
    if (await hasWorkspacePermission(c, definition.permissions.update)) {
      editableTypes.add(definition.type);
    }
  }

  const entries = [];
  for (const row of page) {
    const summary = summaries.get(`${row.recordType}:${row.recordId}`);
    if (!summary || !canReadFile(row, role) || !storedVisible(row)) continue;
    entries.push({
      // The library never edits; canEdit is a hint for the link's target.
      file: toRecordFile(
        row,
        input.apiBaseUrl,
        canWriteFile(row, role, editableTypes.has(row.recordType)),
      ),
      record: {
        recordType: row.recordType,
        id: summary.id,
        number: summary.number,
        title: summary.title,
        path: summary.path,
        archived: Boolean(summary.archived),
      },
    });
  }
  return { entries, nextCursor, recordTypes };
}
