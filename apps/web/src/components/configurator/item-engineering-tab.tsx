import {
  DraftingCompass,
  type LucideIcon,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { ItemComplianceSection } from "./item-compliance-section";
import { ItemConfigureTab } from "./item-configure-tab";
import { ItemEbomSection } from "./item-ebom-section";
import { ItemFormulaSection } from "./item-formula-section";
import { ItemMaterialSection } from "./item-material-section";

type ItemLike = { id: string; name: string; supply: string; kind: string };
export type ConfiguratorItemView = "configure" | "engineering";

/**
 * The item page's two extra tabs: Configure (made items, with configurator
 * read) and Engineering (material, engineering BOM, formula, compliance).
 */
export function useConfiguratorItemViews(item: ItemLike) {
  const { t } = useTranslation();
  const { canReadConfigurator, isCheckingPermissions } =
    useWorkspacePermission();
  const views: {
    value: ConfiguratorItemView;
    label: string;
    icon: LucideIcon;
  }[] = [];
  if (isCheckingPermissions) return views;
  if (item.supply === "make" && canReadConfigurator()) {
    views.push({
      value: "configure",
      label: t("configurator:tabs.configure"),
      icon: SlidersHorizontal,
    });
  }
  views.push({
    value: "engineering",
    label: t("configurator:tabs.engineering"),
    icon: DraftingCompass,
  });
  return views;
}

export function ItemConfiguratorView({
  view,
  workspaceId,
  item,
}: {
  view: ConfiguratorItemView;
  workspaceId: string;
  item: ItemLike;
}) {
  if (view === "configure")
    return <ItemConfigureTab workspaceId={workspaceId} item={item} />;
  return <ItemEngineeringTab workspaceId={workspaceId} item={item} />;
}

export function ItemEngineeringTab({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: ItemLike;
}) {
  const {
    canUpdateItems,
    canReadItemMethods,
    canUpdateItemMethods,
    isCheckingPermissions,
  } = useWorkspacePermission();
  if (isCheckingPermissions) return null;
  const mayEditItem = canUpdateItems();
  const methods = canReadItemMethods();
  const mayEditMethods = canUpdateItemMethods();
  const made = item.supply === "make";
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <ItemMaterialSection
        workspaceId={workspaceId}
        itemId={item.id}
        canEdit={mayEditItem}
      />
      {methods && (
        <ItemEbomSection
          workspaceId={workspaceId}
          item={item}
          canEdit={mayEditMethods}
        />
      )}
      {methods && made && (
        <ItemFormulaSection
          workspaceId={workspaceId}
          itemId={item.id}
          canEdit={mayEditMethods}
        />
      )}
      <ItemComplianceSection
        workspaceId={workspaceId}
        itemId={item.id}
        canEdit={mayEditItem}
      />
    </div>
  );
}
