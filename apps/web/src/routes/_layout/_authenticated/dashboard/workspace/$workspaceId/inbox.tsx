import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import InboxPage from "@/components/inbox/inbox-page";
import PageTitle from "@/components/page-title";
import { type InboxSearch, validateInboxSearch } from "@/lib/inbox-search";

export const Route = createFileRoute(
  "/_layout/_authenticated/dashboard/workspace/$workspaceId/inbox",
)({
  validateSearch: (search: Record<string, unknown>): InboxSearch =>
    validateInboxSearch(search),
  component: RouteComponent,
});

function RouteComponent() {
  const { t } = useTranslation();
  const { workspaceId } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });

  // Filters and the selection replace the history entry, so Back leaves
  // the inbox instead of stepping through every click.
  const handleSearchChange = useCallback(
    (patch: Partial<InboxSearch>) =>
      navigate({
        search: (previous: InboxSearch) => ({ ...previous, ...patch }),
        replace: true,
      }),
    [navigate],
  );

  return (
    <>
      <PageTitle title={t("notifications:inbox.pageTitle")} />
      <Layout>
        <Layout.TopBar
          title={t("notifications:inbox.pageTitle")}
          back={
            // Below lg the open notification takes the list's place.
            search.notificationId ? (
              <div className="flex shrink-0 lg:hidden">
                <TopBarBack
                  label={t("notifications:inbox.actions.backToList")}
                  link={
                    <Link
                      to="/dashboard/workspace/$workspaceId/inbox"
                      params={{ workspaceId }}
                      search={{ ...search, notificationId: undefined }}
                      replace
                    />
                  }
                />
              </div>
            ) : undefined
          }
        />
        <InboxPage
          workspaceId={workspaceId}
          search={search}
          onSearchChange={handleSearchChange}
        />
      </Layout>
    </>
  );
}
