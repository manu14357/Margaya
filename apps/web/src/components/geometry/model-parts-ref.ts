import type { RecordFile } from "@/fetchers/record-file/record-files";
import type { ModelRef } from "@/hooks/queries/geometry/use-geometry";

/** The file's model in the /geometry routes; null when it has no parts tree. */
export function modelRefOf(file: RecordFile | undefined): ModelRef | null {
  const geometry = file?.model?.geometry;
  if (!geometry?.hasParts) return null;
  return { id: geometry.id, version: file?.model?.webUrl ?? null };
}
