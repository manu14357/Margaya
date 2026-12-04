import { MapPin } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import {
  type FilterOption,
  type FilterSubject,
  type FilterSubjectContext,
  registerFilterSubject,
} from "@/components/task-filters/subjects/registry";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { NONE_VALUE } from "@/lib/task-query/model";
import { AssetKindIcon } from "./asset-badges";

/** "Asset or location" in the filter menu, for people who read the register. */
export function useAssetFilterSubjects(
  context: FilterSubjectContext,
): FilterSubject[] {
  const { t } = useTranslation();
  const { canReadAssets } = useWorkspacePermission();
  const readable = canReadAssets();
  const projectId =
    context.scope.kind === "project" ? context.scope.projectId : undefined;
  const { data, isLoading } = useAssets(
    context.workspaceId,
    projectId ? { projectId } : {},
    readable && context.isActive("asset"),
  );
  return useMemo(() => {
    if (!readable) return [];
    const options: FilterOption[] = [
      { value: NONE_VALUE, label: t("assets:filter.none") },
      ...(data?.items ?? []).map((item) => ({
        value: item.id,
        label: `${item.code} · ${item.name}`,
        icon: <AssetKindIcon kind={item.kind} />,
        section:
          item.kind === "location"
            ? t("assets:filter.locations")
            : t("assets:filter.assets"),
      })),
    ];
    return [
      {
        id: "asset",
        key: "asset",
        label: t("assets:filter.label"),
        icon: MapPin,
        kind: "set",
        options,
        isLoading,
      },
    ];
  }, [data, isLoading, readable, t]);
}

registerFilterSubject({
  id: "asset",
  order: 90,
  useSubjects: useAssetFilterSubjects,
});
