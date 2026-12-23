import { useTranslation } from "react-i18next";
import { RecordSection } from "@/components/maintenance/maintenance-common";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { AiWords } from "./ai-words";

/**
 * A supplier's record in words, to take into a review. Gone while AI is off
 * for Purchasing, and for people who read neither its orders nor its quality.
 */
export function SupplierReview({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const { available } = useAiAvailability(null, "purchasing");
  const { canReadPurchaseOrders, canReadQualityIssues } =
    useWorkspacePermission();
  if (!available || !(canReadPurchaseOrders() || canReadQualityIssues())) {
    return null;
  }
  return (
    <RecordSection
      id={`supplier-review-${supplierId}`}
      title={t("ai:commercial.review.title")}
    >
      <p className="text-muted-foreground text-sm">
        {t("ai:commercial.review.hint")}
      </p>
      <AiWords
        workspaceId={workspaceId}
        app="purchasing"
        topic={{ kind: "supplier_review", supplierId }}
        label={t("ai:commercial.review.write")}
        copy
      />
    </RecordSection>
  );
}
