import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  ScarSection,
  ScarStatus,
} from "@/fetchers/quality/supplier-quality";

/** The sections a SCAR can ask, in the order the supplier answers them. */
export const SCAR_SECTIONS: readonly ScarSection[] = [
  "containment",
  "root_cause",
  "corrective_action",
  "preventive_action",
  "verification",
];

/** Static keys for the words of a supplier corrective action request. */
export function useScarLabels() {
  const { t } = useTranslation();
  return {
    status: {
      draft: t("quality:scar.status.draft"),
      sent: t("quality:scar.status.sent"),
      responded: t("quality:scar.status.responded"),
      accepted: t("quality:scar.status.accepted"),
      rejected: t("quality:scar.status.rejected"),
      closed: t("quality:scar.status.closed"),
    } satisfies Record<ScarStatus, string>,
    section: {
      containment: t("quality:scar.sections.containment"),
      root_cause: t("quality:scar.sections.root_cause"),
      corrective_action: t("quality:scar.sections.corrective_action"),
      preventive_action: t("quality:scar.sections.preventive_action"),
      verification: t("quality:scar.sections.verification"),
    } satisfies Record<ScarSection, string>,
  };
}

const STATUS_VARIANT = {
  draft: "outline",
  sent: "info",
  responded: "warning",
  accepted: "success",
  rejected: "error",
  closed: "secondary",
} as const;

export function ScarStatusChip({ status }: { status: ScarStatus }) {
  const labels = useScarLabels();
  return (
    <Badge variant={STATUS_VARIANT[status]}>{labels.status[status]}</Badge>
  );
}
