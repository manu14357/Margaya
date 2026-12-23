import { Megaphone, Plus, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { useRecalls } from "@/hooks/queries/lots/use-lots";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import {
  RECALL_STATUSES,
  RecallStatusBadge,
  recallLink,
  useRecallStatusLabels,
} from "./lot-ui";
import { OpenRecallDialog } from "./open-recall-dialog";

export function RecallsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t, i18n } = useTranslation();
  const labels = useRecallStatusLabels();
  const { canRecallLots } = useWorkspacePermission();
  const [opening, setOpening] = useState(false);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const status = RECALL_STATUSES.find((value) => value === search.status);
  const recalls = useRecalls(workspaceId, {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
  });
  const rows = recalls.data?.pages.flatMap((page) => page.recalls) ?? [];
  const filtered = Boolean(search.q || status);
  const mayOpen = canRecallLots();

  return (
    <>
      <PageActions>
        {mayOpen && (
          <HeaderAction
            icon={Plus}
            label={t("lots:recalls.open.action")}
            onClick={() => setOpening(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("lots:recalls.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("lots:recalls.list.status")}
          noneLabel={t("lots:recalls.list.anyStatus")}
          value={status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={RECALL_STATUSES.map((value) => ({
            value,
            label: labels[value],
          }))}
        />
      </ListToolbar>

      {recalls.isPending ? (
        <RowsSkeleton />
      ) : recalls.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void recalls.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("lots:recalls.list.noMatchTitle")}
            description={t("lots:recalls.list.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  onSearchChange({ q: "", status: "" });
                }}
              >
                {t("lots:list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Megaphone aria-hidden />}
            title={t("lots:recalls.list.emptyTitle")}
            description={t("lots:recalls.list.emptyDescription")}
          />
        )
      ) : (
        <>
          <ListRows label={t("lots:tabs.recalls")}>
            {rows.map((recall) => (
              <li key={recall.id}>
                <ListRowLink
                  link={recallLink(workspaceId, recall.id)}
                  number={recall.number}
                  title={recall.title}
                  muted={recall.status === "closed"}
                  meta={
                    <>
                      <MetaLine
                        className="max-sm:order-1"
                        parts={[
                          t("lots:recalls.reach.lots", { count: recall.lots }),
                          recall.held > 0 &&
                            t("lots:recalls.list.held", { count: recall.held }),
                          recall.createdBy,
                          formatDateMedium(recall.createdAt, i18n.language),
                        ]}
                      />
                      <RecallStatusBadge status={recall.status} />
                    </>
                  }
                />
              </li>
            ))}
          </ListRows>
          {recalls.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={recalls.isFetchingNextPage}
                onClick={() => void recalls.fetchNextPage()}
              >
                {t("lots:list.more")}
              </Button>
            </div>
          )}
        </>
      )}

      <OpenRecallDialog
        workspaceId={workspaceId}
        open={opening}
        onOpenChange={setOpening}
      />
    </>
  );
}
