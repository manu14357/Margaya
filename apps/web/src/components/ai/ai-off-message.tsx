import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
} from "@/components/settings-layout";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";

/**
 * In place of an AI settings list that cannot be used: AI is off (with the
 * way to turn it on for whoever may), or this person has no right to use it.
 */
export function AiOffMessage() {
  const { t } = useTranslation();
  const { isLoading, canUse, canManage } = useAiAvailability();
  if (isLoading) return <Skeleton className="h-16 w-full" />;
  return (
    <SettingsGroup>
      <SettingsGroupMessage>
        {!canUse ? (
          t("ai:off.noAccess")
        ) : canManage ? (
          <>
            {t("ai:off.manager")}{" "}
            <Link
              to="/dashboard/settings/workspace/ai"
              className="font-medium text-foreground underline underline-offset-2"
            >
              {t("ai:off.openSettings")}
            </Link>
          </>
        ) : (
          t("ai:off.member")
        )}
      </SettingsGroupMessage>
    </SettingsGroup>
  );
}
