import {
  createFileRoute,
  Link,
  Navigate,
  Outlet,
  useLocation,
} from "@tanstack/react-router";
import { Building2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import Layout from "@/components/common/layout";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { GoBackButton, useCanGoBack } from "@/components/ui/error-display";
import { useGetActiveWorkspaceUser } from "@/hooks/queries/workspace-users/use-active-workspace-user";
import { authClient } from "@/lib/auth-client";
import { guestMayOpen, isGuestRole } from "@/lib/guest-access";

// The workspace root is Home, whatever the number of projects.
export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId",
)({
  component: RouteComponent,
});

/**
 * A workspace id that isn't one of the person's workspaces (a mistyped or
 * stale link, or one they left). Without this the screens would show the
 * active workspace under the wrong id, and every link would carry it.
 */
export function WorkspaceNotFound() {
  const { t } = useTranslation();
  const canGoBack = useCanGoBack();
  return (
    <Layout>
      <PageTitle title={t("navigation:page.workspaceNotFoundTitle")} />
      <Layout.Content>
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Building2 />
            </EmptyMedia>
            <EmptyTitle>
              {t("navigation:page.workspaceNotFoundTitle")}
            </EmptyTitle>
            <EmptyDescription>
              {t("navigation:page.workspaceNotFoundDescription")}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center">
            {canGoBack && <GoBackButton />}
            <Button size="sm" render={<Link to="/dashboard" />}>
              {t("common:states.error.goHome")}
            </Button>
          </EmptyContent>
        </Empty>
      </Layout.Content>
    </Layout>
  );
}

function RouteComponent() {
  const { workspaceId } = Route.useParams();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { data: me } = useGetActiveWorkspaceUser();
  const { data: workspaces, isPending } = authClient.useListOrganizations();
  const { data: active } = authClient.useActiveOrganization();

  // Just created or joined: the active workspace may be ahead of the list.
  const unknown =
    !isPending &&
    workspaces != null &&
    !workspaces.some((workspace) => workspace.id === workspaceId) &&
    active?.id !== workspaceId;
  if (unknown) return <WorkspaceNotFound />;

  // A guest has no Home or workspace-wide screens (the API refuses them too);
  // their projects are where they land.
  if (isGuestRole(me?.role) && !guestMayOpen(pathname)) {
    return (
      <Navigate
        to="/dashboard/workspace/$workspaceId/projects"
        params={{ workspaceId }}
        replace
      />
    );
  }

  return <Outlet />;
}
