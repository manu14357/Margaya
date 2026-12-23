import {
  FileDiff,
  Files,
  type LucideIcon,
  Package,
  Settings2,
  Shapes,
  SlidersHorizontal,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

export const ITEMS_TABS = [
  "items",
  "categories",
  "changes",
  "settings",
] as const;
export type ItemsTab = (typeof ITEMS_TABS)[number];

export function isItemsTab(value: unknown): value is ItemsTab {
  return (
    typeof value === "string" &&
    (ITEMS_TABS as readonly string[]).includes(value)
  );
}

const TAB_ICONS: Record<ItemsTab, LucideIcon> = {
  items: Package,
  categories: Shapes,
  changes: FileDiff,
  settings: Settings2,
};

/**
 * Pages outside the tab row that the Items panel links to. The workspace file
 * library holds items' drawings and models, so it lives under Items.
 */
export const ITEMS_PAGE_ROUTES = {
  files: "/dashboard/workspace/$workspaceId/files",
  configurator: "/dashboard/workspace/$workspaceId/configurator",
} as const;
export type ItemsExtraPage = keyof typeof ITEMS_PAGE_ROUTES;

/**
 * The Items tabs this person may open, in order, plus the extra pages (the
 * file library). The page's tab row and the
 * sidebar panel both read it, so they always agree. Kept apart from the page
 * so the panel does not pull the page's code into the shell.
 */
export function useItemsSections() {
  const { t } = useTranslation();
  const {
    canReadItems,
    canReadChangeRequests,
    canManageItemSettings,
    isCheckingPermissions,
  } = useWorkspacePermission();

  const allowed: Record<ItemsTab, boolean> = {
    items: canReadItems(),
    categories: canReadItems(),
    // Engineering changes fill this tab; it shows for people who read them.
    changes: canReadItems() && canReadChangeRequests(),
    settings: canManageItemSettings(),
  };
  const labels: Record<ItemsTab, string> = {
    items: t("items:tabs.items"),
    categories: t("items:tabs.categories"),
    changes: t("items:tabs.changes"),
    settings: t("items:tabs.settings"),
  };
  const sections = ITEMS_TABS.filter((key) => allowed[key]).map((key) => ({
    key,
    label: labels[key],
    icon: TAB_ICONS[key],
  }));
  const pages: { key: ItemsExtraPage; label: string; icon: LucideIcon }[] =
    canReadItems()
      ? [
          { key: "files", label: t("fileLibrary:title"), icon: Files },
          {
            key: "configurator",
            label: t("configurator:title"),
            icon: SlidersHorizontal,
          },
        ]
      : [];
  return { sections, pages, isLoading: isCheckingPermissions };
}
