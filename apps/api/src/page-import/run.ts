import { createId } from "@paralleldrive/cuid2";
import { and, count, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { assetTable, pageTable } from "../database/schema";
import { publishEvent } from "../events";
import { ImportReportBuilder } from "../import-run/report";
import { ImportFailure, type ImportRunHandle } from "../import-run/runs";
import type { ImportReport } from "../import-run/types";
import type { ReceivedUpload } from "../import-run/upload";
import { storeImportedPageFile } from "../page/assets";
import { buildPageContent } from "../page/content";
import { lockPageTree, pageEventPayload } from "../page/controllers/shared";
import { syncPageReferences } from "../page/references";
import { PAGE_MESSAGES } from "../page/rules";
import { assertProjectPageRoom, nextPosition } from "../page/tree";
import { PAGE_LIMITS } from "../page/types";
import { deleteS3Keys } from "../storage/cleanup-assets";
import { maxUploadBytes, storageDriver } from "../storage/s3";
import {
  type RewriteStats,
  referencedFiles,
  rewriteDocument,
  type StoredFile,
} from "./document";
import { contentTypeOf, decodeText, fileNameOf, isInlineImage } from "./files";
import { htmlToDocument } from "./html-to-document";
import { PAGE_IMPORT_LIMITS } from "./limits";
import {
  markdownToDocument,
  peekHtmlTitle,
  peekMarkdownTitle,
  withoutTitleHeading,
} from "./markdown";
import type { JSONContent } from "./node";
import { type PagePlan, type PlannedPage, planPages } from "./plan";
import { openZip, type ZipArchive, type ZipEntry } from "./zip";

// One page import, dry or real: open the archive, plan the tree, then one
// page at a time (its own short transaction, with a pause for other
// requests in between). A dry run does everything except store files and
// write pages, so its report is what the real run will do.

export type PageImportTarget = {
  workspaceId: string;
  projectId: string;
  userId: string;
  /** Where stored files are served from, e.g. https://host/api. */
  apiBaseUrl: string;
};

/** A page that can't be imported, with a reason for the report. */
class PageProblem extends Error {}

type AssetValues = Awaited<ReturnType<typeof storeImportedPageFile>>;

const pause = () => new Promise<void>((resolve) => setImmediate(resolve));

function megabytes(bytes: number) {
  return Math.floor(bytes / (1024 * 1024));
}

function sizeLimitOf(page: PlannedPage) {
  return page.format === "html"
    ? PAGE_IMPORT_LIMITS.htmlBytes
    : PAGE_IMPORT_LIMITS.markdownBytes;
}

async function readPageText(archive: ZipArchive, page: PlannedPage) {
  const entry = page.entry;
  if (!entry) return "";
  const limit = sizeLimitOf(page);
  if (entry.size > limit) {
    throw new PageProblem(`The file is larger than ${megabytes(limit)} MB`);
  }
  return decodeText(await archive.read(entry));
}

function addStats(
  report: ImportReportBuilder,
  stats: RewriteStats,
  ref: string,
) {
  report.detail("pageLinks", stats.pageLinks);
  report.detail("images", stats.images);
  report.detail("attachments", stats.attachments);
  const { warnings } = report;
  const repeat = (times: number, message: string) => {
    for (let index = 0; index < times; index += 1) warnings.add(message, ref);
  };
  repeat(
    stats.remoteImages,
    "Pictures on other websites are kept as links, not copied",
  );
  repeat(
    stats.missingImages,
    "Pictures that aren't in the archive were left out",
  );
  repeat(
    stats.missingLinks,
    "Links to files that aren't in the archive were kept as plain text",
  );
  repeat(stats.unsafeLinks, "Links that aren't web addresses were removed");
  repeat(
    stats.unsupported,
    "Blocks that only work inside Margaya were kept as text or left out",
  );
  if (stats.simplified) {
    warnings.add(
      "Pages with an unreadable layout were kept as plain text",
      ref,
    );
  }
}

/** Why an archive file can't be stored, or null when it can. */
function fileProblem(entry: ZipEntry): string | null {
  if (storageDriver() === "none") {
    return "Files weren't imported: file uploads are turned off";
  }
  if (entry.size === 0) return "Empty files were left out";
  if (entry.size > maxUploadBytes()) {
    return `Files larger than the upload limit of ${megabytes(maxUploadBytes())} MB were left out`;
  }
  return null;
}

async function insertPage({
  target,
  page,
  parentId,
  document,
  content,
  assets,
}: {
  target: PageImportTarget;
  page: PlannedPage;
  parentId: string | null;
  document: Parameters<typeof buildPageContent>[0];
  content: ReturnType<typeof buildPageContent>;
  assets: Array<AssetValues & { id: string }>;
}) {
  const created = await db.transaction(async (tx) => {
    await lockPageTree(tx, target.projectId);
    await assertProjectPageRoom(tx, target.projectId, 1);
    let underId = parentId;
    if (underId) {
      // The parent was created moments ago; someone may have removed it.
      const [parent] = await tx
        .select({ archivedAt: pageTable.archivedAt })
        .from(pageTable)
        .where(
          and(
            eq(pageTable.id, underId),
            eq(pageTable.projectId, target.projectId),
            isNull(pageTable.deletedAt),
          ),
        )
        .limit(1);
      if (!parent || parent.archivedAt) underId = null;
    }
    const now = new Date();
    const [row] = await tx
      .insert(pageTable)
      .values({
        id: page.id,
        workspaceId: target.workspaceId,
        projectId: target.projectId,
        parentId: underId,
        position: await nextPosition(tx, target.projectId, underId),
        title: page.title,
        access: "public",
        ownerId: target.userId,
        ...content,
        contentVersion: 1,
        createdById: target.userId,
        updatedById: target.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error("Failed to create the page");
    if (assets.length > 0) await tx.insert(assetTable).values(assets);
    await syncPageReferences(tx, {
      page: row,
      json: document,
      actorId: target.userId,
    });
    return row;
  });
  await publishEvent("page.created", {
    ...pageEventPayload(created, target.userId),
    parentId: created.parentId,
    // An import mentions nobody.
    newlyMentionedUserIds: [],
  });
}

export async function runPageImport({
  run,
  upload,
  target,
}: {
  run: ImportRunHandle;
  upload: ReceivedUpload;
  target: PageImportTarget;
}): Promise<ImportReport> {
  const report = new ImportReportBuilder();
  run.keepReport(() => report.build());
  const archive = await openZip(upload.path, upload.size, {
    maxEntries: PAGE_IMPORT_LIMITS.entries,
    maxTotalBytes: PAGE_IMPORT_LIMITS.expandedBytes,
    maxEntryBytes: PAGE_IMPORT_LIMITS.entryBytes,
  });
  try {
    for (const skipped of archive.skipped) {
      report.add(
        "skipped",
        skipped.path,
        fileNameOf(skipped.path),
        skipped.reason,
      );
    }
    const plan: PagePlan = planPages(archive.entries);
    for (let index = 0; index < plan.flattened; index += 1) {
      report.warnings.add(
        `Pages nested deeper than ${PAGE_LIMITS.depth} levels were moved up to the last level`,
      );
    }
    const [existing] = await db
      .select({ total: count() })
      .from(pageTable)
      .where(
        and(
          eq(pageTable.projectId, target.projectId),
          isNull(pageTable.deletedAt),
        ),
      );
    if (
      (existing?.total ?? 0) + plan.pages.length >
      PAGE_LIMITS.pagesPerProject
    ) {
      throw new ImportFailure(
        `This import has ${plan.pages.length.toLocaleString("en-US")} pages, which would pass the limit of ${PAGE_LIMITS.pagesPerProject.toLocaleString("en-US")} pages in a project.`,
      );
    }

    // Titles first: a link to a page shows that page's title.
    const total = plan.pages.length;
    run.progress(0, total * 2);
    const problems = new Map<string, string>();
    for (const [index, page] of plan.pages.entries()) {
      if (page.entry) {
        try {
          const text = await readPageText(archive, page);
          const title =
            page.format === "html"
              ? peekHtmlTitle(text)
              : peekMarkdownTitle(text);
          if (title) plan.setTitle(page, title);
        } catch (error) {
          if (
            !(error instanceof PageProblem) &&
            !(error instanceof ImportFailure)
          ) {
            throw error;
          }
          problems.set(page.id, error.message);
        }
      }
      run.progress(index + 1);
      if (index % 20 === 19) await pause();
    }

    const byId = new Map(plan.pages.map((page) => [page.id, page]));
    const created = new Set<string>();
    const usedFiles = new Set<string>();
    // The nearest ancestor that exists: a failed page's sub-pages move up.
    const parentOf = (page: PlannedPage): string | null => {
      let parentId = page.parentId;
      while (parentId && !created.has(parentId)) {
        parentId = byId.get(parentId)?.parentId ?? null;
      }
      return parentId;
    };

    for (const [index, page] of plan.pages.entries()) {
      await pause();
      const storedKeys: string[] = [];
      try {
        const problem = problems.get(page.id);
        if (problem) throw new PageProblem(problem);

        let document: JSONContent = { type: "doc", content: [] };
        if (page.entry) {
          const text = await readPageText(archive, page);
          document =
            page.format === "html"
              ? htmlToDocument(text).document
              : markdownToDocument(text);
          document = withoutTitleHeading(document, page.title);
        } else {
          report.detail("folders");
        }

        const resolve = plan.resolver(page.entry?.path ?? page.ref);
        const stored = new Map<string, StoredFile>();
        const assets: Array<AssetValues & { id: string }> = [];
        for (const path of referencedFiles(document, resolve)) {
          const entry = plan.files.get(path);
          if (!entry) continue;
          const cannot = fileProblem(entry);
          if (cannot) {
            report.warnings.add(cannot, path);
            continue;
          }
          usedFiles.add(path);
          const file = {
            filename: fileNameOf(path).slice(0, 255),
            mimeType: contentTypeOf(path),
            size: entry.size,
            image: isInlineImage(path),
          };
          if (run.dryRun) {
            stored.set(path, { ...file, url: "" });
            continue;
          }
          const id = createId();
          const values = await storeImportedPageFile(
            { ...target, id: page.id },
            {
              filename: file.filename,
              contentType: file.mimeType,
              bytes: await archive.read(entry),
            },
            target.userId,
          );
          storedKeys.push(values.objectKey);
          assets.push({ ...values, id });
          stored.set(path, {
            ...file,
            url: `${target.apiBaseUrl}/asset/${id}`,
          });
        }

        const rewritten = rewriteDocument(document, {
          resolve,
          file: (path) => stored.get(path) ?? null,
        });
        let content: ReturnType<typeof buildPageContent>;
        try {
          content = buildPageContent(rewritten.document);
        } catch (error) {
          if (error instanceof HTTPException && error.status === 413) {
            throw new PageProblem(PAGE_MESSAGES.tooLarge);
          }
          throw error;
        }
        if (!run.dryRun) {
          await insertPage({
            target,
            page,
            parentId: parentOf(page),
            document: rewritten.document,
            content,
            assets,
          });
        }
        created.add(page.id);
        addStats(report, rewritten.stats, page.ref);
        report.add("created", page.ref, page.title);
      } catch (error) {
        if (storedKeys.length > 0) {
          // The page wasn't written: its files have nothing to belong to.
          await deleteS3Keys(storedKeys).catch(() => undefined);
        }
        const expected =
          error instanceof PageProblem ||
          error instanceof ImportFailure ||
          (error instanceof HTTPException && error.status < 500);
        if (!expected) throw error;
        // The project is full: nothing after this page can be created either.
        if (error instanceof HTTPException && error.status === 409) {
          throw new ImportFailure(error.message);
        }
        report.add("failed", page.ref, page.title, error.message);
      }
      run.progress(total + index + 1);
      await run.checkAccess();
    }

    const unused = [...plan.files.keys()].filter(
      (path) => !usedFiles.has(path),
    );
    report.detail("unusedFiles", unused.length);
    for (const path of unused) {
      report.warnings.add("Files that no page links to aren't imported", path);
    }
    return report.build();
  } finally {
    await archive.close().catch(() => undefined);
  }
}
