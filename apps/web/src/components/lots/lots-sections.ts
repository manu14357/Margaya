import { Barcode, type LucideIcon, Megaphone, Settings2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const LOTS_TABS = ["lots", "recalls", "settings"] as const;
export type LotsTab = (typeof LOTS_TABS)[number];

export function isLotsTab(value: unknown): value is LotsTab {
  return (
    typeof value === "string" &&
    (LOTS_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<LotsTab, LucideIcon> = {
  lots: Barcode,
  recalls: Megaphone,
  settings: Settings2,
};

/**
 * The tabs this person may open, in order. The page's tab row and the
 * sidebar panel both read it, so they always agree.
 */
export function useLotsSections() {
  const { t } = useTranslation();
  const { canReadLots, canManageWorkspace, isCheckingPermissions } =
    useWorkspacePermission();

  const allowed: Record<LotsTab, boolean> = {
    lots: canReadLots(),
    recalls: canReadLots(),
    settings: canManageWorkspace(),
  };
  const labels: Record<LotsTab, string> = {
    lots: t("lots:tabs.lots"),
    recalls: t("lots:tabs.recalls"),
    settings: t("lots:tabs.settings"),
  };
  const sections = LOTS_TABS.filter((key) => allowed[key]).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));
  return { sections, isLoading: isCheckingPermissions };
}
