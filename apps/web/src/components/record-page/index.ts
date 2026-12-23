// The shared record page and its parts. Import from here.

export {
  pictureToThumbnail,
  recordFileUrl,
  setRecordThumbnail,
  THUMBNAIL_SIZE,
} from "@/lib/record-files/thumbnail";
export { default as FileLibraryPage } from "./file-library-page";
export { RecordComments, type RecordCommentsProps } from "./record-comments";
export { RecordFieldSettings } from "./record-field-settings";
export { RecordFields, type RecordFieldsProps } from "./record-fields";
export { RecordFileDetailsDialog } from "./record-file-details-dialog";
export {
  type RecordFileExtra,
  RecordFiles,
  type RecordFilesProps,
} from "./record-files";
export {
  RecordModelCard,
  type RecordModelCardProps,
} from "./record-model-card";
export {
  type RecordPageAction,
  RecordPageShell,
  type RecordPageShellProps,
  type RecordPageTab,
  RecordPrimaryAction,
} from "./record-page-shell";
export { RecordTags, type RecordTagsProps } from "./record-tags";
