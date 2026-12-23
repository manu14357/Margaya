import type { AppKey } from "@margaya/apps";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import useGetConfig from "@/hooks/queries/config/use-get-config";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { authClient } from "@/lib/auth-client";
import {
  buildSettingsCatalog,
  type ModuleAccess,
  type SettingsCatalogContext,
} from "./settings-catalog";

type Permissions = ReturnType<typeof useWorkspacePermission>;

/**
 * Who may read and who may change each module's settings: reading needs the
 * module's own read right (what its settings route asks for), changing what
 * its save route asks for.
 */
export function moduleSettingsAccess(
  p: Permissions,
): Record<AppKey, ModuleAccess> {
  const settings = p.canManageWebhooks();
  return {
    items: { read: p.canReadItems(), edit: p.canManageItemSettings() },
    production: { read: p.canReadWorkOrders(), edit: settings },
    scheduling: {
      read: p.canReadSchedule(),
      // Working hours need calendar:manage, the plan's rules the settings
      // right; the page itself greys out the part a person can't change.
      edit: settings || p.canManageCalendars(),
    },
    inventory: { read: p.canReadStock(), edit: settings },
    lots: { read: p.canReadLots(), edit: settings },
    purchasing: { read: p.canReadSuppliers(), edit: settings },
    sales: { read: p.canReadSalesQuotes(), edit: settings },
    service: { read: p.canReadServiceJobs(), edit: settings },
    quality: { read: p.canReadQualityIssues(), edit: settings },
    maintenance: {
      read: p.canReadMaintenance(),
      edit: p.canDeleteMaintenance(),
    },
    people: { read: p.canReadPeople(), edit: p.canUpdatePeople() },
    // Anyone in the workspace reads the currency and lock date.
    costing: { read: true, edit: settings },
    planning: { read: p.canReadPlanning(), edit: p.canUpdatePlanning() },
    training: { read: p.canReadTraining(), edit: settings },
  };
}

/** The settings pages this person may open, grouped (settings-catalog.ts). */
export function useSettingsCatalog() {
  const { t } = useTranslation();
  const { data: session } = authClient.useSession();
  const { data: workspace } = useActiveWorkspace();
  const workspaceId = workspace?.id ?? null;
  const permissions = useWorkspacePermission();
  const { data: config } = useGetConfig();
  const ai = useAiAvailability();
  const apps = useWorkspaceApps(workspaceId ?? undefined);
  const { data: projects } = useGetProjects({ workspaceId: workspaceId ?? "" });
  const checking = permissions.isCheckingPermissions;

  const ctx: SettingsCatalogContext = {
    workspaceId,
    isGuest: permissions.isGuest,
    // Instance admins only; the API re-checks the role on every call.
    isInstanceAdmin: session?.user?.role === "admin",
    canManageSettings: !checking && permissions.canManageWebhooks(),
    canDeleteWorkspace: !checking && permissions.canDeleteWorkspace(),
    canReadAuditLog: !checking && permissions.canReadAuditLog(),
    hasProjects: (projects?.length ?? 0) > 0,
    billingEnabled: Boolean(config?.billingEnabled),
    aiManage: Boolean(ai.data?.instanceEnabled && ai.canManage),
    aiUse: Boolean(ai.data?.instanceEnabled && ai.canUse),
    enabledApps: apps.enabledKeys,
    modules: checking ? {} : moduleSettingsAccess(permissions),
    canReadPrinting: !checking && permissions.canReadPrinting(),
  };
  const key = JSON.stringify(ctx);
  // biome-ignore lint/correctness/useExhaustiveDependencies: ctx is rebuilt each render; its JSON is the real dependency
  const groups = useMemo(() => buildSettingsCatalog(ctx, t), [key, t]);
  return {
    groups,
    isLoading: checking || (Boolean(workspaceId) && apps.isPending),
  };
}
