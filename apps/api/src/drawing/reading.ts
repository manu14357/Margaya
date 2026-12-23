import {
  MAX_DOCUMENT_BYTES,
  readDocumentText,
} from "../ai-extract/document-text";
import type { DocumentContent } from "../ai-extract/document-types";
import type { DrawingPage } from "../database/schema";
import {
  loadRecordFile,
  RECORD_FILE_NOT_FOUND,
  type RecordFileRow,
} from "../record-file/service";
import { storageReadError } from "../storage/read-errors";
import { getPrivateObject, isModelFileName } from "../storage/s3";
import { type FoundCallout, findCallouts, type TextPiece } from "./callouts";
import type { ParsedDimension } from "./parse-dimension";
import { bad, conflict, notFound } from "./service";
import type { ToleranceClass } from "./tolerances";
import {
  DRAWING_RECORD_TYPE,
  type DrawingRow,
  MAX_DRAWING_PAGES,
} from "./types";

// What a drawing's file says about itself: its page sizes and the callouts in
// its text layer, found by rules alone. No model is asked here.

export type SheetCallout = FoundCallout & { page: number };

export type Sheet = {
  pages: DrawingPage[];
  /** Whether any page has text; a scan or outlined letters have none. */
  hasText: boolean;
  /** The general tolerance class the sheet names. */
  toleranceClass: ToleranceClass | null;
  callouts: SheetCallout[];
};

/** A read callout as a balloon's fields name it. */
export const dimensionView = (read: ParsedDimension | null) =>
  read && {
    text: read.text,
    feature: read.feature,
    kind: read.kind,
    quantity: read.quantity,
    nominal: read.nominal,
    lowerLimit: read.lower,
    upperLimit: read.upper,
    unit: read.unit,
    tolerance: read.tolerance,
    confidence: read.confidence,
  };

/** The drawing's own file, or a refusal a person can act on. */
export async function drawingFile(
  drawing: DrawingRow,
  fileId: string | null = drawing.fileId,
): Promise<RecordFileRow> {
  if (!fileId) throw conflict("The drawing has no file yet");
  const file = await loadRecordFile(drawing.workspaceId, fileId);
  if (
    !file ||
    file.recordType !== DRAWING_RECORD_TYPE ||
    file.recordId !== drawing.id
  ) {
    throw notFound(RECORD_FILE_NOT_FOUND);
  }
  return file;
}

export async function drawingBytes(file: RecordFileRow): Promise<Uint8Array> {
  if (Number(file.size) > MAX_DOCUMENT_BYTES) {
    throw bad(
      `The drawing is larger than ${MAX_DOCUMENT_BYTES / (1024 * 1024)} MB`,
    );
  }
  const object = await getPrivateObject(file.objectKey).catch((error) => {
    throw storageReadError(error, RECORD_FILE_NOT_FOUND);
  });
  return new Uint8Array(
    await new Response(object.body as BodyInit).arrayBuffer(),
  );
}

// A file's bytes never change, and placing balloons asks for its text again
// and again: the last few are kept, without their pictures.
const MAX_KEPT = 8;
const kept = new Map<string, Promise<DocumentContent>>();

function contentOf(file: RecordFileRow): Promise<DocumentContent> {
  const held = kept.get(file.objectKey);
  if (held) return held;
  const reading = drawingBytes(file).then((bytes) =>
    readDocumentText(bytes, { maxPages: MAX_DRAWING_PAGES, images: "never" }),
  );
  kept.set(file.objectKey, reading);
  reading.catch(() => kept.delete(file.objectKey));
  const oldest = kept.keys().next().value;
  if (kept.size > MAX_KEPT && oldest) kept.delete(oldest);
  return reading;
}

/** Reads a PDF or picture; a 3D model has no pages and no text of its own. */
export async function readSheet(
  file: RecordFileRow,
  options: { unit: "mm" | "in"; toleranceClass: ToleranceClass | null },
): Promise<Sheet> {
  if (isModelFileName(file.fileName)) {
    return { pages: [], hasText: false, toleranceClass: null, callouts: [] };
  }
  const content = await contentOf(file);
  const pieces = content.pages.map((page) =>
    page.lines.flatMap((line) =>
      line.words.map(
        (word): TextPiece => ({
          text: word.text,
          x: word.box.x * page.width,
          y: word.box.y * page.height,
          width: word.box.w * page.width,
          height: word.box.h * page.height,
          angle: word.angle,
        }),
      ),
    ),
  );
  const read = (toleranceClass: ToleranceClass | null) =>
    content.pages.map((page, index) =>
      findCallouts(pieces[index] as TextPiece[], page, {
        unit: options.unit,
        toleranceClass,
      }),
    );
  let pages = read(options.toleranceClass);
  // The title block's class counts for every page, also the ones before it.
  const named = pages.find((page) => page.toleranceClass)?.toleranceClass;
  if (named && !options.toleranceClass && pages.length > 1) {
    pages = read(named);
  }
  return {
    pages: content.pages.map(({ width, height }) => ({ width, height })),
    hasText: pieces.some((page) => page.length > 0),
    toleranceClass: named ?? null,
    callouts: pages.flatMap((page, index) =>
      page.callouts.map((callout) => ({
        ...callout,
        page: content.pages[index]?.page ?? index + 1,
      })),
    ),
  };
}
