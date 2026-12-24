import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/ui/empty";

/**
 * In place of a page whose Read switch is off in the person's role. Reached
 * by a direct link: the menu entries are hidden.
 */
export function NoReadAccess() {
  const { t } = useTranslation();
  return (
    <EmptyState
      className="min-h-[60vh]"
      data-slot="no-read-access"
      description={t("common:states.noAccess.description")}
      icon={<Lock />}
      title={t("common:states.noAccess.title")}
    />
  );
}
