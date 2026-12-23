import { publishEvent } from "../events";

// Printing's internal events. Ids, kinds and names only: never what a label
// printed, never a printer's queue content.

export const PRINTING_CHANGED_EVENT = "printing.changed";
export const PRINT_JOB_CHANGED_EVENT = "print_job.changed";

export type PrintingRecordType =
  | "printer"
  | "label_template"
  | "pdf_template"
  | "printing_settings";

export type PrintingChangedEvent = {
  workspaceId: string;
  userId: string | null;
  recordType: PrintingRecordType;
  recordId: string | null;
  action: "created" | "updated" | "deleted";
  /** A printer's or label design's name, a PDF layout's document id. */
  name?: string | null;
};

export type PrintJobChangedEvent = {
  workspaceId: string;
  jobId: string;
  status: string;
  userId: string | null;
};

export function publishPrintingChange(event: PrintingChangedEvent) {
  void publishEvent(PRINTING_CHANGED_EVENT, event);
}

export function publishPrintJobChange(event: PrintJobChangedEvent) {
  void publishEvent(PRINT_JOB_CHANGED_EVENT, event);
}
