import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useNavigableModules } from "@/hooks/use-navigable-modules";

/**
 * The register's one line about what it is not. With Maintenance on (and
 * readable), it points there for upkeep instead.
 */
export function AssetRegisterNote({
  workspaceId,
  variant,
}: {
  workspaceId: string;
  variant: "list" | "detail";
}) {
  const { t } = useTranslation();
  const maintenance = useNavigableModules(workspaceId).has("maintenance");

  if (!maintenance) {
    return (
      <p className="text-muted-foreground text-xs">
        {variant === "list"
          ? t("assets:subtitle")
          : t("assets:detail.registerNote")}
      </p>
    );
  }
  return (
    <p className="text-muted-foreground text-xs">
      {variant === "list"
        ? t("assets:subtitleMaintenance")
        : t("assets:detail.registerNoteMaintenance")}{" "}
      <Link
        to="/dashboard/workspace/$workspaceId/maintenance"
        params={{ workspaceId }}
        className="rounded-sm text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {t("assets:openMaintenance")}
      </Link>
    </p>
  );
}
