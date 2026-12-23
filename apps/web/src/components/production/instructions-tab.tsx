import { Link, useNavigate } from "@tanstack/react-router";
import { BookOpenCheck, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { InstructionDraftButton } from "@/components/ai-plant/instruction-draft";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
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
import { CompactDate } from "@/components/ui/compact-date";
import type { InstructionSummary } from "@/fetchers/production/instructions";
import {
  useCreateInstruction,
  useInstructions,
} from "@/hooks/queries/production/use-instructions";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { InstructionFormDialog } from "./instruction-form-dialog";
import { InstructionStatusBadge, useInstructionLabels } from "./instruction-ui";

const SEARCH_DEBOUNCE_MS = 250;
const STATUSES = ["published", "draft", "archived"] as const;

/** Every work instruction of the workspace. */
export function InstructionsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useInstructionLabels();
  const { canManageWorkInstructions } = useWorkspacePermission();
  const canManage = canManageWorkInstructions();
  const create = useCreateInstruction(workspaceId);
  const [creating, setCreating] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const status = STATUSES.find((known) => known === search.status);

  // The address follows the typing after a pause.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the text starts the timer
  useEffect(() => {
    if (text.trim() === (search.q ?? "")) return;
    const timer = setTimeout(
      () => onSearchChange({ q: text.trim() }),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [text]);

  const list = useInstructions(workspaceId, {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.itemId ? { itemId: search.itemId } : {}),
  });
  const rows = list.data?.pages.flatMap((page) => page.instructions) ?? [];
  const filtered = Boolean(search.q || status || search.itemId);
  const newLabel = t("production:instructions.new");

  return (
    <>
      <PageActions>
        {canManage && (
          <>
            <InstructionDraftButton
              workspaceId={workspaceId}
              target={{ kind: "new" }}
              label={t("ai:plant.instruction.button")}
            />
            <HeaderAction
              icon={Plus}
              label={newLabel}
              onClick={() => setCreating(true)}
            />
          </>
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("production:instructions.search")}
        />
        <OptionSelect
          size="sm"
          label={t("production:instructions.filterStatus")}
          value={status ?? null}
          noneLabel={t("production:instructions.statusAll")}
          options={STATUSES.map((value) => ({
            value,
            label: labels.status[value],
          }))}
          onChange={(next) => onSearchChange({ status: next ?? "" })}
        />
      </ListToolbar>
      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("production:instructions.noMatchTitle")}
            description={t("production:instructions.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  onSearchChange({ q: "", status: "", itemId: "" });
                }}
              >
                {t("production:instructions.clearFilters")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<BookOpenCheck aria-hidden />}
            title={t("production:instructions.emptyTitle")}
            description={t("production:instructions.emptyDescription")}
            action={
              canManage ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {newLabel}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("production:tabs.instructions")}>
            {rows.map((row) => (
              <InstructionRow
                key={row.id}
                workspaceId={workspaceId}
                instruction={row}
              />
            ))}
          </ListRows>
          {list.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t("production:instructions.more")}
              </Button>
            </div>
          )}
        </>
      )}
      <InstructionFormDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        pending={create.isPending}
        onSubmit={async (input) => {
          const made = await create.mutateAsync(input);
          void navigate({
            to: "/dashboard/workspace/$workspaceId/production/instructions/$instructionId",
            params: { workspaceId, instructionId: made.id },
          });
        }}
      />
    </>
  );
}

/** One instruction in a list; also used on the item page. */
export function InstructionRow({
  workspaceId,
  instruction,
  showItem = true,
}: {
  workspaceId: string;
  instruction: InstructionSummary;
  showItem?: boolean;
}) {
  const { t } = useTranslation();
  const { published, draft, item } = instruction;
  const live = published ?? draft;
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/production/instructions/$instructionId"
            params={{ workspaceId, instructionId: instruction.id }}
          />
        }
        number={instruction.number}
        title={instruction.name}
        muted={instruction.status === "archived"}
        meta={
          <>
            <InstructionStatusBadge status={instruction.status} />
            <MetaLine
              parts={[
                live &&
                  t("production:instructions.versionShort", {
                    version: live.version,
                  }),
                live &&
                  t("production:instructions.stepCount", {
                    count: live.stepCount,
                  }),
                published &&
                  draft &&
                  t("production:instructions.draftVersion", {
                    version: draft.version,
                  }),
                showItem && item?.number,
                <CompactDate key="date" value={instruction.updatedAt} />,
              ]}
            />
          </>
        }
      />
    </li>
  );
}
