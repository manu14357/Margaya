import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Blocks,
  Building2,
  ClipboardCheck,
  FolderKanban,
  GitBranch,
  Globe,
  Inbox,
  KeyRound,
  LayoutGrid,
  Mail,
  MessageSquareHeart,
  MonitorPlay,
  Plug,
  Ruler,
  Search,
  ServerCog,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PanelHint,
  PanelSection,
  ProjectTile,
} from "@/components/context-panel/panel-primitives";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select";
import { SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import useGetConfig from "@/hooks/queries/config/use-get-config";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { authClient } from "@/lib/auth-client";
import { cn } from "@/lib/cn";
import { INSTANCE_PAGE_PATHS } from "@/lib/instance-settings";
import {
  type SettingsGroupId,
  searchSettings,
  WORKSPACE_AREA_GROUPS,
} from "./settings-catalog";
import { useSettingsCatalog } from "./use-settings-catalog";

export type SettingsArea =
  | "overview"
  | "account"
  | "workspace"
  | "project"
  | "instance";

/** Settings' front page: every group as a card, with search. */
export const SETTINGS_OVERVIEW_PATH = "/dashboard/settings";

type NavItem = {
  id: string;
  label: string;
  icon: LucideIcon;
  to: string;
  active: boolean;
  disabled?: boolean;
};

/** A titled run of pages; the first group of an area carries its name. */
export type NavGroup = { id: string; label: string; items: NavItem[] };

const PROJECT_SEGMENTS = [
  "general",
  "features",
  "workflow",
  "estimates",
  "intake",
  "inspections",
  "integrations",
  "visibility",
  "wallboards",
  "trash",
] as const;

// Members lives at the workspace's own URL (links and bookmarks use it), but
// it is a workspace setting and renders in the settings frame.
const MEMBERS_PATH = /^\/dashboard\/workspace\/[^/]+\/members\/?$/;

export function isWorkspaceMembersPath(pathname: string) {
  return MEMBERS_PATH.test(pathname);
}

/** The settings area a pathname belongs to. */
export function settingsAreaFromPath(pathname: string): SettingsArea {
  if (pathname.replace(/\/+$/, "") === SETTINGS_OVERVIEW_PATH) {
    return "overview";
  }
  if (
    pathname.startsWith("/dashboard/settings/workspace") ||
    isWorkspaceMembersPath(pathname)
  )
    return "workspace";
  if (pathname.startsWith("/dashboard/settings/projects")) return "project";
  if (pathname.startsWith("/dashboard/settings/instance")) return "instance";
  return "account";
}

/** The project id and segment of a project settings pathname. */
export function projectSettingsFromPath(pathname: string) {
  const match = pathname.match(
    /^\/dashboard\/settings\/projects\/([^/]+)(?:\/([^/]+))?/,
  );
  return { projectId: match?.[1] ?? "", segment: match?.[2] ?? "general" };
}

/** The label each area has everywhere: area rows, tabs and the top bar. */
export function useSettingsAreaLabels(): Record<SettingsArea, string> {
  const { t } = useTranslation();
  return {
    overview: t("settings:hub.overview.nav"),
    account: t("settings:account"),
    workspace: t("navigation:page.settingsWorkspaceTab"),
    project: t("navigation:sidebar.projects"),
    instance: t("navigation:page.settingsInstanceTab"),
  };
}

/**
 * Everything the settings navigation shows for the current path: the four
 * areas, the active area's pages in groups and, for project settings, the
 * project.
 */
export function useSettingsNav() {
  const { t } = useTranslation();
  const areaLabels = useSettingsAreaLabels();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { data: session } = authClient.useSession();
  // Instance admins only; the API re-checks the role on every call.
  const isInstanceAdmin = session?.user?.role === "admin";
  const { data: workspace } = useActiveWorkspace();
  const { canManageWallboards, isCheckingPermissions, isGuest } =
    useWorkspacePermission();
  const { data: config } = useGetConfig();
  // Workspace and account pages, and what search finds (settings-catalog).
  const catalog = useSettingsCatalog();
  const { data: projects, isFetching: isFetchingProjects } = useGetProjects({
    workspaceId: workspace?.id ?? "",
  });

  const area = settingsAreaFromPath(pathname);
  const { projectId, segment } = projectSettingsFromPath(pathname);
  const found = projects?.find((candidate) => candidate.id === projectId);
  // While the list reloads (after a save, or while the workspace resolves)
  // the picker keeps the project it showed instead of "Select project".
  const shownProject = useRef(found);
  if (found) shownProject.current = found;
  const project =
    found ??
    (shownProject.current?.id === projectId && (!projects || isFetchingProjects)
      ? shownProject.current
      : undefined);

  const areas: NavItem[] = [
    {
      id: "overview",
      label: areaLabels.overview,
      icon: LayoutGrid,
      to: SETTINGS_OVERVIEW_PATH,
      active: area === "overview",
    },
    {
      id: "account",
      label: areaLabels.account,
      icon: UserRound,
      to: "/dashboard/settings/account/information",
      active: area === "account",
    },
    // A guest has only their account here (see NotForGuests).
    ...(isGuest
      ? []
      : [
          {
            id: "workspace",
            label: areaLabels.workspace,
            icon: Building2,
            to: "/dashboard/settings/workspace/general",
            active: area === "workspace",
          },
          {
            id: "project",
            label: areaLabels.project,
            icon: FolderKanban,
            to: "/dashboard/settings/projects",
            active: area === "project",
            disabled: projects?.length === 0,
          },
        ]),
    ...(isInstanceAdmin
      ? [
          {
            id: "instance",
            label: areaLabels.instance,
            icon: ServerCog,
            to: "/dashboard/settings/instance/general",
            active: area === "instance",
          },
        ]
      : []),
  ];

  const exact = (to: string) => pathname === to;
  const withActive = (
    items: Omit<NavItem, "active">[],
    isActive: (item: Omit<NavItem, "active">) => boolean = (item) =>
      exact(item.to),
  ): NavItem[] => items.map((item) => ({ ...item, active: isActive(item) }));
  let groups: NavGroup[] = [];
  let areaLabel = "";

  if (area === "account" || area === "workspace") {
    const webhooksPath = "/dashboard/settings/workspace/webhooks";
    const isActive = (item: Omit<NavItem, "active">) =>
      exact(item.to) ||
      // Webhooks stays active on a webhook's detail page.
      (item.to === webhooksPath && pathname.startsWith(`${webhooksPath}/`)) ||
      (item.id === "members" && isWorkspaceMembersPath(pathname));
    const shown: readonly SettingsGroupId[] =
      area === "account" ? ["account"] : WORKSPACE_AREA_GROUPS;
    areaLabel =
      area === "account"
        ? areaLabels.account
        : (workspace?.name ?? areaLabels.workspace);
    groups = catalog.groups
      .filter((group) => shown.includes(group.id))
      .map((group) => ({
        id: group.id,
        label: group.label,
        items: withActive(
          group.entries
            .filter((entry) => !entry.searchOnly)
            .map(({ id, label, icon, to }) => ({ id, label, icon, to })),
          isActive,
        ),
      }));
  } else if (area === "project") {
    areaLabel = project?.name ?? areaLabels.project;
    const labels: Record<(typeof PROJECT_SEGMENTS)[number], string> = {
      general: t("settings:projectGeneral.title"),
      features: t("settings:projectFeatures.title"),
      visibility: t("settings:projectPublish.title"),
      wallboards: t("wallboard:settings.title"),
      integrations: t("settings:projectIntegrations.title"),
      workflow: t("settings:projectWorkflow.title"),
      estimates: t("settings:projectEstimates.title"),
      intake: t("settings:projectIntake.title"),
      inspections: t("inspections:settings.title"),
      trash: t("settings:trash.projectTitle"),
    };
    const icons: Record<(typeof PROJECT_SEGMENTS)[number], LucideIcon> = {
      general: Settings,
      features: Blocks,
      visibility: Globe,
      wallboards: MonitorPlay,
      integrations: Plug,
      workflow: GitBranch,
      estimates: Ruler,
      intake: Inbox,
      inspections: ClipboardCheck,
      trash: Trash2,
    };
    groups = [
      {
        id: "project",
        label: areaLabel,
        // Checklists show only while the project's Inspections feature is
        // on, so the page stays out of the way until someone uses it.
        // Wallboards show only to people who may manage them.
        items: PROJECT_SEGMENTS.filter(
          (id) =>
            (id !== "inspections" ||
              project?.inspectionsEnabled === true ||
              segment === id) &&
            (id !== "wallboards" ||
              (!isCheckingPermissions && canManageWallboards()) ||
              segment === id),
        ).map((id) => ({
          id,
          label: labels[id],
          icon: icons[id],
          to: project
            ? `/dashboard/settings/projects/${project.id}/${id}`
            : "/dashboard/settings/projects",
          active: Boolean(project) && segment === id,
          disabled: !project,
        })),
      },
    ];
  } else if (area === "overview") {
    areaLabel = areaLabels.overview;
  } else {
    areaLabel = config?.instanceName ?? areaLabels.instance;
    const page = (
      id: keyof typeof INSTANCE_PAGE_PATHS,
      icon: LucideIcon,
      label: string,
    ) => ({ id, icon, label, to: INSTANCE_PAGE_PATHS[id] });
    groups = [
      {
        id: "instance",
        label: areaLabel,
        items: withActive([
          page("general", Settings, t("instanceAdmin:nav.general")),
          page("users", Users, t("accountSecurity:platform.users.nav")),
          page("admins", ShieldCheck, t("instanceAdmin:nav.admins")),
          page("workspaces", Building2, t("instanceAdmin:nav.workspaces")),
          page("publicBoards", Globe, t("instanceAdmin:nav.publicBoards")),
          page(
            "feedback",
            MessageSquareHeart,
            t("settings:feedback.admin.nav"),
          ),
        ]),
      },
      {
        id: "setup",
        label: t("settings:nav.groupServer"),
        items: withActive([
          page(
            "authentication",
            KeyRound,
            t("instanceAdmin:nav.authentication"),
          ),
          page("email", Mail, t("instanceAdmin:nav.email")),
          page("ai", Sparkles, t("instanceAdmin:nav.ai")),
          page("integrations", Plug, t("instanceAdmin:nav.integrations")),
          page("health", Activity, t("instanceAdmin:nav.health")),
        ]),
      },
    ];
  }

  groups = groups.filter((group) => group.items.length > 0);
  const items = groups.flatMap((group) => group.items);

  return {
    area,
    areas,
    areaLabel,
    catalog,
    groups,
    items,
    projects,
    project,
    segment,
  };
}

type SettingsNavState = ReturnType<typeof useSettingsNav>;

function ProjectPicker({
  nav,
  className,
}: {
  nav: SettingsNavState;
  className?: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { projects, project, segment } = nav;
  const nextSegment = (PROJECT_SEGMENTS as readonly string[]).includes(segment)
    ? segment
    : "general";

  return (
    <Select
      value={project?.id ?? ""}
      onValueChange={(projectId) => {
        if (!projectId) return;
        void navigate({
          to: `/dashboard/settings/projects/${projectId}/${nextSegment}`,
        });
      }}
    >
      <SelectTrigger
        size="sm"
        aria-label={t("navigation:projectSettings.projectLabel")}
        className={cn("font-normal", className)}
      >
        <span className="flex min-w-0 items-center gap-2">
          {project && <ProjectTile icon={project.icon} seed={project.id} />}
          <span className="truncate text-foreground">
            {project?.name ||
              (projects && projects.length === 0
                ? t("settings:projectSwitcher.noProjects")
                : t("settings:projectSwitcher.selectProject"))}
          </span>
        </span>
      </SelectTrigger>
      <SelectContent
        side="bottom"
        align="start"
        sideOffset={6}
        alignItemWithTrigger={false}
        className="w-(--anchor-width) min-w-56"
      >
        {projects?.map((candidate) => (
          <SelectItem key={candidate.id} value={candidate.id}>
            <span className="flex min-w-0 items-center gap-2">
              <ProjectTile icon={candidate.icon} seed={candidate.id} />
              <span className="truncate">{candidate.name}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function PanelNavLink({ item }: { item: NavItem }) {
  const Icon = item.icon;
  const content = (
    <>
      <Icon className="size-4 opacity-75" />
      <span className="min-w-0 flex-1 truncate">{item.label}</span>
    </>
  );
  return (
    <SidebarMenuItem>
      {item.disabled ? (
        <SidebarMenuButton disabled>{content}</SidebarMenuButton>
      ) : (
        <SidebarMenuButton
          isActive={item.active}
          render={<Link to={item.to} />}
        >
          {content}
        </SidebarMenuButton>
      )}
    </SidebarMenuItem>
  );
}

/**
 * The active settings area's pages, shown in the context panel under the
 * area rows (see ContextPanelSlot), in titled groups. The search box above
 * them looks through every settings page (settings-catalog).
 */
export function SettingsPanelNav() {
  const { t } = useTranslation();
  const nav = useSettingsNav();
  const navigate = useNavigate();
  const [term, setTerm] = useState("");
  const results = searchSettings(nav.catalog.groups, term);

  return (
    <nav
      aria-label={t("settings:nav.label")}
      className="border-t pt-1"
      data-tip="settings.nav"
    >
      {/* The overview has its own, larger search box: one box per screen. */}
      {nav.area !== "overview" && (
        <div className="px-3 pt-2 pb-1">
          <SettingsSearchField
            value={term}
            onChange={setTerm}
            onSubmit={() => {
              const first = results[0];
              if (!first) return;
              setTerm("");
              void navigate({ to: first.to });
            }}
          />
        </div>
      )}
      {term.trim() && nav.area !== "overview" ? (
        <PanelSection label={t("settings:hub.search.results")}>
          {results.length === 0 ? (
            <PanelHint>{t("settings:hub.search.empty")}</PanelHint>
          ) : (
            results.slice(0, 12).map((entry) => (
              <SidebarMenuItem key={`${entry.group}-${entry.id}`}>
                <SidebarMenuButton
                  render={<Link to={entry.to} onClick={() => setTerm("")} />}
                >
                  <entry.icon className="size-4 opacity-75" />
                  <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                  <span className="max-w-24 shrink-0 truncate text-muted-foreground text-xs">
                    {entry.groupLabel}
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))
          )}
        </PanelSection>
      ) : (
        <>
          {nav.area === "project" && (
            <div className="px-3 pt-2 pb-1">
              <ProjectPicker nav={nav} className="w-full" />
            </div>
          )}
          {nav.groups.map((group) => (
            <PanelSection
              key={group.id}
              label={<span className="truncate">{group.label}</span>}
            >
              {group.items.map((item) => (
                <PanelNavLink key={item.id} item={item} />
              ))}
            </PanelSection>
          ))}
          {nav.area === "project" && !nav.project && (
            <PanelSection>
              <PanelHint>{t("settings:nav.pickProject")}</PanelHint>
            </PanelSection>
          )}
        </>
      )}
    </nav>
  );
}

/** The settings search box: Enter opens the first page found, Esc clears. */
export function SettingsSearchField({
  value,
  onChange,
  onSubmit,
  autoFocus,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  autoFocus?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div className={cn("relative", className)} data-tip="settings.search">
      <Search
        aria-hidden
        className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
      />
      <input
        type="search"
        value={value}
        // biome-ignore lint/a11y/noAutofocus: the overview opens to search on purpose
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onSubmit();
          } else if (event.key === "Escape" && value) {
            event.preventDefault();
            onChange("");
          }
        }}
        placeholder={t("settings:hub.search.placeholder")}
        aria-label={t("settings:hub.search.label")}
        className="h-8 w-full rounded-md border border-input bg-background ps-8 pe-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t("settings:hub.search.clear")}
          className="absolute end-1 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-9"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function AreaTab({ item }: { item: NavItem }) {
  const Icon = item.icon;
  return (
    <Button
      variant={item.active ? "secondary" : "ghost"}
      size="xs"
      disabled={item.disabled}
      aria-current={item.active ? "page" : undefined}
      className={cn(
        "shrink-0 gap-1.5 font-normal",
        item.active ? "text-foreground" : "text-muted-foreground",
      )}
      render={item.disabled ? undefined : <Link to={item.to} />}
    >
      <Icon className="size-3.5" />
      {item.label}
    </Button>
  );
}

/**
 * The area's pages as a row of tabs, every page one click away. Groups (for
 * example Instance and Server) are split by a thin divider; the row scrolls
 * sideways when it doesn't fit, with the current page kept in view.
 */
function PageTabs({ nav }: { nav: SettingsNavState }) {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLElement>(null);
  const activeId = nav.items.find((item) => item.active)?.id;
  const pageCount = nav.items.length;

  // Pages join the row as rights and apps load, which moves the current one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs again when the row grows
  useEffect(() => {
    if (!activeId) return;
    const active = rowRef.current?.querySelector<HTMLElement>(
      '[aria-current="page"]',
    );
    active?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeId, pageCount]);

  return (
    <nav
      ref={rowRef}
      aria-label={t("settings:nav.pageLabel")}
      // On touch the padding holds the tabs' 44px hit areas, which the
      // scroller would otherwise clip.
      className="flex min-w-0 items-center gap-1 overflow-x-auto pointer-coarse:-my-2 pointer-coarse:py-2"
    >
      {nav.groups.map((group, index) => (
        <Fragment key={group.id}>
          {index > 0 && (
            <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
          )}
          {group.items.map((item) => (
            <AreaTab key={item.id} item={item} />
          ))}
        </Fragment>
      ))}
    </nav>
  );
}

/**
 * The same navigation under the top bar, for when the context panel is
 * closed (phones, or the panel toggled off): the areas as tabs, then the
 * project (for project settings) as a menu and the area's pages as tabs.
 */
export function SettingsInlineNav() {
  const { t } = useTranslation();
  const nav = useSettingsNav();

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-b bg-background px-2 py-1.5 pointer-coarse:gap-4 md:px-3">
      <nav
        aria-label={t("settings:nav.areas")}
        data-tip="settings.nav"
        // On touch the padding holds the tabs' 44px hit areas, which the
        // scroller would otherwise clip.
        className="flex items-center gap-1 overflow-x-auto pointer-coarse:-my-2 pointer-coarse:py-2"
      >
        {nav.areas.map((item) => (
          <AreaTab key={item.id} item={item} />
        ))}
      </nav>
      {nav.area === "project" && (
        <ProjectPicker nav={nav} className="w-full min-w-0 sm:w-72" />
      )}
      {nav.items.length > 0 && <PageTabs nav={nav} />}
    </div>
  );
}
