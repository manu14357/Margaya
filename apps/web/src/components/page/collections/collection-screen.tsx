import { Link, useNavigate } from "@tanstack/react-router";
import { FolderHeart, MinusCircle, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import type { PageCollectionPage } from "@/fetchers/page/page-collections";
import {
  useDeletePageCollection,
  useUpdatePageCollection,
} from "@/hooks/mutations/page/use-page-collection-mutations";
import { usePageCollectionPages } from "@/hooks/queries/page/use-page-collections";
import { usePageTags } from "@/hooks/queries/page/use-page-tags";
import { formatRelativeTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { withoutPage } from "@/lib/pages/collections";
import { pageErrorMessage } from "@/lib/pages/page-errors";
import { toast } from "@/lib/toast";
import PageLogo from "../page-logo";
import PageTagChip, { resolvePageTags } from "../page-tags/page-tag-chip";
import CollectionDialog from "./collection-dialog";

function Row({
  page,
  workspaceId,
  tags,
  onRemove,
}: {
  page: PageCollectionPage;
  workspaceId: string;
  tags: ReturnType<typeof resolvePageTags>;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const title = page.title.trim() || t("pages:list.untitled");
  return (
    <li className="group/row relative flex min-h-11 items-center gap-3 border-border/60 border-b px-4 hover:bg-accent/60">
      <Link
        to="/dashboard/workspace/$workspaceId/project/$projectId/pages/$pageId"
        params={{ workspaceId, projectId: page.projectId, pageId: page.id }}
        className="absolute inset-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        aria-label={title}
      />
      <PageLogo logoKind={page.logoKind} logoValue={page.logoValue} />
      <span className="flex min-w-0 flex-1 items-baseline gap-2">
        <span className="truncate font-medium text-[13px]">{title}</span>
        <span className="min-w-0 truncate text-muted-foreground text-xs">
          {page.projectName}
        </span>
      </span>
      <span className="hidden shrink-0 items-center gap-1 md:inline-flex">
        {tags.slice(0, 2).map((tag) => (
          <PageTagChip key={tag.id} tag={tag} size="sm" />
        ))}
      </span>
      <span className="hidden shrink-0 text-muted-foreground text-xs tabular-nums sm:block">
        {t("pages:list.editedAgo", {
          time: formatRelativeTime(page.updatedAt),
        })}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="relative text-muted-foreground opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 pointer-coarse:size-11 pointer-coarse:opacity-100"
        aria-label={t("pages:collections.removePage", { title })}
        title={t("pages:collections.removePage", { title })}
        onClick={onRemove}
      >
        <MinusCircle className="size-3.5" />
      </Button>
    </li>
  );
}

/** One of the reader's collections: its pages, edit and delete. */
export default function CollectionScreen({
  workspaceId,
  collectionId,
}: {
  workspaceId: string;
  collectionId: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  const query = usePageCollectionPages(collectionId);
  const { data: tags } = usePageTags(workspaceId);
  const update = useUpdatePageCollection();
  const remove = useDeletePageCollection();
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const collection = query.data?.collection;
  const pages = query.data?.pages ?? [];
  const notFound =
    query.error instanceof HttpError && query.error.status === 404;

  const removePage = (pageId: string) => {
    if (!collection) return;
    update.mutate(
      { collectionId, json: withoutPage(collection, pageId) },
      {
        onError: (error) =>
          toast.error(
            pageErrorMessage(error) ?? t("pages:collections.saveError"),
          ),
      },
    );
  };

  const restoreAll = () => {
    if (!collection) return;
    update.mutate({ collectionId, json: { excludedPageIds: [] } });
  };

  const renderBody = () => {
    if (query.isLoading) {
      return (
        <div className="space-y-2 p-4" aria-hidden="true">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </div>
      );
    }
    if (notFound || !collection) {
      return (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyTitle>
              {notFound
                ? t("pages:collections.notFound")
                : t("pages:collections.loadError")}
            </EmptyTitle>
          </EmptyHeader>
          {notFound && (
            // A collection has no list screen of its own (the Pages panel
            // lists them), so the way out is back, or Home.
            <EmptyContent className="flex-row justify-center">
              {canGoBack && <GoBackButton />}
              <Button
                size="sm"
                render={
                  <Link
                    to="/dashboard/workspace/$workspaceId"
                    params={{ workspaceId }}
                  />
                }
              >
                {t("common:states.error.goHome")}
              </Button>
            </EmptyContent>
          )}
          {!notFound && (
            <EmptyContent>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                {t("pages:list.retry")}
              </Button>
            </EmptyContent>
          )}
        </Empty>
      );
    }
    if (pages.length === 0) {
      return (
        <Empty className="py-16">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderHeart />
            </EmptyMedia>
            <EmptyTitle>{t("pages:collections.empty")}</EmptyTitle>
            <EmptyDescription>
              {t("pages:collections.emptyDescription")}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setEditing(true)}
            >
              {t("pages:collections.editRules")}
            </Button>
          </EmptyContent>
        </Empty>
      );
    }
    return (
      <ul aria-label={collection.name}>
        {pages.map((page) => (
          <Row
            key={page.id}
            page={page}
            workspaceId={workspaceId}
            tags={resolvePageTags(page.tagIds, tags)}
            onRemove={() => removePage(page.id)}
          />
        ))}
      </ul>
    );
  };

  return (
    <>
      <PageTitle title={collection?.name ?? t("pages:collections.title")} />
      <WorkspaceLayout
        title={collection?.name ?? t("pages:collections.title")}
        headerActions={
          collection ? (
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="xs"
                className="gap-1"
                onClick={() => setEditing(true)}
              >
                <Pencil className="size-3" />
                <span className="max-sm:sr-only">
                  {t("pages:collections.editRules")}
                </span>
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t("pages:collections.delete")}
                title={t("pages:collections.delete")}
                onClick={() => setConfirmDelete(true)}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ) : undefined
        }
      >
        <div className="flex h-full min-h-0 flex-col">
          {collection && collection.excludedPageIds.length > 0 && (
            <div className="flex min-h-10 items-center gap-2 border-b px-4 text-muted-foreground text-xs">
              {t("pages:collections.leftOut", {
                count: collection.excludedPageIds.length,
              })}
              <Button
                variant="ghost"
                size="xs"
                onClick={restoreAll}
                disabled={update.isPending}
              >
                {t("pages:collections.restoreAll")}
              </Button>
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">{renderBody()}</div>
        </div>
      </WorkspaceLayout>
      {collection && (
        <CollectionDialog
          workspaceId={workspaceId}
          collection={collection}
          open={editing}
          onOpenChange={setEditing}
        />
      )}
      <AlertDialog
        open={confirmDelete}
        onOpenChange={(next) => !remove.isPending && setConfirmDelete(next)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("pages:collections.deleteTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("pages:collections.deleteDescription", {
                name: collection?.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={remove.isPending}
              onClick={() => setConfirmDelete(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={() =>
                remove.mutate(collectionId, {
                  onSuccess: () => {
                    setConfirmDelete(false);
                    toast.success(t("pages:collections.deletedToast"));
                    navigate({
                      to: "/dashboard/workspace/$workspaceId",
                      params: { workspaceId },
                    });
                  },
                  onError: (error) =>
                    toast.error(
                      pageErrorMessage(error) ??
                        t("pages:collections.deleteError"),
                    ),
                })
              }
            >
              {t("common:actions.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
