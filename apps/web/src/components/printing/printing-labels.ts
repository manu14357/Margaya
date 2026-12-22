import type { LabelKind, Printer } from "@/fetchers/printing/printing";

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
  work_order: "printing:kinds.work_order",
  operation: "printing:kinds.operation",
  asset: "printing:kinds.asset",
  gauge: "printing:kinds.gauge",
  tool: "printing:kinds.tool",
};

export type PrintTrigger = Printer["printOn"][number];

/** What a printer can print by itself, in the order the form lists them. */
export const PRINT_TRIGGERS = [
  "receipt_posted",
  "work_order_released",
  "shipment_posted",
  "handling_unit_created",
] as const satisfies readonly PrintTrigger[];

export const PRINT_TRIGGER_KEYS: Record<
  PrintTrigger,
  { short: string; long: string }
> = {
  receipt_posted: {
    short: "printing:printOn.receipt_posted.short",
    long: "printing:printOn.receipt_posted.long",
  },
  work_order_released: {
    short: "printing:printOn.work_order_released.short",
    long: "printing:printOn.work_order_released.long",
  },
  shipment_posted: {
    short: "printing:printOn.shipment_posted.short",
    long: "printing:printOn.shipment_posted.long",
  },
  handling_unit_created: {
    short: "printing:printOn.handling_unit_created.short",
    long: "printing:printOn.handling_unit_created.long",
  },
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
  quantity: "printing:fields.quantity",
  due_date: "printing:fields.due_date",
  customer: "printing:fields.customer",
  link: "printing:fields.link",
  operation: "printing:fields.operation",
  work_center: "printing:fields.work_center",
  order_number: "printing:fields.order_number",
  location: "printing:fields.location",
  next_due: "printing:fields.next_due",
  serial: "printing:fields.serial",
  gtin: "printing:fields.gtin",
  gs1: "printing:fields.gs1",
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
  TOO_MANY_LABELS: "printing:errors.TOO_MANY_LABELS",
};

export function printErrorKey(code: string | null | undefined): string {
  return (code && PRINT_ERROR_KEYS[code]) || "printing:errors.other";
}
