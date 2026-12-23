import { useTranslation } from "react-i18next";
import type { CostRate } from "@/fetchers/costing/costing";

type Kind = CostRate["kind"];
type SubjectType = CostRate["subjectType"];

export function useRateLabels() {
  const { t } = useTranslation();
  const kind: Record<Kind, string> = {
    labour: t("costing:rateKinds.labour"),
    bill: t("costing:rateKinds.bill"),
    machine: t("costing:rateKinds.machine"),
    overhead: t("costing:rateKinds.overhead"),
  };
  const subject: Record<SubjectType, string> = {
    default: t("costing:rateSubjects.default"),
    member: t("costing:rateSubjects.member"),
    role: t("costing:rateSubjects.role"),
    work_center: t("costing:rateSubjects.workCenter"),
  };
  return { kind, subject };
}
