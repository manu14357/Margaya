import type { AppKey } from "@margaya/apps";
import type db from "../database";
import type { PdfSpec } from "../pdf/spec";
import type { CellValue } from "../task-export/encoders/cell";

// The record types of the apps (quality_issue, gauge, maintenance_order,
// ...). The platform services that work across apps (task links, history,
// search, favourites, scan lookup and CSV export) find a record's app,
// permissions, display text and web path here. Each app registers its types
// from its own module, which the API imports at startup:
//
//   registerAppRecordType({
//     type: "quality_issue",
//     appKey: "quality",
//     permissions: {
//       read: { quality_issue: ["read"] },
//       update: { quality_issue: ["update"] },
//     },
//     load: async (workspaceId, ids) => ...,      // required
//     findByNumber: async (workspaceId, code) => ...,
//     search: async (workspaceId, text, limit) => ...,
//     exportList: { columns: [...], rows: async (workspaceId) => ... },
//   });
//
// Every function must scope by `workspaceId` itself and return only records
// of that workspace. Summaries hold display text only: never costs, secrets
// or fields the record's read permission does not cover.
//
// Visibility: a record tied to a project (raised from a task, or filed for
// one) sets `projectId` on its summaries, and the platform hides it, as "not
// found", from anyone who can't see that project (restricted projects,
// project-limited API keys). A record type with finer rules adds `canView`.
// `exportList.rows` gets the same viewer and must apply it itself.

export type PermissionMap = Record<string, string[]>;

export type AppRecordSummary = {
  id: string;
  /** The readable number (QI-0042), or null for records without one. */
  number: string | null;
  title: string;
  status: string | null;
  /**
   * The web path below /dashboard/workspace/{workspaceId}/, for example
   * "quality/issues/abc123".
   */
  path: string;
  /** Archived or closed records stay listed but read as such. */
  archived?: boolean;
  /** When the record was created; orders search hits of equal score. */
  createdAt?: Date;
  /**
   * The project the record belongs to, when it has one. Callers who can't
   * see that project never see the record. Not shown to clients.
   */
  projectId?: string | null;
};

/** Who is looking: the caller and the projects hidden from them. */
export type RecordViewer = {
  userId: string;
  workspaceId: string;
  hiddenProjectIds: ReadonlySet<string>;
  /**
   * The projects whose project role withholds these permissions from the
   * viewer. Left out where nobody in particular is looking (stored copies).
   */
  cappedProjectIds?: (
    permissions: PermissionMap,
  ) => Promise<ReadonlySet<string>>;
};

export type AppRecordExport = {
  /** Header row: stable snake_case column names. */
  columns: readonly string[];
  /**
   * The rows, in the list's order, at most `limit` of them. `query` holds the
   * list's own filters as sent on the export URL (unknown keys ignored).
   */
  rows: (
    workspaceId: string,
    query: Record<string, string>,
    limit: number,
    /** Leave out rows of projects in `viewer.hiddenProjectIds`. */
    viewer: RecordViewer,
  ) => Promise<CellValue[][]>;
  /** File name stem, for example "quality-issues". */
  fileName: string;
};

export type AppRecordType = {
  type: string;
  appKey: AppKey;
  /** Other apps that open the type too: customers work in Service as well. */
  otherAppKeys?: readonly AppKey[];
  permissions: { read: PermissionMap; update: PermissionMap };
  /** Icon name from the web icon set; the app's icon when left out. */
  icon?: string;
  /**
   * The only file types its records take: content types, or a family such
   * as "image/*". Checked when a file is uploaded; left out, every type
   * uploads allow.
   */
  fileTypes?: readonly string[];
  /** Summaries of the ids that exist in the workspace; others are left out. */
  load: (
    workspaceId: string,
    ids: readonly string[],
  ) => Promise<Map<string, AppRecordSummary>>;
  /** Ids of records whose number (or code) equals `code`, ignoring case. */
  findByNumber?: (workspaceId: string, code: string) => Promise<string[]>;
  /** Records whose number or title matches `text`, best first. */
  search?: (
    workspaceId: string,
    text: string,
    limit: number,
  ) => Promise<AppRecordSummary[]>;
  exportList?: AppRecordExport;
  /**
   * Only a list to export, such as stock levels, with no record behind a row:
   * left out of search, scans, the file library and task links.
   */
  listOnly?: boolean;
  /**
   * Finer visibility than `projectId`: the ids of `ids` the viewer may see.
   * Called after the project check, with the ids still visible.
   */
  canView?: (
    viewer: RecordViewer,
    ids: readonly string[],
  ) => Promise<ReadonlySet<string>>;
  /** Server PDFs of one record (wave2-I); see `RecordPdfDocument`. */
  pdfDocuments?: RecordPdfDocument[];
  /**
   * Finer edit rules than `permissions.update` (wave2-H): whether the viewer
   * may change this record's files, fields, tags and comments, for example
   * false for a released or obsolete record. Called after the update
   * permission and visibility checks. Left out, the permission decides.
   */
  canEdit?: (viewer: RecordViewer, recordId: string) => Promise<boolean>;
  /**
   * Whether the record itself shows this file, for example a step of a work
   * instruction: such a file can't be deleted (409). Asked inside the delete's
   * transaction, with the file's row locked.
   */
  fileInUse?: (
    reader: Pick<typeof db, "select">,
    recordId: string,
    fileId: string,
  ) => Promise<boolean>;
};

// ---- wave2-I: start ----
/**
 * A server PDF of one record, served at
 * /workspace/{workspaceId}/records/{type}/{id}/pdf/{key}. The route has
 * already checked the record type's read permission, the app switch and the
 * record's visibility; `permission` is any extra right the document needs.
 * `build` returns the block model (pdf/spec.ts) and must load only what the
 * viewer may see: never costs, secrets or hidden projects' data.
 */
export type RecordPdfDocument = {
  /** URL segment, for example "sheet" or "bom". */
  key: string;
  permission?: PermissionMap;
  build: (viewer: RecordViewer, recordId: string) => Promise<PdfSpec>;
  /** Set on a document the record's customer may get by email (pdf/email.ts). */
  email?: RecordPdfEmail;
};

/**
 * How a document goes out by email. `copy` is an i18n prefix holding
 * `subject`, `body` and `footer`, filled with {{number}} and {{company}};
 * `recipient` gives the record's number and the contact the email starts
 * addressed to. Only documents without prices or internal notes set this.
 */
export type RecordPdfEmail = {
  copy: `${string}:${string}`;
  recipient: (
    workspaceId: string,
    recordId: string,
  ) => Promise<{
    number: string;
    contact: { name: string; email: string | null } | null;
  }>;
};

const pdfDocuments = new Map<string, Map<string, RecordPdfDocument>>();

/**
 * Adds a PDF document to a record type from outside its registration (the
 * type may register later). A document with the same key replaces the old.
 */
export function registerRecordPdfDocument(
  type: string,
  document: RecordPdfDocument,
) {
  let documents = pdfDocuments.get(type);
  if (!documents) {
    documents = new Map();
    pdfDocuments.set(type, documents);
  }
  documents.set(document.key, document);
}

/** A record type's PDF documents: its own list, then the added ones. */
export function recordPdfDocuments(type: string): RecordPdfDocument[] {
  const byKey = new Map<string, RecordPdfDocument>();
  for (const document of types.get(type)?.pdfDocuments ?? []) {
    byKey.set(document.key, document);
  }
  for (const document of pdfDocuments.get(type)?.values() ?? []) {
    byKey.set(document.key, document);
  }
  return [...byKey.values()];
}

/** Test helper: forget every added PDF document. */
export function resetRecordPdfDocuments() {
  pdfDocuments.clear();
}
// ---- wave2-I: end ----

/** Whether a summary's project is visible to the viewer. */
export function projectVisibleTo(
  viewer: RecordViewer,
  summary: Pick<AppRecordSummary, "projectId">,
): boolean {
  return !summary.projectId || !viewer.hiddenProjectIds.has(summary.projectId);
}

/**
 * The summaries the viewer may see: the project check, what their project
 * role lets them read, then `canView`.
 */
export async function visibleSummaries(
  definition: Pick<AppRecordType, "canView" | "permissions">,
  viewer: RecordViewer,
  summaries: Iterable<AppRecordSummary>,
): Promise<AppRecordSummary[]> {
  let inProject = [...summaries].filter((summary) =>
    projectVisibleTo(viewer, summary),
  );
  if (inProject.some((summary) => summary.projectId)) {
    const capped = await viewer.cappedProjectIds?.(definition.permissions.read);
    if (capped?.size) {
      inProject = inProject.filter(
        ({ projectId }) => !projectId || !capped.has(projectId),
      );
    }
  }
  if (!definition.canView || inProject.length === 0) return inProject;
  const allowed = await definition.canView(
    viewer,
    inProject.map((summary) => summary.id),
  );
  return inProject.filter((summary) => allowed.has(summary.id));
}

export const RECORD_TYPE_PATTERN = /^[a-z][a-z0-9_]{1,63}$/;

const types = new Map<string, AppRecordType>();

export function registerAppRecordType(definition: AppRecordType) {
  if (!RECORD_TYPE_PATTERN.test(definition.type)) {
    throw new Error(`Invalid record type: ${definition.type}`);
  }
  types.set(definition.type, definition);
}

export function getAppRecordType(type: string): AppRecordType | undefined {
  return types.get(type);
}

/** Whether one of the apps the type belongs to is among `enabledApps`. */
export function isTypeInApps(
  definition: Pick<AppRecordType, "appKey" | "otherAppKeys">,
  enabledApps: readonly string[],
): boolean {
  return [definition.appKey, ...(definition.otherAppKeys ?? [])].some((key) =>
    enabledApps.includes(key),
  );
}

/** Every type that has records; see `listOnly`. */
export function appRecordTypes(): AppRecordType[] {
  return [...types.values()].filter((definition) => !definition.listOnly);
}

/** Test helper: forget every registration. */
export function resetAppRecordTypes() {
  types.clear();
}
