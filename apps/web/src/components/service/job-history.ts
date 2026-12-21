import { useTranslation } from "react-i18next";
import { trimZeros, useDay } from "@/components/purchasing/quote-ui";
import type { EstimateStatus, ServiceJobStatus } from "@/fetchers/service/jobs";
import { useJobLabels } from "./job-ui";
import { useEstimateStatusLabels, useServiceJobStatusLabels } from "./status";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells what happened to a service job. */
export function useJobHistory() {
  const { t } = useTranslation();
  const day = useDay();
  const statuses = useServiceJobStatusLabels();
  const estimates = useEstimateStatusLabels();
  const labels = useJobLabels();

  const fields: Record<string, string> = {
    title: t("service:jobs.fields.title"),
    dueDate: t("service:jobs.fields.dueDate"),
    contactId: t("service:jobs.fields.contact"),
    customerSiteId: t("service:jobs.fields.site"),
    unitId: t("service:jobs.fields.unit"),
    coverage: t("service:jobs.fields.coverage"),
    reason: t("service:jobs.fields.reason"),
    workSite: t("service:jobs.fields.workSite"),
    billing: t("service:jobs.fields.billing"),
    prices: t("service:jobs.fields.prices"),
    customerReference: t("service:jobs.fields.customerReference"),
    problem: t("service:jobs.fields.problem"),
    findings: t("service:jobs.fields.findings"),
    resolution: t("service:jobs.fields.resolution"),
    customerMessage: t("service:jobs.fields.customerMessage"),
    signedByName: t("service:jobs.fields.signedBy"),
    status: t("service:jobs.fields.status"),
    estimate: t("service:jobs.fields.estimate"),
    number: t("service:jobs.fields.number"),
    customer: t("service:jobs.fields.customer"),
    return: t("service:jobs.fields.return"),
  };

  const visit = (changes: Record<string, unknown>) => ({
    person: text(changes.person),
    day: changes.day ? day(text(changes.day)) : "",
    hours: trimZeros(text(changes.hours)),
  });

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const part = text(changes.part);
    const document = text(changes.document);
    switch (action) {
      case "customer_emailed":
        return t("service:jobs.history.customerEmailed", {
          to: text(changes.to),
        });
      case "visit_planned":
        return t("service:jobs.history.visitPlanned", visit(changes));
      case "visit_changed":
        return t("service:jobs.history.visitChanged", visit(changes));
      case "visit_removed":
        return t("service:jobs.history.visitRemoved", visit(changes));
      case "part_used":
        return t("service:jobs.history.partUsed", {
          part,
          quantity: [trimZeros(text(changes.quantity)), text(changes.unit)]
            .filter(Boolean)
            .join(" "),
        });
      case "part_taken_back":
        return t("service:jobs.history.partTakenBack", {
          part,
          quantity: [trimZeros(text(changes.quantity)), text(changes.unit)]
            .filter(Boolean)
            .join(" "),
        });
      case "part_changed":
        return t("service:jobs.history.partChanged", { part });
      case "part_document_voided":
        return t("service:jobs.history.partVoided", { part, document });
      case "estimate_sent":
        return t("service:jobs.history.estimateSent");
      case "estimate_approved":
        return changes.name
          ? t("service:jobs.history.estimateApprovedBy", {
              name: text(changes.name),
            })
          : t("service:jobs.history.estimateApproved");
      case "estimate_declined":
        return changes.name
          ? t("service:jobs.history.estimateDeclinedBy", {
              name: text(changes.name),
            })
          : t("service:jobs.history.estimateDeclined");
      case "estimate_revised":
        return t("service:jobs.history.estimateRevised");
      case "estimate_changed": {
        const count = Number(changes.lines) || 0;
        return count === 0
          ? t("service:jobs.history.estimateCleared")
          : t("service:jobs.history.estimateChanged", { count });
      }
      case "invoiced":
        return t("service:jobs.history.invoiced", {
          invoice: text(changes.invoice),
        });
      case "deleted":
        return t("service:jobs.history.deleted");
      case "link_created":
        return t("service:jobs.history.linkCreated");
      case "link_revoked":
        return t("service:jobs.history.linkRevoked");
      case "over_contract":
        return t("service:jobs.history.overContract", {
          contract: text(changes.contract),
        });
      case "parts_issued":
        return t("service:jobs.history.partsIssued", {
          document: text(changes.document),
        });
      case "parts_returned":
        return t("service:jobs.history.partsReturned", {
          document: text(changes.document),
        });
      case "signed":
        return changes.via === "link"
          ? t("service:jobs.history.signedByLink", { name: text(changes.name) })
          : t("service:jobs.history.signed", { name: text(changes.name) });
      case "signature_removed":
        return t("service:jobs.history.signatureRemoved", {
          name: text(changes.name),
        });
      default:
        return null;
    }
  };

  return {
    describeAction,
    describeField: (field: string) => fields[field] ?? null,
    describeValue: (field: string, value: string) => {
      switch (field) {
        case "status":
          return statuses[value as ServiceJobStatus] ?? null;
        case "estimate":
          return estimates[value as EstimateStatus] ?? null;
        case "coverage":
          return labels.coverage[value as keyof typeof labels.coverage] ?? null;
        case "workSite":
          return labels.workSite[value as keyof typeof labels.workSite] ?? null;
        case "billing":
          return labels.billing[value as keyof typeof labels.billing] ?? null;
        case "prices":
          return t("service:jobs.history.pricesChanged");
        default:
          return null;
      }
    },
  };
}
