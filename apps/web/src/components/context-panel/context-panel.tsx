import { useLocation } from "@tanstack/react-router";
import { CircleQuestionMark, PanelLeftClose } from "lucide-react";
import { Fragment, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useRailDestinations } from "@/components/app-rail";
import { useShell } from "@/components/common/shell-context";
import {
  DESTINATION_META,
  type ShellDestination,
} from "@/components/common/shell-destinations";
import {
  HelpMenu,
  ShellUserAvatar,
  UserMenu,
} from "@/components/common/shell-menus";
import { AnalyticsPanel } from "@/components/context-panel/analytics-panel";
import { HomePanel } from "@/components/context-panel/home-panel";
import { InboxPanel } from "@/components/context-panel/inbox-panel";
import { ModulePanel } from "@/components/context-panel/module-panel";
import { MyWorkPanel } from "@/components/context-panel/my-work-panel";
import { PagesPanel } from "@/components/context-panel/pages-panel";
import { ProjectsPanel } from "@/components/context-panel/projects-panel";
import { SettingsPanel } from "@/components/context-panel/settings-panel";
import { WhiteboardsPanel } from "@/components/context-panel/whiteboards-panel";
import { useDesktopDragRegion } from "@/components/desktop/desktop-title-bar";
import { TrialCard } from "@/components/trial-card";
import { Button } from "@/components/ui/button";
import { KbdSequence } from "@/components/ui/kbd";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "@/components/ui/sheet";
import { useSidebar } from "@/components/ui/sidebar";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { WorkspaceSwitcher } from "@/components/workspace-switcher";
import { shortcuts } from "@/constants/shortcuts";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { cn } from "@/lib/cn";
import {
  APP_GROUP_LABEL_KEYS,
  DIVIDER_ONLY_GROUPS,
  groupRailDestinations,
  railGroupOf,
} from "@/lib/rail-groups";
import { useSharedDeviceMode } from "@/lib/shared-device";

function DestinationBody({
  destination,
  workspaceId,
}: {
  destination: ShellDestination;
  workspaceId: string;
}) {
  switch (destination) {
    case "home":
      return <HomePanel workspaceId={workspaceId} />;
    case "inbox":
      return <InboxPanel workspaceId={workspaceId} />;
    case "my-work":
      return <MyWorkPanel workspaceId={workspaceId} />;
    case "projects":
      return <ProjectsPanel workspaceId={workspaceId} />;
    case "pages":
      return <PagesPanel workspaceId={workspaceId} />;
    case "whiteboards":
      return <WhiteboardsPanel workspaceId={workspaceId} />;
    case "analytics":
      return <AnalyticsPanel workspaceId={workspaceId} />;
    case "quality":
    case "maintenance":
    case "costing":
    case "items":
    case "inventory":
    case "purchasing":
    case "lots":
    case "production":
    case "scheduling":
    case "planning":
    case "sales":
    case "service":
    case "people":
    case "training":
      return <ModulePanel module={destination} workspaceId={workspaceId} />;
    case "settings":
      return <SettingsPanel workspaceId={workspaceId} />;
  }
}

/** Without the rail (under 520px) the drawer lists every destination. */
function DrawerDestinations() {
  const { t } = useTranslation();
  const shell = useShell();
  const destinations = useRailDestinations();
  const onDevice = useSharedDeviceMode();
  const { showHeadings } = groupRailDestinations(destinations);
  if (!shell) return null;

  return (
    <nav
      aria-label={t("navigation:shell.primary")}
      className="grid grid-cols-4 gap-1 border-b px-2 py-2 min-[520px]:hidden"
    >
      {(onDevice ? destinations : [...destinations, "settings" as const]).map(
        (id, index, all) => {
          const meta = DESTINATION_META[id];
          // A plant group starts: its name spans the row (lib/rail-groups.ts).
          // The one-app groups share a row after one divider, as no label
          // should only repeat its app's name (or sit over Settings).
          const group = railGroupOf(id);
          const previous = railGroupOf(all[index - 1] ?? "home");
          const starts =
            showHeadings &&
            id !== "settings" &&
            group !== "work" &&
            previous !== group;
          const heading = starts && !DIVIDER_ONLY_GROUPS.has(group);
          const divider =
            starts &&
            DIVIDER_ONLY_GROUPS.has(group) &&
            !DIVIDER_ONLY_GROUPS.has(previous);
          const Icon = meta.icon;
          const active = shell.destination === id;
          const button = (
            <button
              key={id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => shell.selectDestination(id)}
              className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-md font-medium text-[11px] text-sidebar-foreground outline-hidden hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-[current=page]:bg-sidebar-accent aria-[current=page]:text-sidebar-accent-foreground"
            >
              <Icon
                className="size-4.5"
                strokeWidth={1.75}
                style={{ color: meta.color }}
              />
              {/* Wraps like the rail: "Whiteboards" breaks at its soft
                hyphen instead of being cut to "Whiteboa…" at phone width. */}
              <span className="line-clamp-2 max-w-full hyphens-auto px-0.5 text-center leading-3 [overflow-wrap:anywhere]">
                {t(meta.labelKey)}
              </span>
            </button>
          );
          if (divider) {
            return (
              <Fragment key={id}>
                <div
                  aria-hidden
                  className="col-span-4 mx-1 my-1 h-px bg-sidebar-border"
                />
                {button}
              </Fragment>
            );
          }
          if (!heading) return button;
          return (
            <Fragment key={id}>
              <p className="col-span-4 px-1 pt-1.5 font-semibold text-[10px] text-muted-foreground uppercase tracking-wider">
                {t(APP_GROUP_LABEL_KEYS[group])}
              </p>
              {button}
            </Fragment>
          );
        },
      )}
    </nav>
  );
}

function PanelContents({
  drawer,
  onClose,
  onSlotChange,
}: {
  drawer: boolean;
  onClose: () => void;
  onSlotChange: (element: HTMLElement | null) => void;
}) {
  const { t } = useTranslation();
  const shell = useShell();
  const { data: workspace } = useActiveWorkspace();
  const slotRef = useRef<HTMLDivElement>(null);
  // Part of the desktop app's title bar line (a no-op in a browser).
  const dragRegion = useDesktopDragRegion();
  // A shared device: no workspace switching, account or help menus.
  const onDevice = useSharedDeviceMode();

  // Ref callbacks would re-run on every render; report the slot once.
  useEffect(() => {
    onSlotChange(slotRef.current);
    return () => onSlotChange(null);
  }, [onSlotChange]);

  if (!shell) return null;
  const meta = DESTINATION_META[shell.destination];

  return (
    <div className="flex h-full min-h-0 flex-col">
      {drawer && !onDevice && (
        <div className="border-b p-2 ps-[calc(--spacing(2)+var(--sheet-start-inset,0px))] min-[520px]:hidden">
          <WorkspaceSwitcher variant="row" />
        </div>
      )}
      {drawer && <DrawerDestinations />}

      <div
        {...dragRegion}
        className="flex h-12 shrink-0 items-center gap-2 ps-4 pe-2"
        data-slot="context-panel-header"
      >
        <span
          aria-hidden
          className="flex size-6 shrink-0 items-center justify-center rounded-md [&>svg]:size-3.5"
          style={{
            backgroundColor: `color-mix(in oklab, ${meta.color} 14%, transparent)`,
            color: meta.color,
          }}
        >
          <meta.icon strokeWidth={2} />
        </span>
        <h2 className="min-w-0 flex-1 truncate font-semibold text-[15px] text-foreground">
          {t(meta.labelKey)}
        </h2>
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("navigation:shell.closePanel")}
                onClick={onClose}
                className="text-muted-foreground"
              />
            }
          >
            {/* One close-panel glyph for every side panel; an X closes
                dialogs and the window. */}
            <PanelLeftClose className="rtl:-scale-x-100" />
          </TooltipTrigger>
          <TooltipContent>
            <KbdSequence
              keys={[shortcuts.sidebar.prefix, shortcuts.sidebar.toggle]}
              description={t("navigation:shell.closePanel")}
            />
          </TooltipContent>
        </Tooltip>
      </div>

      <div
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3"
        data-slot="context-panel-body"
      >
        {workspace?.id && (
          <DestinationBody
            destination={shell.destination}
            workspaceId={workspace.id}
          />
        )}
        <div ref={slotRef} data-slot="context-panel-slot" />
      </div>

      <div className="flex shrink-0 flex-col gap-2 p-2 empty:hidden">
        <TrialCard />
        {drawer && !onDevice && (
          <div className="flex items-center justify-between min-[520px]:hidden">
            <UserMenu
              side="top"
              trigger={
                <button
                  type="button"
                  aria-label={t("navigation:shell.account")}
                  className="rounded-full outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ShellUserAvatar />
                </button>
              }
            />
            <HelpMenu
              side="top"
              trigger={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("navigation:shell.help")}
                >
                  <CircleQuestionMark />
                </Button>
              }
            />
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The context panel: only the active destination's navigation. Pinned at
 * 248px from 1024px up (Ctrl B toggles it); below that it is a drawer.
 */
export function ContextPanel({
  onSlotChange,
}: {
  onSlotChange: (element: HTMLElement | null) => void;
}) {
  const { t } = useTranslation();
  const { isMobile, open, setOpen, openMobile, setOpenMobile } = useSidebar();
  const pathname = useLocation({ select: (location) => location.pathname });

  // A drawer closes once its row has taken you somewhere.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname is the trigger.
  useEffect(() => {
    setOpenMobile(false);
  }, [pathname, setOpenMobile]);

  if (!isMobile) {
    if (!open) return null;
    return (
      <aside
        aria-label={t("navigation:shell.panel")}
        className="flex w-62 shrink-0 flex-col border-r bg-card text-sidebar-foreground"
        data-slot="context-panel"
      >
        <PanelContents
          drawer={false}
          onClose={() => setOpen(false)}
          onSlotChange={onSlotChange}
        />
      </aside>
    );
  }

  return (
    <Sheet open={openMobile} onOpenChange={setOpenMobile}>
      <SheetPopup
        side="left"
        showCloseButton={false}
        className={cn(
          "w-72 max-w-[86vw] bg-card p-0 text-sidebar-foreground min-[520px]:ms-16",
        )}
        data-slot="context-panel"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{t("navigation:shell.panel")}</SheetTitle>
          <SheetDescription>
            {t("navigation:shell.panelDescription")}
          </SheetDescription>
        </SheetHeader>
        <PanelContents
          drawer
          onClose={() => setOpenMobile(false)}
          onSlotChange={onSlotChange}
        />
      </SheetPopup>
    </Sheet>
  );
}
