import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { WeekStatusInfo } from "@/fetchers/people/time-weeks";

type Status = WeekStatusInfo["status"];

const VARIANT = {
  submitted: "info",
  approved: "success",
  returned: "warning",
} as const satisfies Record<Status, string>;

/** Where a week stands; null is one nobody handed in. */
export function WeekStatusBadge({ status }: { status: Status | null }) {
  const { t } = useTranslation();
  const labels: Record<Status, string> = {
    submitted: t("people:weeks.status.submitted"),
    approved: t("people:weeks.status.approved"),
    returned: t("people:weeks.status.returned"),
  };
  return status ? (
    <Badge variant={VARIANT[status]}>{labels[status]}</Badge>
  ) : (
    <Badge variant="secondary">{t("people:weeks.status.open")}</Badge>
  );
}
