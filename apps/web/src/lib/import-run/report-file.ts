import type { ImportRun } from "@/fetchers/import-run/import-run";
import { saveFile } from "@/lib/save-file";

/** Saves the run and its report as a JSON file. */
export function saveImportReport(run: ImportRun) {
  const day = run.createdAt.slice(0, 10);
  const blob = new Blob([JSON.stringify(run, null, 2)], {
    type: "application/json",
  });
  saveFile(blob, `import-report-${run.kind}-${day}.json`);
}
