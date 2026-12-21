import type { LabelKind } from "@/fetchers/printing/printing";

// Static i18n keys for the printing screens.

export const PRINTING_PATH = "/dashboard/settings/workspace/printing" as const;

export const PRINTING_TABS = ["pdf", "labels", "printers", "queue"] as const;
export type PrintingTab = (typeof PRINTING_TABS)[number];

export const KIND_KEYS: Record<LabelKind, string> = {
  item: "printing:kinds.item",
  lot: "printing:kinds.lot",
  serial: "printing:kinds.serial",
  bin: "printing:kinds.bin",
  handling_unit: "printing:kinds.handling_unit",
  shipping: "printing:kinds.shipping",
};

export const FIELD_KEYS: Record<string, string> = {
  number: "printing:fields.number",
  revision: "printing:fields.revision",
  name: "printing:fields.name",
  description: "printing:fields.description",
  unit: "printing:fields.unit",
  today: "printing:fields.today",
  item_number: "printing:fields.item_number",
  item_name: "printing:fields.item_name",
  manufactured_on: "printing:fields.manufactured_on",
  expires_on: "printing:fields.expires_on",
  supplier_lot: "printing:fields.supplier_lot",
  code: "printing:fields.code",
  site: "printing:fields.site",
  type: "printing:fields.type",
  contents: "printing:fields.contents",
  destination: "printing:fields.destination",
  partner: "printing:fields.partner",
  reference: "printing:fields.reference",
  carrier: "printing:fields.carrier",
  tracking: "printing:fields.tracking",
  date: "printing:fields.date",
};

export const JOB_STATUS_KEYS = {
  queued: "printing:queue.status.queued",
  sending: "printing:queue.status.sending",
  printed: "printing:queue.status.printed",
  failed: "printing:queue.status.failed",
} as const;

/** Why a print failed, by the code the API keeps on the job. */
export const PRINT_ERROR_KEYS: Record<string, string> = {
  PRINTER_UNREACHABLE: "printing:errors.PRINTER_UNREACHABLE",
  HOST_NOT_ALLOWED: "printing:errors.HOST_NOT_ALLOWED",
  PRINTER_UNAVAILABLE: "printing:errors.PRINTER_UNAVAILABLE",
  NO_PRINTER: "printing:errors.NO_PRINTER",
};

export function printErrorKey(code: string | null | undefined): string {
  return (code && PRINT_ERROR_KEYS[code]) || "printing:errors.other";
}
