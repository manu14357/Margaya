import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import type {
  GaugeSummary,
  IssueAction,
  IssueLine,
  IssueLink,
  IssueSummary,
  QualitySettings,
} from "@/fetchers/quality/quality";

// Static i18n keys for every Quality value, so each label is translated and
// the key report can see them all.

export type Severity = IssueSummary["severity"];
export type Source = IssueSummary["source"];
export type Containment = IssueSummary["containment"];
export type Disposition = IssueLine["disposition"];
export type ActionKind = IssueAction["kind"];
export type LinkTarget = IssueLink["targetType"];

/** The app records an NCR can name (the API's LINK_RECORD_TYPES). */
export const LINK_RECORD_TYPES = [
  "work_order",
  "work_order_operation",
  "purchase_order",
  "sales_order",
  "inventory_document",
  "customer",
  "supplier",
  "supplier_return",
  "service_return",
  "item",
  "inventory_lot",
  "inspection_lot",
] as const;
export type LinkRecordType = (typeof LINK_RECORD_TYPES)[number];
export type GaugeStatus = GaugeSummary["status"];
export type GaugeRole = GaugeSummary["gaugeRole"];
export type GaugeGate = QualitySettings["gaugeGate"];
export type ReferenceKind =
  | "item"
  | "supplier"
  | "receipt_line"
  | "po_line"
  | "work_order_operation"
  | "lot"
  | "customer"
  | "so_line"
  | "other";

export const SEVERITIES: Severity[] = ["minor", "major", "critical"];
export const SOURCES: Source[] = ["internal", "supplier", "customer"];
export const DISPOSITIONS: Disposition[] = [
  "pending",
  "use_as_is",
  "rework",
  "repair",
  "scrap",
  "return_to_supplier",
  "return_to_customer",
  "concession",
];
export const ACTION_KINDS: ActionKind[] = [
  "containment",
  "correction",
  "root_cause",
  "corrective",
  "preventive",
  "verification",
  "communication",
];
export const GAUGE_STATUSES: GaugeStatus[] = [
  "overdue",
  "failed",
  "due_soon",
  "pending",
  "in_calibration",
];
export const REFERENCE_KINDS: ReferenceKind[] = [
  "item",
  "supplier",
  "receipt_line",
  "po_line",
  "work_order_operation",
  "lot",
  "customer",
  "so_line",
  "other",
];

export function useQualityLabels() {
  const { t } = useTranslation();
  return useMemo(
    () => ({
      severity: {
        minor: t("quality:severity.minor"),
        major: t("quality:severity.major"),
        critical: t("quality:severity.critical"),
      } satisfies Record<Severity, string>,
      source: {
        internal: t("quality:source.internal"),
        supplier: t("quality:source.supplier"),
        customer: t("quality:source.customer"),
      } satisfies Record<Source, string>,
      containment: {
        not_needed: t("quality:containment.not_needed"),
        uncontained: t("quality:containment.uncontained"),
        contained: t("quality:containment.contained"),
      } satisfies Record<Containment, string>,
      disposition: {
        pending: t("quality:disposition.pending"),
        use_as_is: t("quality:disposition.use_as_is"),
        rework: t("quality:disposition.rework"),
        repair: t("quality:disposition.repair"),
        scrap: t("quality:disposition.scrap"),
        return_to_supplier: t("quality:disposition.return_to_supplier"),
        return_to_customer: t("quality:disposition.return_to_customer"),
        concession: t("quality:disposition.concession"),
      } satisfies Record<Disposition, string>,
      actionKind: {
        containment: t("quality:actionKind.containment"),
        correction: t("quality:actionKind.correction"),
        root_cause: t("quality:actionKind.root_cause"),
        corrective: t("quality:actionKind.corrective"),
        preventive: t("quality:actionKind.preventive"),
        verification: t("quality:actionKind.verification"),
        communication: t("quality:actionKind.communication"),
      } satisfies Record<ActionKind, string>,
      linkTarget: {
        project: t("quality:linkTarget.project"),
        asset: t("quality:linkTarget.asset"),
        inspection_run: t("quality:linkTarget.inspection_run"),
        record: t("quality:linkTarget.record"),
        reference: t("quality:linkTarget.reference"),
      } satisfies Record<LinkTarget, string>,
      recordType: {
        work_order: t("quality:recordType.work_order"),
        work_order_operation: t("quality:recordType.work_order_operation"),
        purchase_order: t("quality:recordType.purchase_order"),
        sales_order: t("quality:recordType.sales_order"),
        inventory_document: t("quality:recordType.inventory_document"),
        customer: t("quality:recordType.customer"),
        supplier: t("quality:recordType.supplier"),
        supplier_return: t("quality:recordType.supplier_return"),
        service_return: t("quality:recordType.service_return"),
        item: t("quality:recordType.item"),
        inventory_lot: t("quality:recordType.inventory_lot"),
        inspection_lot: t("quality:recordType.inspection_lot"),
      } satisfies Record<LinkRecordType, string>,
      referenceKind: {
        item: t("quality:referenceKind.item"),
        supplier: t("quality:referenceKind.supplier"),
        receipt_line: t("quality:referenceKind.receipt_line"),
        po_line: t("quality:referenceKind.po_line"),
        work_order_operation: t("quality:referenceKind.work_order_operation"),
        lot: t("quality:referenceKind.lot"),
        customer: t("quality:referenceKind.customer"),
        so_line: t("quality:referenceKind.so_line"),
        other: t("quality:referenceKind.other"),
      } satisfies Record<ReferenceKind, string>,
      gaugeStatus: {
        pending: t("quality:gaugeStatus.pending"),
        in_calibration: t("quality:gaugeStatus.in_calibration"),
        due_soon: t("quality:gaugeStatus.due_soon"),
        overdue: t("quality:gaugeStatus.overdue"),
        failed: t("quality:gaugeStatus.failed"),
      } satisfies Record<GaugeStatus, string>,
      gaugeRole: {
        working: t("quality:gaugeRole.working"),
        master: t("quality:gaugeRole.master"),
      } satisfies Record<GaugeRole, string>,
      calibrationResult: {
        pass: t("quality:calibrationResult.pass"),
        fail: t("quality:calibrationResult.fail"),
      },
      gaugeGate: {
        block: t("quality:gaugeGate.block"),
        warn: t("quality:gaugeGate.warn"),
      } satisfies Record<GaugeGate, string>,
    }),
    [t],
  );
}

/** Badge colour by meaning; the text always says the state too. */
export function severityVariant(severity: Severity) {
  if (severity === "critical") return "error" as const;
  if (severity === "major") return "warning" as const;
  return "secondary" as const;
}

export function gaugeStatusVariant(status: GaugeStatus) {
  if (status === "overdue" || status === "failed") return "error" as const;
  if (status === "due_soon") return "warning" as const;
  if (status === "in_calibration") return "success" as const;
  return "secondary" as const;
}

export function containmentVariant(state: Containment) {
  if (state === "uncontained") return "warning" as const;
  if (state === "contained") return "success" as const;
  return "secondary" as const;
}
