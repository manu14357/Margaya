import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Outlet } from "@tanstack/react-router";
import { DesktopLinkMenu } from "@/components/desktop/desktop-link-menu";
import { DesktopTitleBar } from "@/components/desktop/desktop-title-bar";
import { IconTooltips } from "@/components/ui/icon-tooltips";
import { ToastProvider } from "@/components/ui/toast";
import { IdleLock } from "@/components/workspace-security/idle-lock";
import type { User } from "@/types/user";

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  user: User | null | undefined;
}>()({
  component: RootComponent,
});

function RootComponent() {
  return (
    <ToastProvider position="bottom-right">
      {/* Desktop app's frameless window only; nothing in a browser. */}
      <DesktopTitleBar />
      {/* Clipped, not hidden: a hidden box still moves when something inside
          it takes focus or scrolls into view. Positioned, so screen-reader
          text (absolute) cannot stretch the document past the window. Each
          page brings its own scrolling pane. */}
      <div className="relative flex h-svh w-full flex-row overflow-clip bg-background">
        <Outlet />
      </div>
      {/* Covers every page of a signed-in person, wherever they go. */}
      <IdleLock />
      <IconTooltips />
      <DesktopLinkMenu />
    </ToastProvider>
  );
}

export default RootComponent;
