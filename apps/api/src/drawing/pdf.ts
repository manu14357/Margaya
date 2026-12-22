import { HTTPException } from "hono/http-exception";
import { renderDocumentPage } from "../ai-extract/document-text";
import {
  type RecordViewer,
  registerRecordPdfDocument,
} from "../app-record/registry";
import type { PdfBlock, PdfLabel, PdfSpec, PdfValue } from "../pdf/spec";
import {
  canReadFile,
  loadRecordFile,
  memberRole,
} from "../record-file/service";
import { drawingBytes } from "./reading";
import {
  DRAWING_NOT_FOUND,
  drawingDetail,
  drawingFileKind,
  findDrawing,
} from "./service";
import { type BalloonRow, DRAWING_RECORD_TYPE } from "./types";

// The ballooned drawing for printing: the list of characteristics, then every
// sheet that has balloons with their numbers drawn on it.

const PICTURE_SIDE = 3000;

const FEATURE: Record<BalloonRow["feature"], PdfLabel> = {
  linear: { t: "quality:drawings.feature.linear" },
  diameter: { t: "quality:drawings.feature.diameter" },
  radius: { t: "quality:drawings.feature.radius" },
  angle: { t: "quality:drawings.feature.angle" },
  chamfer: { t: "quality:drawings.feature.chamfer" },
  thread: { t: "quality:drawings.feature.thread" },
  roughness: { t: "quality:drawings.feature.roughness" },
  geometric: { t: "quality:drawings.feature.geometric" },
  note: { t: "quality:drawings.feature.note" },
  other: { t: "quality:drawings.feature.other" },
};

const number = (value: number | null): PdfValue =>
  value === null ? "" : { number: String(value) };

export async function buildBalloonedDrawing(
  viewer: RecordViewer,
  drawingId: string,
): Promise<PdfSpec> {
  const row = await findDrawing(drawingId);
  const file = row?.fileId
    ? await loadRecordFile(row.workspaceId, row.fileId)
    : null;
  // The route checked the record; this keeps a direct caller in bounds too.
  if (
    !row ||
    row.workspaceId !== viewer.workspaceId ||
    (file &&
      !canReadFile(file, await memberRole(viewer.userId, viewer.workspaceId)))
  ) {
    throw new HTTPException(404, { message: DRAWING_NOT_FOUND });
  }
  const detail = await drawingDetail(row.id);
  const kept = detail.balloons.filter((balloon) => balloon.state === "kept");
  const open = detail.balloons.filter(
    (balloon) => balloon.state === "proposed",
  ).length;
  const blocks: PdfBlock[] = [
    {
      type: "keyValue",
      columns: 2,
      rows: [
        { label: { t: "quality:drawings.fields.title" }, value: detail.title },
        {
          label: { t: "quality:drawings.fields.item" },
          value: detail.item
            ? `${detail.item.number} · ${detail.item.name}`
            : "",
        },
        {
          label: { t: "quality:drawings.fields.revision" },
          value: String(detail.revision),
        },
        {
          label: { t: "quality:drawings.fields.revisionLabel" },
          value: detail.revisionLabel ?? "",
        },
      ],
    },
    { type: "heading", text: { t: "quality:drawings.characteristics" } },
    ...(open > 0
      ? [
          {
            type: "text" as const,
            text: {
              t: "quality:drawings.print.open" as const,
              values: { count: open },
            },
            tone: "muted" as const,
          },
        ]
      : []),
    {
      type: "table",
      columns: [
        { header: { t: "quality:drawings.fields.number" }, width: 0.07 },
        { header: { t: "quality:drawings.fields.callout" }, width: 0.31 },
        { header: { t: "quality:drawings.fields.feature" }, width: 0.16 },
        {
          header: { t: "quality:plans.fields.nominal" },
          width: 0.12,
          align: "right",
        },
        {
          header: { t: "quality:plans.fields.lowerLimit" },
          width: 0.13,
          align: "right",
        },
        {
          header: { t: "quality:plans.fields.upperLimit" },
          width: 0.13,
          align: "right",
        },
        { header: { t: "quality:plans.fields.unit" } },
      ],
      rows: kept.map((balloon) => [
        String(balloon.number),
        [balloon.name, balloon.text, balloon.note].filter(Boolean).join("\n"),
        FEATURE[balloon.feature],
        number(balloon.nominal),
        number(balloon.lowerLimit),
        number(balloon.upperLimit),
        balloon.unit ?? "",
      ]),
      empty: { t: "quality:drawings.print.none" },
    },
  ];
  if (file && drawingFileKind(file) !== "model") {
    const marked = new Set(kept.flatMap(({ place }) => place?.page ?? []));
    const pages = detail.pages
      .map((_, index) => index + 1)
      .filter((page) => marked.has(page) || (marked.size === 0 && page === 1));
    const bytes = await drawingBytes(file);
    for (const page of pages) {
      const image = await renderDocumentPage(bytes, page, {
        side: PICTURE_SIDE,
      });
      if (!image) continue;
      blocks.push({
        type: "sheet",
        data: image.bytes,
        marks: kept.flatMap(({ place, number: label }) =>
          place?.page === page
            ? [{ x: place.x, y: place.y, label: String(label) }]
            : [],
        ),
      });
    }
  }
  return {
    title: { t: "quality:drawings.print.title" },
    subtitle: `${detail.number} · ${detail.title}`,
    headerQr: detail.number,
    blocks,
    fileName: `${detail.number}-${detail.revision}`,
  };
}

registerRecordPdfDocument(DRAWING_RECORD_TYPE, {
  key: "balloons",
  build: buildBalloonedDrawing,
});
