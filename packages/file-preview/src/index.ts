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
export { ModelViewer, type ModelViewerProps } from "./model-viewer";
export {
  deliveryOf,
  getPreviewRenderer,
  type PreviewRendererEntry,
  PreviewRendererRegistry,
} from "./registry";
export { clearCadCache } from "./renderers/cad-cache";
export {
  formatModelMeasure,
  type LengthUnit,
} from "./renderers/model-panels";
export { THUMBNAIL_SIZE } from "./renderers/model-view";
export type { PreviewSource, RendererProps } from "./types";
