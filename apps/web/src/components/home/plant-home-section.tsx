import { Factory, SlidersHorizontal } from "lucide-react";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { PlantDashboard } from "./plant-dashboard";

/**
 * The top of a manufacturing workspace's Home: "Plant today", the live
 * tiles and the person's own work. Without any plant app they may open, it
 * says how to get one (Customize sidebar, or ask an admin).
 */
export default function PlantHomeSection({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const openCustomize = useCustomizeSidebarDialog((state) => state.setOpen);
  const { canManageWebhooks, isCheckingPermissions } = useWorkspacePermission();
  // workspace:manage_settings, what switching an app needs.
  const canManage = !isCheckingPermissions && canManageWebhooks();
  return (
    <section
      aria-labelledby={headingId}
      className="space-y-3"
      data-slot="plant-home"
    >
      <h2
        id={headingId}
        className="flex items-center gap-2 font-semibold text-foreground text-sm"
      >
        <Factory
          aria-hidden
          className="size-4 text-(--area-production)"
          strokeWidth={2}
        />
        {t("home:plant.title")}
      </h2>
      <PlantDashboard
        workspaceId={workspaceId}
        withMyWork
        empty={
          <Empty className="rounded-xl border border-dashed py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Factory />
              </EmptyMedia>
              <EmptyTitle>{t("home:plant.empty.title")}</EmptyTitle>
              <EmptyDescription>
                {canManage
                  ? t("home:plant.empty.description")
                  : t("home:plant.empty.askAdmin")}
              </EmptyDescription>
            </EmptyHeader>
            {canManage && (
              <EmptyContent>
                <Button variant="outline" onClick={() => openCustomize(true)}>
                  <SlidersHorizontal />
                  {t("home:plant.empty.action")}
                </Button>
              </EmptyContent>
            )}
          </Empty>
        }
      />
    </section>
  );
}
