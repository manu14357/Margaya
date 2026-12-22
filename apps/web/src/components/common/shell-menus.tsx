import { useNavigate } from "@tanstack/react-router";
import {
  BookA,
  BookOpen,
  Building2,
  Code,
  Command as CommandIcon,
  FolderPlus,
  Info,
  Keyboard,
  Lightbulb,
  LogOut,
  MessageCircleQuestion,
  MessageSquareHeart,
  MonitorDown,
  PanelsLeftRight,
  ServerCog,
  Settings,
  ShieldCheck,
  Sparkles,
  SquarePen,
  StickyNote,
} from "lucide-react";
import { type ReactElement, useState } from "react";
import { useTranslation } from "react-i18next";
import { helpPage } from "@/components/ai-people/help-page";
import { PageHelpDialog } from "@/components/ai-people/page-help-dialog";
import {
  openCommandPalette,
  requestCreate,
} from "@/components/command-palette/palette-store";
import { AboutDialog } from "@/components/common/about-dialog";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import { openFeedbackDialog } from "@/components/feedback/feedback-dialog-store";
import { useFeedbackAvailable } from "@/components/feedback/feedback-host";
import { GlossaryDialog } from "@/components/module-help/glossary-dialog";
import { FocusSubmenu } from "@/components/notification/focus-mode";
import { useSignOutGuard } from "@/components/offline/sign-out-warning";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { ThemeToggleDropdown } from "@/components/theme-toggle-dropdown";
import { requestPageTips } from "@/components/tips/tips-store";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { useOptionalSidebar } from "@/components/ui/sidebar";
import { APP_VERSION, CHANGELOG_URL } from "@/components/version-display";
import { shortcuts } from "@/constants/shortcuts";
import {
  DESKTOP_DOWNLOAD_URL,
  DOCS_URL,
  GITHUB_REPOSITORY_URL,
} from "@/constants/urls";
import useSignOut from "@/hooks/mutations/use-sign-out";
import { useAiAvailability } from "@/hooks/queries/ai/use-ai";
import useGetConfig from "@/hooks/queries/config/use-get-config";
import useActiveWorkspace from "@/hooks/queries/workspace/use-active-workspace";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { authClient } from "@/lib/auth-client";
import { getDesktopShowServers, isDesktopApp } from "@/lib/desktop";
import { getInitials } from "@/lib/get-initials";
import { toast } from "@/lib/toast";
import useProjectStore from "@/store/project";
import { useUserPreferencesStore } from "@/store/user-preferences";

type MenuSide = "right" | "top" | "bottom";

type ShellMenuProps = {
  /** The trigger element (a rail button, a tab-bar button). */
  trigger: ReactElement;
  side?: MenuSide;
};

function openShortcutsHelp() {
  // The help dialog listens for "?" on the document.
  setTimeout(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "?" }));
  }, 50);
}

/** The rail's Create (+) menu: task by default, then project and sticky. */
export function CreateMenu({ trigger, side = "right" }: ShellMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: workspace } = useActiveWorkspace();
  const { data: session } = authClient.useSession();
  const { data: config } = useGetConfig();
  const { canCreateProjects, canCreateTasks } = useWorkspacePermission();
  const canCreateWorkspace =
    session?.user?.role === "admin" ||
    (config !== undefined && !config.disableWorkspaceCreation);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent
        side={side}
        align="end"
        sideOffset={8}
        className="w-max min-w-52 max-w-80"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("navigation:shell.create")}</DropdownMenuLabel>
          {/* A viewer's task dialog would open to nothing. */}
          {canCreateTasks() && (
            <DropdownMenuItem onClick={() => requestCreate("task")}>
              <SquarePen />
              {t("navigation:shell.newTask")}
              <DropdownMenuShortcut>
                {shortcuts.task.prefix} {shortcuts.task.create}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          {canCreateProjects() && (
            <DropdownMenuItem onClick={() => requestCreate("project")}>
              <FolderPlus />
              {t("navigation:shell.newProject")}
              <DropdownMenuShortcut>
                {shortcuts.project.prefix} {shortcuts.project.create}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            disabled={!workspace?.id}
            onClick={() => {
              if (!workspace?.id) return;
              navigate({
                to: "/dashboard/workspace/$workspaceId/stickies",
                params: { workspaceId: workspace.id },
                search: { new: true },
              });
            }}
          >
            <StickyNote />
            {t("navigation:commandPalette.newSticky")}
          </DropdownMenuItem>
          {canCreateWorkspace && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => requestCreate("workspace")}>
                <Building2 />
                {t("navigation:shell.newWorkspace")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Help: shortcuts, the command bar, documentation, what's new and the
 * source code (the AGPL-3.0 asks that people using an instance can get it).
 */
export function HelpMenu({ trigger, side = "right" }: ShellMenuProps) {
  const { t } = useTranslation();
  const { data: config } = useGetConfig();
  const sourceUrl = config?.sourceCodeUrl ?? GITHUB_REPOSITORY_URL;
  const feedbackAvailable = useFeedbackAvailable();
  const [glossaryOpen, setGlossaryOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const introsHidden = useUserPreferencesStore(
    (state) => state.dismissedModuleIntros.length > 0,
  );
  const resetModuleIntros = useUserPreferencesStore(
    (state) => state.resetModuleIntros,
  );
  const tipsOff = useUserPreferencesStore((state) => state.tipsOff);
  const setTipsOff = useUserPreferencesStore((state) => state.setTipsOff);
  // On phones Help lives in the menu sheet, which would cover the tour.
  const sidebar = useOptionalSidebar();
  const { data: workspace } = useActiveWorkspace();
  const { available: aiAvailable } = useAiAvailability();
  // The page is named when the question starts, not when it is sent.
  const [asking, setAsking] = useState<{ page?: string } | null>(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent
          side={side}
          align="end"
          sideOffset={8}
          className="w-max min-w-60 max-w-80"
        >
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("navigation:shell.help")}</DropdownMenuLabel>
            <DropdownMenuItem onClick={openShortcutsHelp}>
              <Keyboard />
              {t("navigation:commandPalette.keyboardShortcuts")}
              <DropdownMenuShortcut>?</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openCommandPalette()}>
              <CommandIcon />
              {t("navigation:keyboardShortcuts.items.openCommandPalette")}
              <DropdownMenuShortcut>
                {shortcuts.palette.prefix}{" "}
                {shortcuts.palette.open.toUpperCase()}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <a href={DOCS_URL} target="_blank" rel="noopener noreferrer" />
              }
            >
              <BookOpen />
              {t("navigation:shell.documentation")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setGlossaryOpen(true)}>
              <BookA />
              {t("navigation:shell.glossary")}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => {
                sidebar?.setOpenMobile(false);
                requestPageTips();
              }}
            >
              <Lightbulb />
              {t("tips:help.show")}
            </DropdownMenuItem>
            {aiAvailable && workspace?.id && (
              <DropdownMenuItem
                onClick={() =>
                  setAsking({ page: helpPage(window.location.pathname) })
                }
              >
                <MessageCircleQuestion />
                {t("ai:people.help.menu")}
              </DropdownMenuItem>
            )}
            {tipsOff && (
              <DropdownMenuItem
                onClick={() => {
                  setTipsOff(false);
                  toast.success(t("tips:help.turnedOn"));
                }}
              >
                <Lightbulb />
                {t("tips:help.turnOn")}
              </DropdownMenuItem>
            )}
            {introsHidden && (
              <DropdownMenuItem
                onClick={() => {
                  resetModuleIntros();
                  toast.success(t("navigation:shell.moduleIntrosShown"));
                }}
              >
                <Lightbulb />
                {t("navigation:shell.showModuleIntros")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              render={
                <a
                  href={CHANGELOG_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <Sparkles />
              {t("navigation:shell.whatsNew")}
              <DropdownMenuShortcut className="font-mono tracking-normal">
                v{APP_VERSION}
              </DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <a href={sourceUrl} target="_blank" rel="noopener noreferrer" />
              }
            >
              <Code />
              {t("navigation:shell.sourceCode")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => setAboutOpen(true)}>
              <Info />
              {t("navigation:shell.about")}
            </DropdownMenuItem>
            {feedbackAvailable && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={openFeedbackDialog}>
                  <MessageSquareHeart />
                  {t("settings:feedback.send.menuItem")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <GlossaryDialog open={glossaryOpen} onOpenChange={setGlossaryOpen} />
      {asking && workspace?.id && (
        <PageHelpDialog
          workspaceId={workspace.id}
          page={asking.page}
          onClose={() => setAsking(null)}
        />
      )}
      <AboutDialog
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        sourceUrl={sourceUrl}
      />
    </>
  );
}

/** The signed-in person's avatar, as a menu trigger's content. */
export function ShellUserAvatar({ size = "size-8" }: { size?: string }) {
  const { user } = useAuth();
  const initials = getInitials(user?.name || user?.email, "UN");
  return (
    <Avatar className={size}>
      <AvatarImage src={user?.image ?? ""} alt="" />
      <AvatarFallback className="border border-border/30 text-xs">
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}

/** The avatar menu: account, settings, theme and sign out. */
export function UserMenu({ trigger, side = "right" }: ShellMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: session } = authClient.useSession();
  const isInstanceAdmin = session?.user?.role === "admin";
  const { data: config } = useGetConfig();
  const { mutateAsync: signOut, isPending } = useSignOut(
    config?.customOAuthLogoutUrl,
  );
  const setProject = useProjectStore((state) => state.setProject);
  const openCustomizeSidebar = useCustomizeSidebarDialog(
    (state) => state.setOpen,
  );
  const inDesktopApp = isDesktopApp();
  const showServers = getDesktopShowServers();

  const signOutGuard = useSignOutGuard();

  if (!user) return null;

  const handleSignOut = async () => {
    try {
      await signOut();
      setProject(undefined);
      toast.success(t("navigation:userMenu.signedOutSuccess"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("navigation:userMenu.signOutFailed"),
      );
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={trigger} />
        <DropdownMenuContent
          side={side}
          align="end"
          sideOffset={8}
          className="w-60"
        >
          <div className="flex items-center gap-2 px-2 py-1.5">
            <ShellUserAvatar size="size-7" />
            <div className="grid min-w-0 flex-1 text-sm leading-tight">
              <span className="truncate font-medium">
                {user.name || t("navigation:userMenu.unnamedUser")}
              </span>
              {user.email && (
                <span className="truncate text-muted-foreground text-xs">
                  {user.email}
                </span>
              )}
            </div>
          </div>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() =>
              navigate({ to: "/dashboard/settings/account/information" })
            }
          >
            <Settings />
            {t("navigation:userMenu.settings")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => openCustomizeSidebar(true)}>
            <PanelsLeftRight />
            {t("navigation:customize.open")}
          </DropdownMenuItem>
          {!inDesktopApp && (
            <DropdownMenuItem
              render={
                <a
                  href={DESKTOP_DOWNLOAD_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                />
              }
            >
              <MonitorDown />
              {t("navigation:userMenu.getDesktopApp")}
            </DropdownMenuItem>
          )}
          {showServers && (
            <DropdownMenuItem onClick={showServers}>
              <ServerCog />
              {t("navigation:userMenu.switchServer")}
            </DropdownMenuItem>
          )}
          {isInstanceAdmin && (
            <DropdownMenuItem
              onClick={() =>
                navigate({ to: "/dashboard/settings/instance/general" })
              }
            >
              <ShieldCheck />
              {t("navigation:userMenu.instanceSettings")}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <FocusSubmenu />
          <DropdownMenuSeparator />
          <ThemeToggleDropdown />
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => signOutGuard.guard(() => void handleSignOut())}
            disabled={isPending}
          >
            <LogOut />
            {isPending
              ? t("navigation:userMenu.signingOut")
              : t("navigation:userMenu.logOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {signOutGuard.dialog}
    </>
  );
}
