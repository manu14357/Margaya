import { CircleQuestionMark, Plus } from "lucide-react";
import type { ComponentProps, CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useShell } from "@/components/common/shell-context";
import {
  DESTINATION_META,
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
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { GUEST_DESTINATIONS } from "@/lib/guest-access";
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
    isCheckingPermissions,
    isGuest,
  } = useWorkspacePermission();
  const { data: workspace } = useActiveWorkspace();
  const { data: projects } = useGetProjects({
    workspaceId: workspace?.id ?? "",
  });
  const sidebarLayout = useUserPreferencesStore((state) => state.sidebarLayout);
  // A shared device shows task work only (lib/shared-device.ts).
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
  if (onDevice) return ["projects"];
  return visibleRailItems(sidebarLayout).filter((item) => {
    if (isGuest) {
      return (GUEST_DESTINATIONS as readonly ShellDestination[]).includes(item);
    }
    if (item === "analytics") return showAnalytics;
    if (item === "whiteboards") return showWhiteboards;
    return true;
  });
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
      <span className="line-clamp-2 max-w-full hyphens-auto px-0.5 text-center [overflow-wrap:anywhere]">
        {t(meta.labelKey)}
      </span>
    </button>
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
 * bottom tab bar and the panel drawer take over; it scrolls when the window
 * is too short for every item.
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

  if (!shell) return null;
  const { destination, selectDestination } = shell;

  return (
    <nav
      {...dragRegion}
      aria-label={t("navigation:shell.primary")}
      className="hidden w-16 shrink-0 flex-col items-center gap-1 overflow-y-auto border-sidebar-border border-r bg-sidebar py-2.5 text-sidebar-foreground [scrollbar-width:none] *:shrink-0 min-[520px]:flex [&::-webkit-scrollbar]:hidden"
      style={
        macFrame
          ? {
              width: Math.max(64, titleBar.leftInset),
              paddingTop: SHELL_BAR_HEIGHT,
            }
          : undefined
      }
      data-slot="app-rail"
    >
      {!onDevice && (
        <div className="mb-2">
          <WorkspaceSwitcher />
        </div>
      )}

      {destinations.map((id) => (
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
      ))}

      <span className="flex-1" />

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
            className="relative mb-1 flex size-10 pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 cursor-pointer items-center justify-center rounded-xl bg-primary text-primary-foreground outline-hidden transition-transform hover:-translate-y-px focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar active:translate-y-0"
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
              className="relative mt-1 cursor-pointer rounded-full pointer-coarse:after:absolute pointer-coarse:after:-inset-1.5 outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ShellUserAvatar />
            </button>
          }
        />
      )}
    </>
  );
}
