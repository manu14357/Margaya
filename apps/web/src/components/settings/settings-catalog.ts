import { type AppKey, isManufacturingApp } from "@margaya/apps";
import type { TFunction } from "i18next";
import type { LucideIcon } from "lucide-react";
import {
  AppWindow,
  ArchiveRestore,
  BadgeCheck,
  Bell,
  Bot,
  Briefcase,
  Building2,
  Code,
  CreditCard,
  FileDown,
  FolderKanban,
  Hash,
  KeyRound,
  LockKeyhole,
  MapPin,
  MonitorSmartphone,
  NotebookPen,
  PenLine,
  Plug,
  Printer,
  Puzzle,
  Rocket,
  Ruler,
  Scale,
  ScrollText,
  ServerCog,
  Settings,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  User,
  UserRound,
  Users,
  UsersRound,
  Wand2,
  Webhook,
  Zap,
} from "lucide-react";
import { matchesTerm } from "@/components/command-palette/palette-query";
import { APP_ICONS, APP_NAME_KEYS } from "@/lib/workspace-apps";

// Every settings page in one list: the settings navigation, the Settings
// overview, the settings search and the command palette all read it, so a
// page added here shows up in all four. Each page has a group, a label,
// translated search words and the rule that shows it. A page that needs a
// right to change but not to read is listed for readers too and opens
// read-only ("Only admins can change this").

export const SETTINGS_GROUPS = [
  "workspace",
  "work",
  "manufacturing",
  "security",
  "integrations",
  "account",
  "instance",
] as const;
export type SettingsGroupId = (typeof SETTINGS_GROUPS)[number];

/** The groups of the Workspace area, in the order the navigation shows. */
export const WORKSPACE_AREA_GROUPS: readonly SettingsGroupId[] = [
  "workspace",
  "work",
  "manufacturing",
  "security",
  "integrations",
];

export type SettingsEntry = {
  id: string;
  group: SettingsGroupId;
  label: string;
  /** Extra words the search matches, in the reader's language. */
  keywords: string;
  icon: LucideIcon;
  to: string;
  /** Pages of another area (a project's, the instance's): search only. */
  searchOnly?: boolean;
};

export type SettingsGroup = {
  id: SettingsGroupId;
  label: string;
  description: string;
  icon: LucideIcon;
  entries: SettingsEntry[];
};

/**
 * Module settings, in the order of the rail's groups (Make, Stock, Buy,
 * Sell, Quality, Maintenance, People), then Costing.
 */
export const MODULE_SETTINGS_ORDER = [
  "items",
  "production",
  "scheduling",
  "planning",
  "inventory",
  "lots",
  "purchasing",
  "sales",
  "service",
  "quality",
  "maintenance",
  "people",
  "costing",
] as const satisfies readonly AppKey[];

export type ModuleAccess = { read: boolean; edit: boolean };

/** What decides which pages a person sees; all plain values, for tests. */
export type SettingsCatalogContext = {
  workspaceId: string | null;
  isGuest: boolean;
  isInstanceAdmin: boolean;
  /** workspace:manage_settings. */
  canManageSettings: boolean;
  canDeleteWorkspace: boolean;
  canReadAuditLog: boolean;
  hasProjects: boolean;
  billingEnabled: boolean;
  /** AI is on for the instance and this person has ai:manage / ai:use. */
  aiManage: boolean;
  aiUse: boolean;
  /** Apps switched on for the workspace. */
  enabledApps: readonly AppKey[];
  /** Per module: may read its settings, may change them. */
  modules: Partial<Record<AppKey, ModuleAccess>>;
  /** Printing:read (PDF layouts, labels, printers). */
  canReadPrinting?: boolean;
};

const MODULE_KEYWORD_KEYS: Record<
  (typeof MODULE_SETTINGS_ORDER)[number],
  string
> = {
  items: "settings:hub.keywords.items",
  production: "settings:hub.keywords.production",
  scheduling: "settings:hub.keywords.scheduling",
  planning: "settings:hub.keywords.planning",
  inventory: "settings:hub.keywords.inventory",
  lots: "settings:hub.keywords.lots",
  purchasing: "settings:hub.keywords.purchasing",
  sales: "settings:hub.keywords.sales",
  service: "settings:hub.keywords.service",
  quality: "settings:hub.keywords.quality",
  maintenance: "settings:hub.keywords.maintenance",
  people: "settings:hub.keywords.people",
  costing: "settings:hub.keywords.costing",
};

const GROUP_META: Record<
  SettingsGroupId,
  { label: string; description: string; icon: LucideIcon }
> = {
  workspace: {
    label: "settings:hub.groups.workspace",
    description: "settings:hub.groups.workspaceDescription",
    icon: Building2,
  },
  work: {
    label: "settings:hub.groups.work",
    description: "settings:hub.groups.workDescription",
    icon: Briefcase,
  },
  manufacturing: {
    label: "settings:hub.groups.manufacturing",
    description: "settings:hub.groups.manufacturingDescription",
    icon: APP_ICONS.production,
  },
  security: {
    label: "settings:hub.groups.security",
    description: "settings:hub.groups.securityDescription",
    icon: ShieldCheck,
  },
  integrations: {
    label: "settings:hub.groups.integrations",
    description: "settings:hub.groups.integrationsDescription",
    icon: Plug,
  },
  account: {
    label: "settings:hub.groups.account",
    description: "settings:hub.groups.accountDescription",
    icon: UserRound,
  },
  instance: {
    label: "settings:hub.groups.instance",
    description: "settings:hub.groups.instanceDescription",
    icon: ServerCog,
  },
};

export const WORKSPACE_SETTINGS_PATH = "/dashboard/settings/workspace";

/** The settings page of one module. */
export function moduleSettingsPath(appKey: AppKey) {
  return `${WORKSPACE_SETTINGS_PATH}/${appKey}`;
}

/** Every page this person may open, grouped, in navigation order. */
export function buildSettingsCatalog(
  ctx: SettingsCatalogContext,
  t: TFunction,
): SettingsGroup[] {
  const entries: SettingsEntry[] = [];
  const add = (
    when: boolean,
    entry: Omit<SettingsEntry, "label" | "keywords"> & {
      label: string;
      keywords: string;
    },
  ) => {
    if (when) entries.push(entry);
  };
  const inWorkspace = !ctx.isGuest && Boolean(ctx.workspaceId);
  const anyApp = ctx.enabledApps.length > 0;
  // Sites, units and shared devices serve the plant apps; Costing alone is a
  // work tool (it also prices project time) and needs none of them.
  const plantApp = ctx.enabledApps.some(isManufacturingApp);
  const manage = inWorkspace && ctx.canManageSettings;
  const ws = WORKSPACE_SETTINGS_PATH;

  // Workspace: who it is, who is in it, and its data.
  add(inWorkspace, {
    id: "general",
    group: "workspace",
    label: t("settings:workspaceGeneral.title"),
    keywords: t("settings:hub.keywords.general"),
    icon: Settings,
    to: `${ws}/general`,
  });
  add(inWorkspace, {
    id: "get-started",
    group: "workspace",
    label: t("settings:implementation.title"),
    keywords: t("settings:hub.keywords.getStarted"),
    icon: Rocket,
    to: `${ws}/get-started`,
  });
  add(inWorkspace, {
    id: "members",
    group: "workspace",
    label: t("navigation:sidebar.members"),
    keywords: t("settings:hub.keywords.members"),
    icon: Users,
    to: `/dashboard/workspace/${ctx.workspaceId}/members`,
  });
  add(inWorkspace, {
    id: "groups",
    group: "workspace",
    label: t("settings:groups.title"),
    keywords: t("settings:hub.keywords.groups"),
    icon: UsersRound,
    to: `${ws}/groups`,
  });
  add(inWorkspace && anyApp, {
    id: "numbering",
    group: "workspace",
    label: t("records:numbering.title"),
    keywords: t("settings:hub.keywords.numbering"),
    icon: Hash,
    to: `${ws}/numbering`,
  });
  add(inWorkspace && ctx.billingEnabled, {
    id: "billing",
    group: "workspace",
    label: t("settings:nav.billing"),
    keywords: t("settings:hub.keywords.billing"),
    icon: CreditCard,
    to: `${ws}/billing`,
  });
  add(inWorkspace, {
    id: "exports",
    group: "workspace",
    label: t("settings:workspaceExports.title"),
    keywords: t("settings:hub.keywords.exports"),
    icon: FileDown,
    to: `${ws}/exports`,
  });
  // Backups are the owner's (workspace:delete).
  add(inWorkspace && ctx.canDeleteWorkspace, {
    id: "backups",
    group: "workspace",
    label: t("workspaceBackup:title"),
    keywords: t("settings:hub.keywords.backups"),
    icon: ArchiveRestore,
    to: `${ws}/backups`,
  });
  add(inWorkspace, {
    id: "trash",
    group: "workspace",
    label: t("settings:trash.workspaceNav"),
    keywords: t("settings:hub.keywords.trash"),
    icon: Trash2,
    to: `${ws}/trash`,
  });

  // Work: how projects and tasks run.
  add(inWorkspace && ctx.hasProjects, {
    id: "projects",
    group: "work",
    label: t("settings:hub.projectSettings"),
    keywords: t("settings:hub.keywords.projects"),
    icon: FolderKanban,
    to: "/dashboard/settings/projects",
    searchOnly: true,
  });
  add(inWorkspace, {
    id: "labels",
    group: "work",
    label: t("settings:workspaceLabels.title"),
    keywords: t("settings:hub.keywords.labels"),
    icon: Tag,
    to: `${ws}/labels`,
  });
  add(manage, {
    id: "approvals",
    group: "work",
    label: t("approvalPolicies:title"),
    keywords: t("settings:hub.keywords.approvals"),
    icon: BadgeCheck,
    to: `${ws}/approvals`,
  });
  add(manage, {
    id: "automation",
    group: "work",
    label: t("workspaceRules:title"),
    keywords: t("settings:hub.keywords.automation"),
    icon: Zap,
    to: `${ws}/automation`,
  });
  add(inWorkspace && ctx.aiUse, {
    id: "ai-skills",
    group: "work",
    label: t("ai:skills.navLabel"),
    keywords: t("settings:hub.keywords.aiSkills"),
    icon: Wand2,
    to: `${ws}/ai-skills`,
  });
  add(inWorkspace && ctx.aiUse, {
    id: "ai-memory",
    group: "work",
    label: t("ai:memory.navLabel"),
    keywords: t("settings:hub.keywords.aiMemory"),
    icon: NotebookPen,
    to: `${ws}/ai-memory`,
  });

  // Manufacturing: only while an app is on, so a projects workspace never
  // sees the group.
  add(inWorkspace && plantApp, {
    id: "sites",
    group: "manufacturing",
    label: t("apps:sites.title"),
    keywords: t("settings:hub.keywords.sites"),
    icon: MapPin,
    to: `${ws}/sites`,
  });
  add(inWorkspace && plantApp, {
    id: "units",
    group: "manufacturing",
    label: t("apps:units.title"),
    keywords: t("settings:hub.keywords.units"),
    icon: Ruler,
    to: `${ws}/units`,
  });
  // PDF layouts, label designs, printers and the print queue.
  add(inWorkspace && plantApp && Boolean(ctx.canReadPrinting), {
    id: "printing",
    group: "manufacturing",
    label: t("printing:title"),
    keywords: t("printing:keywords"),
    icon: Printer,
    to: `${ws}/printing`,
  });
  for (const key of MODULE_SETTINGS_ORDER) {
    add(
      inWorkspace &&
        ctx.enabledApps.includes(key) &&
        Boolean(ctx.modules[key]?.read),
      {
        id: key,
        group: isManufacturingApp(key) ? "manufacturing" : "work",
        label: t(APP_NAME_KEYS[key]),
        keywords: t(MODULE_KEYWORD_KEYS[key]),
        icon: APP_ICONS[key],
        to: moduleSettingsPath(key),
      },
    );
  }

  // Security and access.
  add(inWorkspace, {
    id: "roles",
    group: "security",
    label: t("settings:workspaceRoles.title"),
    keywords: t("settings:hub.keywords.roles"),
    icon: Shield,
    to: `${ws}/roles`,
  });
  // Idle lock and proven email domains.
  add(manage, {
    id: "sign-in-security",
    group: "security",
    label: t("settings:signInSecurity.title"),
    keywords: t("settings:signInSecurity.keywords"),
    icon: LockKeyhole,
    to: `${ws}/sign-in-security`,
  });
  add(manage && plantApp, {
    id: "shared-devices",
    group: "security",
    label: t("settings:sharedDevices.title"),
    keywords: t("settings:hub.keywords.sharedDevices"),
    icon: MonitorSmartphone,
    to: `${ws}/shared-devices`,
  });
  // Where electronic signatures are asked, and my signature picture.
  add(inWorkspace && plantApp, {
    id: "signatures",
    group: "security",
    label: t("signatures:settings.title"),
    keywords: t("signatures:keywords"),
    icon: PenLine,
    to: `${ws}/signatures`,
  });
  add(inWorkspace && ctx.aiManage, {
    id: "ai-governance",
    group: "security",
    label: t("ai:governance.navLabel"),
    keywords: t("settings:hub.keywords.aiGovernance"),
    icon: Scale,
    to: `${ws}/ai-governance`,
  });
  add(inWorkspace && ctx.canReadAuditLog, {
    id: "audit-log",
    group: "security",
    label: t("settings:workspaceAuditLog.title"),
    keywords: t("settings:hub.keywords.auditLog"),
    icon: ScrollText,
    to: `${ws}/audit-log`,
  });

  // Integrations.
  add(manage, {
    id: "webhooks",
    group: "integrations",
    label: t("settings:workspaceWebhooks.title"),
    keywords: t("settings:hub.keywords.webhooks"),
    icon: Webhook,
    to: `${ws}/webhooks`,
  });
  // Apps people sign in to with their account.
  add(manage, {
    id: "oauth-apps",
    group: "integrations",
    label: t("settings:oauthApps.title"),
    keywords: t("settings:oauthApps.keywords"),
    icon: AppWindow,
    to: `${ws}/oauth-apps`,
  });
  add(manage, {
    id: "slack",
    group: "integrations",
    label: t("settings:slackApp.workspaceNav"),
    keywords: t("settings:hub.keywords.slack"),
    icon: Plug,
    to: `${ws}/slack`,
  });
  add(manage, {
    id: "extensions",
    group: "integrations",
    label: t("settings:extensions.title"),
    keywords: t("settings:hub.keywords.extensions"),
    icon: Puzzle,
    to: `${ws}/extensions`,
  });
  add(inWorkspace && ctx.aiManage, {
    id: "ai",
    group: "integrations",
    label: t("settings:nav.aiSettings"),
    keywords: t("settings:hub.keywords.ai"),
    icon: Sparkles,
    to: `${ws}/ai`,
  });
  add(inWorkspace && ctx.aiManage, {
    id: "agents",
    group: "integrations",
    label: t("ai:agents.navLabel"),
    keywords: t("settings:hub.keywords.agents"),
    icon: Bot,
    to: `${ws}/agents`,
  });

  // Account: everyone, guests included.
  const account = "/dashboard/settings/account";
  add(true, {
    id: "information",
    group: "account",
    label: t("settings:information"),
    keywords: t("settings:hub.keywords.information"),
    icon: User,
    to: `${account}/information`,
  });
  add(true, {
    id: "preferences",
    group: "account",
    label: t("settings:preferences"),
    keywords: t("settings:hub.keywords.preferences"),
    icon: SlidersHorizontal,
    to: `${account}/preferences`,
  });
  add(true, {
    id: "notifications",
    group: "account",
    label: t("settings:notifications"),
    keywords: t("settings:hub.keywords.notifications"),
    icon: Bell,
    to: `${account}/notifications`,
  });
  add(true, {
    id: "security",
    group: "account",
    label: t("settings:security"),
    keywords: t("settings:hub.keywords.security"),
    icon: KeyRound,
    to: `${account}/security`,
  });
  add(true, {
    id: "developer",
    group: "account",
    label: t("settings:apiKeys"),
    keywords: t("settings:hub.keywords.developer"),
    icon: Code,
    to: `${account}/developer`,
  });
  add(true, {
    id: "account-slack",
    group: "account",
    label: t("settings:slackApp.accountNav"),
    keywords: t("settings:hub.keywords.accountSlack"),
    icon: Plug,
    to: `${account}/slack`,
  });

  // The instance has its own area; search leads into it.
  add(ctx.isInstanceAdmin, {
    id: "instance",
    group: "instance",
    label: t("navigation:page.settingsInstanceTab"),
    keywords: t("settings:hub.keywords.instance"),
    icon: ServerCog,
    to: "/dashboard/settings/instance/general",
    searchOnly: true,
  });

  return SETTINGS_GROUPS.map((id) => ({
    id,
    label: t(GROUP_META[id].label),
    description: t(GROUP_META[id].description),
    icon: GROUP_META[id].icon,
    entries: entries.filter((entry) => entry.group === id),
  })).filter((group) => group.entries.length > 0);
}

export type SettingsSearchResult = SettingsEntry & { groupLabel: string };

/**
 * Pages whose label, group or search words hold every word typed. Label
 * matches come first, those that start with the term before the rest.
 */
export function searchSettings(
  groups: readonly SettingsGroup[],
  term: string,
): SettingsSearchResult[] {
  const needle = term.trim().toLowerCase();
  if (!needle) return [];
  const rank = (entry: SettingsSearchResult) => {
    const label = entry.label.toLowerCase();
    if (label.startsWith(needle)) return 0;
    if (matchesTerm(needle, entry.label)) return 1;
    if (matchesTerm(needle, entry.label, entry.groupLabel)) return 2;
    return 3;
  };
  return groups
    .flatMap((group) =>
      group.entries.map((entry) => ({ ...entry, groupLabel: group.label })),
    )
    .filter((entry) =>
      matchesTerm(needle, entry.label, entry.groupLabel, entry.keywords),
    )
    .map((entry, index) => ({ entry, index, rank: rank(entry) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ entry }) => entry);
}
