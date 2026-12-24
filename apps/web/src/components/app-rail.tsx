import { CircleQuestionMark, Plus } from "lucide-react";
import {
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
} from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/common/shell-context";
import {
  DESTINATION_META,
  isModuleDestination,
  type ShellDestination,
} from "@/components/common/shell-destinations";
import {
  CreateMenu,
  HelpMenu,
  ShellUserAvatar,
  UserMenu,
} from "@/components/common/shell-menus";
import { useInboxBadge } from "@/components/common/use-shell-badges";
import {
  SHELL_BAR_HEIGHT,
  useDesktopDragRegion,
  useDesktopTitleBar,
} from "@/components/desktop/desktop-title-bar";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { shortcuts } from "@/constants/shortcuts";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useNavigableModules } from "@/hooks/use-navigable-modules";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { GUEST_DESTINATIONS } from "@/lib/guest-access";
import {
  APP_GROUP_LABEL_KEYS,
  DIVIDER_ONLY_GROUPS,
  groupRailDestinations,
  orderRailDestinations,
} from "@/lib/rail-groups";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { visibleRailItems } from "@/lib/sidebar-layout";
import { showWhiteboardsDestination } from "@/lib/whiteboards/workspace-whiteboards";
import { useUserPreferencesStore } from "@/store/user-preferences";

/**
 * The destinations on the rail, top to bottom, in the user's own order and
 * without the ones they hid (Settings sits at the foot).
 */
export function useRailDestinations(): ShellDestination[] {
  const {
    canReadAnalytics,
    canReadWhiteboards,
    cannotReadProjects,
    cannotReadTasks,
    isCheckingPermissions,
    isGuest,
  } = useWorkspacePermission();
  const { data: workspace } = useActiveWorkspace();
  const { data: projects } = useGetProjects({
    workspaceId: workspace?.id ?? "",
  });
  const sidebarLayout = useUserPreferencesStore((state) => state.sidebarLayout);
  const modules = useNavigableModules(workspace?.id);
  // A shared device shows task work, and the floor side of Maintenance,
  // Inventory and Production when they are on (lib/shared-device.ts).
  const onDevice = useSharedDeviceMode();
  // Shown once the permission check settles, so it never flashes.
  const showAnalytics = !isCheckingPermissions && canReadAnalytics();
  // Whiteboards also wait for a project that has them on.
  const showWhiteboards = showWhiteboardsDestination({
    isGuest,
    isCheckingPermissions,
    canRead: canReadWhiteboards(),
    projects,
  });
  if (onDevice)
    return [
      "projects",
      ...(["maintenance", "inventory", "production"] as const).filter((item) =>
        modules.has(item),
      ),
    ];
  // Work tools first, then the plant apps by group (lib/rail-groups.ts).
  return orderRailDestinations(
    visibleRailItems(sidebarLayout).filter((item) => {
      if (isGuest) {
        return (GUEST_DESTINATIONS as readonly ShellDestination[]).includes(
          item,
        );
      }
      if (item === "projects") return !cannotReadProjects();
      if (item === "my-work") return !cannotReadTasks();
      if (item === "analytics") return showAnalytics;
      if (item === "whiteboards") return showWhiteboards;
      if (isModuleDestination(item)) return modules.has(item);
      return true;
    }),
  );
}

export function RailBadge({
  count,
  label,
  className,
}: {
  count: number;
  label: string;
  className?: string;
}) {
  if (count <= 0) return null;
  return (
    <span
      role="img"
      aria-label={label}
      className={cn(
        "absolute -top-1 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-destructive px-1 font-semibold text-[10px] text-background tabular-nums leading-none ring-2 ring-sidebar",
        className,
      )}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

const railButton =
  "group/rail relative flex w-14 cursor-pointer flex-col items-center gap-0.5 rounded-lg py-1 font-medium text-[11px] text-sidebar-foreground leading-3 outline-hidden transition-colors hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current=page]:text-sidebar-accent-foreground";

// `--rail-area` is the item's area hue: the icon wears it, and the active
// item's pill is a soft tint of it.
const railIcon =
  "relative flex h-7 w-9 items-center justify-center rounded-full text-(--rail-area) transition-colors group-hover/rail:bg-[color-mix(in_oklab,var(--rail-area)_9%,transparent)] group-aria-[current=page]/rail:bg-[color-mix(in_oklab,var(--rail-area)_16%,transparent)] [&>svg]:size-[18px]";

/** One word over nine letters needs the smaller size to stay on one line. */
const hasLongWord = (label: string) =>
  label.split(/\s+/).some((word) => word.length > 9);

function RailItem({
  destination,
  active,
  badge,
  onSelect,
}: {
  destination: ShellDestination;
  active: boolean;
  badge?: ReactNode;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  const meta = DESTINATION_META[destination];
  const Icon = meta.icon;
  const label = t(meta.labelKey);

  return (
    <button
      type="button"
      className={railButton}
      aria-current={active ? "page" : undefined}
      onClick={onSelect}
      data-destination={destination}
      style={{ "--rail-area": meta.color } as CSSProperties}
    >
      {active && (
        <span
          aria-hidden
          className="absolute top-2 -left-1 h-5 w-[3px] rounded-r-full bg-sidebar-primary"
        />
      )}
      <span className={railIcon}>
        <Icon strokeWidth={active ? 2 : 1.75} />
        {badge}
      </span>
      <span
        className={cn(
          "line-clamp-2 w-16 hyphens-auto px-0.5 text-center [overflow-wrap:anywhere]",
          hasLongWord(label) && "text-[10px] tracking-tight",
        )}
      >
        {label}
      </span>
    </button>
  );
}

/**
 * A plant group's heading on the rail: a short label (Make, Stock …) where
 * the window is tall enough, a thin divider on short windows and for groups
 * whose one app already says the name. The group's own aria-label names it.
 */
function RailGroupHeading({ label }: { label: string | null }) {
  return (
    <div
      aria-hidden
      className="flex w-full flex-col items-center pt-1.5 pb-0.5"
      data-slot="rail-group-heading"
    >
      {label ? (
        <>
          <span className="max-w-14 truncate font-semibold text-[9px] text-muted-foreground/80 uppercase leading-3 tracking-wider [@media(max-height:719px)]:hidden">
            {label}
          </span>
          <span className="hidden h-px w-7 bg-sidebar-border [@media(max-height:719px)]:block" />
        </>
      ) : (
        <span className="h-px w-7 bg-sidebar-border" />
      )}
    </div>
  );
}

function RailIconButton(props: ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "group/rail relative flex size-10 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 cursor-pointer items-center justify-center rounded-lg text-sidebar-foreground outline-hidden transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring data-popup-open:bg-sidebar-accent [&>svg]:size-[18px]",
        props.className,
      )}
    />
  );
}

/**
 * The 64px rail: the workspace, the global destinations, then Create, Help,
 * Settings and the avatar. Hidden under 520px (`RAIL_BREAKPOINT`), where the
 * bottom tab bar and the panel drawer take over; the destinations scroll,
 * with a shadow at the edge they continue past, when the window is too short.
 */
export function AppRail() {
  const { t } = useTranslation();
  const shell = useShell();
  const destinations = useRailDestinations();
  const inbox = useInboxBadge();
  // On a shared device: no workspace switching, creating, help, settings or
  // account menu; the device bar holds the person and Switch person.
  const onDevice = useSharedDeviceMode();
  // Desktop app, frameless window: the rail's empty space moves the window,
  // the avatar moves to the top bar, and on macOS the traffic lights sit in
  // a top row of their own, as wide as they need.
  const titleBar = useDesktopTitleBar();
  const dragRegion = useDesktopDragRegion();
  const macFrame = titleBar?.platform === "macos";

  const listRef = useRef<HTMLDivElement>(null);
  const { sections, showHeadings } = groupRailDestinations(destinations);
  const current = shell?.destination;
  const itemCount = destinations.length;
  // Modules join the list once they load, so the current one is brought into
  // view again when it grows.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-destination="${current}"]`)
      ?.scrollIntoView?.({ block: "nearest" });
  }, [current, itemCount]);

  if (!shell) return null;
  const { destination, selectDestination } = shell;

  return (
    <nav
      {...dragRegion}
      aria-label={t("navigation:shell.primary")}
      className="hidden w-16 shrink-0 flex-col items-center gap-1 border-sidebar-border border-r bg-sidebar py-2.5 text-sidebar-foreground min-[520px]:flex"
      style={
        macFrame
          ? {
              width: Math.max(64, titleBar.leftInset),
              paddingTop: SHELL_BAR_HEIGHT,
            }
          : undefined
      }
      data-slot="app-rail"
      data-tip="shell.rail"
    >
      {!onDevice && (
        <div className="mb-2">
          <WorkspaceSwitcher />
        </div>
      )}

      {/* Only the destinations scroll: with many modules on a short screen,
          Create, Settings and the account stay in reach. */}
      <div
        ref={listRef}
        {...dragRegion}
        className="rail-scroll flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto overflow-x-hidden [scrollbar-width:none] *:shrink-0 [&::-webkit-scrollbar]:hidden"
      >
        {sections.map((section) => {
          const items = section.items.map((id) => (
            <RailItem
              key={id}
              destination={id}
              active={destination === id}
              onSelect={() => selectDestination(id)}
              badge={
                id === "inbox" ? (
                  <RailBadge count={inbox.count} label={inbox.label} />
                ) : undefined
              }
            />
          ));
          if (!showHeadings || section.group === "work") return items;
          const label = t(APP_GROUP_LABEL_KEYS[section.group]);
          return (
            <fieldset
              key={section.group}
              aria-label={label}
              data-rail-group={section.group}
              className="m-0 flex w-full min-w-0 flex-col items-center gap-1 border-0 p-0 *:shrink-0"
            >
              <RailGroupHeading
                label={DIVIDER_ONLY_GROUPS.has(section.group) ? null : label}
              />
              {items}
            </fieldset>
          );
        })}
      </div>

      {onDevice ? null : (
        <RailFooter
          active={destination === "settings"}
          onSettings={() => selectDestination("settings")}
          showUserMenu={!titleBar}
        />
      )}
    </nav>
  );
}

function RailFooter({
  active,
  onSettings,
  showUserMenu,
}: {
  active: boolean;
  onSettings: () => void;
  showUserMenu: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <CreateMenu
        trigger={
          <button
            type="button"
            aria-label={t("navigation:shell.create")}
            title={`${t("navigation:shell.create")} (${shortcuts.task.prefix} ${shortcuts.task.create})`}
            className="relative mt-1 mb-1 flex size-10 shrink-0 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground outline-hidden transition-transform hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar active:translate-y-0"
          >
            <Plus className="size-5" />
          </button>
        }
      />
      <HelpMenu
        trigger={
          <RailIconButton
            aria-label={t("navigation:shell.help")}
            title={t("navigation:shell.help")}
          >
            <CircleQuestionMark strokeWidth={1.75} />
          </RailIconButton>
        }
      />
      <RailItem destination="settings" active={active} onSelect={onSettings} />
      {showUserMenu && (
        <UserMenu
          trigger={
            <button
              type="button"
              aria-label={t("navigation:shell.account")}
              className="relative mt-1 shrink-0 cursor-pointer rounded-full pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ShellUserAvatar />
            </button>
          }
        />
      )}
    </>
  );
}
