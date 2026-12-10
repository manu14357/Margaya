import { useTranslation } from "react-i18next";
import type { RecordFileRole } from "@/fetchers/record-file/record-files";

// Static keys for what a file is (apps/api/src/record-file/schema.ts).
export const RECORD_FILE_ROLES = [
  "drawing",
  "model",
  "spec",
  "certificate",
  "other",
] as const satisfies readonly RecordFileRole[];

export const FILE_LIBRARY_TYPES = [
  "model",
  "drawing",
  "pdf",
  "image",
  "document",
  "other",
] as const;
export type FileLibraryType = (typeof FILE_LIBRARY_TYPES)[number];

export function useRecordFileLabels() {
  const { t } = useTranslation();
  const roles: Record<RecordFileRole, string> = {
    drawing: t("recordFiles:roles.drawing"),
    model: t("recordFiles:roles.model"),
    spec: t("recordFiles:roles.spec"),
    certificate: t("recordFiles:roles.certificate"),
    other: t("recordFiles:roles.other"),
  };
  const types: Record<FileLibraryType, string> = {
    model: t("fileLibrary:types.model"),
    drawing: t("fileLibrary:types.drawing"),
    pdf: t("fileLibrary:types.pdf"),
    image: t("fileLibrary:types.image"),
    document: t("fileLibrary:types.document"),
    other: t("fileLibrary:types.other"),
  };
  return {
    role: (role: RecordFileRole) => roles[role] ?? role,
    type: (type: FileLibraryType) => types[type],
  };
}
