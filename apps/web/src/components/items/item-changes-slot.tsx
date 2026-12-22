import { FileDiff } from "lucide-react";
import type { ComponentType } from "react";
import { useTranslation } from "react-i18next";
import { EmptyState } from "@/components/maintenance/maintenance-common";

// Parts of the Items screens that other slices of the module own: the
// engineering change list and an item's changes, its make method, its BOM
// and where it is used, its files, custom fields and tags, and its cost
// roll-up. Each registers its component from items-registrations.ts; an
// unregistered part shows a quiet placeholder instead, so the pages never
// import a slice that is not there.

export type ItemPagePartProps = {
  changesList: { workspaceId: string };
  itemChanges: { workspaceId: string; itemId: string };
  changeBanner: { workspaceId: string; itemId: string };
  /** "Create change request" from the item's menu, with the item in it. */
  newChange: {
    workspaceId: string;
    item: { id: string; label: string; supply: string };
    open: boolean;
    onOpenChange: (open: boolean) => void;
  };
  method: { workspaceId: string; itemId: string };
  /** The method at a glance, on the Overview. */
  methodSummary: {
    workspaceId: string;
    itemId: string;
    supply: string;
    onOpenMethod: () => void;
  };
  bomTree: {
    workspaceId: string;
    itemId: string;
    onOpenItem?: (itemId: string) => void;
  };
  whereUsed: {
    workspaceId: string;
    itemId: string;
    onOpenItem?: (itemId: string) => void;
  };
  /** The 3D model shown on the Overview. */
  model: {
    workspaceId: string;
    recordType: string;
    recordId: string;
    canEdit: boolean;
  };
  files: {
    workspaceId: string;
    recordType: string;
    recordId: string;
    canEdit: boolean;
    /** Among the Overview's sections: no large empty state. */
    compact?: boolean;
  };
  fields: {
    workspaceId: string;
    recordType: string;
    recordId: string;
    canEdit: boolean;
  };
  tags: {
    workspaceId: string;
    recordType: string;
    recordId: string;
    canEdit: boolean;
  };
  cost: { workspaceId: string; itemId: string };
  /** Planning on the Overview: buildable now, build order, reorder policy. */
  planning: { workspaceId: string; itemId: string; supply: string };
};

export type ItemPagePart = keyof ItemPagePartProps;

const parts: {
  [P in ItemPagePart]?: ComponentType<ItemPagePartProps[P]>;
} = {};

export function registerItemPagePart<P extends ItemPagePart>(
  part: P,
  component: ComponentType<ItemPagePartProps[P]>,
) {
  (parts as Record<P, ComponentType<ItemPagePartProps[P]>>)[part] = component;
}

export function getItemPagePart<P extends ItemPagePart>(
  part: P,
): ComponentType<ItemPagePartProps[P]> | null {
  return (parts[part] as ComponentType<ItemPagePartProps[P]>) ?? null;
}

/** Test helper. */
export function resetItemPageParts() {
  for (const key of Object.keys(parts) as ItemPagePart[]) delete parts[key];
}

/** The Changes tab of /items: the engineering change list. */
export function ItemChangesList({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const List = getItemPagePart("changesList");
  if (List) return <List workspaceId={workspaceId} />;
  return (
    <EmptyState
      icon={<FileDiff aria-hidden />}
      title={t("items:changes.emptyTitle")}
      description={t("items:changes.emptyDescription")}
    />
  );
}
