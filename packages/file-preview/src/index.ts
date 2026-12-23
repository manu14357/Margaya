// Public entry of the shared file preview package. Hosts (the web app and
// the desktop Files window) import only from here.

export { type CadFormat, cadFormatOf, isCadExtension } from "./cad-formats";
export {
  type DetectedFile,
  detectFileType,
  type FileKind,
  fileExtension,
} from "./detect";
export { FilePreview, type FilePreviewProps } from "./file-preview";
export * from "./file-type-icon";
export {
  DEFAULT_LABELS,
  type FilePreviewLabels,
  formatLabel,
  resolveLabels,
} from "./labels";
export {
  CAD_PREVIEW_MAX_BYTES,
  formatBytes,
  PREVIEW_LIMITS,
  type PreviewLimit,
  previewLimitFor,
  ZIP_LIMITS,
} from "./limits";
export {
  type ModelPoseHandle,
  ModelPoseViewer,
  type ModelPoseViewerProps,
  type PosedPart,
} from "./model-pose-viewer";
export { ModelViewer, type ModelViewerProps } from "./model-viewer";
export {
  deliveryOf,
  getPreviewRenderer,
  type PreviewRendererEntry,
  PreviewRendererRegistry,
} from "./registry";
export { clearCadCache } from "./renderers/cad-cache";
export {
  type ComparedPart,
  compareParts,
  type ModelComparison,
  type PartChange,
} from "./renderers/model-compare";
export {
  formatModelMeasure,
  formatModelSize,
  type LengthUnit,
} from "./renderers/model-panels";
export {
  MARK_COLOR,
  type ModelCamera,
  type ModelPose,
} from "./renderers/model-pose";
export { THUMBNAIL_SIZE } from "./renderers/model-view";
export type { PdfPages } from "./renderers/pdf/pages";
export type { ShownPart } from "./renderers/shown-parts";
export type { PreviewSource, RendererProps } from "./types";

/**
 * Opens a PDF whose pages the host draws itself; the library loads on first
 * use.
 */
export async function openPdfPages(bytes: Uint8Array) {
  const { openPages } = await import("./renderers/pdf/pages");
  return openPages(bytes);
}
