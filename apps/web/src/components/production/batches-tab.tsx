import { addDecimal, compareDecimal } from "@margaya/apps";
import { Layers, Plus } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  EmptyState,
  HeaderAction,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { BatchStatus, OperationBatch } from "@/fetchers/production/extras";
import type { FloorCard } from "@/fetchers/production/floor";
import {
  useCancelBatch,
  useCreateBatch,
  useFinishBatch,
  useStartBatch,
} from "@/hooks/mutations/production/use-extras-mutations";
import { useOperationBatches } from "@/hooks/queries/production/use-extras";
import { useFloorQueue } from "@/hooks/queries/production/use-floor";
import { useProductionSettings } from "@/hooks/queries/production/use-work-orders";
import useProjectRights from "@/hooks/queries/project/use-project-rights";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleTabProps } from "@/lib/module-search";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { useExplainPosting } from "./explain-posting";
import { orNull } from "./order-ui";

// Operation batches. The same operation of several orders runs as
// one: started, reported and finished together; its time is split back to
// each order by the pieces it made.

const STATUSES: BatchStatus[] = ["planned", "running", "done", "cancelled"];

export function BatchesTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const { canUpdateWorkOrders, canReportWorkOrders } = useWorkspacePermission();
  const [status, setStatus] = useState<BatchStatus | null>(null);
  const [creating, setCreating] = useState(false);
  const [finishing, setFinishing] = useState<OperationBatch | null>(null);
  const list = useOperationBatches(workspaceId, status ?? undefined);
  const rows = list.data?.batches ?? [];
  const newLabel = t("production:batches.new");
  return (
    <>
      <PageActions>
        {canUpdateWorkOrders() && (
          <HeaderAction
            icon={Plus}
            label={newLabel}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <OptionSelect
          size="sm"
          label={t("production:batches.filterStatus")}
          value={status}
          noneLabel={t("production:batches.statusAll")}
          options={STATUSES.map((value) => ({
            value,
            label: t(`production:batches.status.${value}`),
          }))}
          onChange={(next) => setStatus(next as BatchStatus | null)}
        />
      </ListToolbar>
      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Layers aria-hidden />}
          title={t("production:batches.emptyTitle")}
          description={t("production:batches.emptyDescription")}
          action={
            canUpdateWorkOrders() ? (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus aria-hidden />
                {newLabel}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListRows label={t("production:tabs.batches")}>
          {rows.map((batch) => (
            <BatchRow
              key={batch.id}
              workspaceId={workspaceId}
              batch={batch}
              mayReport={canReportWorkOrders()}
              mayUpdate={canUpdateWorkOrders()}
              onFinish={() => setFinishing(batch)}
            />
          ))}
        </ListRows>
      )}
      <NewBatchDialog
        workspaceId={workspaceId}
        open={creating}
        onClose={() => setCreating(false)}
      />
      <FinishBatchDialog
        workspaceId={workspaceId}
        batch={finishing}
        onClose={() => setFinishing(null)}
      />
    </>
  );
}

function BatchRow({
  workspaceId,
  batch,
  mayReport,
  mayUpdate,
  onFinish,
}: {
  workspaceId: string;
  batch: OperationBatch;
  mayReport: boolean;
  mayUpdate: boolean;
  onFinish: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const start = useStartBatch(workspaceId);
  const cancel = useCancelBatch(workspaceId);
  const explain = useExplainPosting(aboutMember(batch));
  // What the floor warned about; pressing again goes ahead.
  const [warnings, setWarnings] = useState<string[]>([]);
  const [cancelling, setCancelling] = useState(false);
  const name = batch.members[0]?.operationName ?? "";
  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-3 sm:flex-row sm:items-start sm:justify-between sm:px-4">
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-medium">{batch.number}</span>
          <span className="truncate">{name}</span>
          <Badge
            size="sm"
            variant={
              batch.status === "running"
                ? "info"
                : batch.status === "done"
                  ? "success"
                  : "secondary"
            }
          >
            {t(`production:batches.status.${batch.status}`)}
          </Badge>
        </div>
        <MetaLine
          className="text-sm"
          parts={[
            batch.workCenterName,
            t("production:batches.orders", { count: batch.members.length }),
            batch.note,
          ]}
        />
        <ul className="flex flex-wrap gap-1.5 text-xs">
          {batch.members.map((member) => (
            <li
              key={member.operationId}
              className="rounded-md border px-2 py-1"
            >
              <span className="font-medium">{member.workOrderNumber}</span>{" "}
              <span className="text-muted-foreground tabular-nums">
                {format(member.goodQuantity)} / {format(member.targetQuantity)}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {batch.status === "planned" && mayReport && (
          <Button
            size="sm"
            loading={start.isPending}
            onClick={() =>
              start.mutate(
                { batchId: batch.id, acknowledgedWarnings: warnings },
                {
                  onError: (caught) => {
                    const codes = warningCodes(caught);
                    setWarnings((all) => [...new Set([...all, ...codes])]);
                    toast.error(explain(caught));
                  },
                },
              )
            }
          >
            {warnings.length > 0
              ? t("production:batches.startAnyway")
              : t("production:batches.start")}
          </Button>
        )}
        {batch.status === "running" && mayReport && (
          <Button size="sm" onClick={onFinish}>
            {t("production:batches.finish")}
          </Button>
        )}
        {(batch.status === "planned" || batch.status === "running") &&
          mayUpdate && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCancelling(true)}
            >
              {t("production:batches.cancel")}
            </Button>
          )}
      </div>
      <ConfirmStep
        title={t("production:batches.cancelTitle", { number: batch.number })}
        description={
          batch.status === "running"
            ? t("production:batches.cancelRunning")
            : t("production:batches.cancelPlanned")
        }
        action={t("production:batches.cancel")}
        destructive
        open={cancelling}
        onOpenChange={setCancelling}
        pending={cancel.isPending}
        onConfirm={() =>
          cancel.mutate(batch.id, {
            onSuccess: () => setCancelling(false),
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </li>
  );
}

type Card = Pick<
  FloorCard,
  "id" | "name" | "status" | "process" | "inBatch" | "order" | "item"
>;
/** The most operations the API takes in one batch. */
const MAX_ORDERS = 50;

/**
 * Open floor work that can run as one batch: the same operation with the
 * same process, none of it in a batch already.
 */
export function batchGroups<T extends Card>(cards: readonly T[]) {
  const map = new Map<string, T[]>();
  for (const card of cards) {
    if (card.status === "done" || card.status === "cancelled") continue;
    if (card.inBatch) continue;
    const key = JSON.stringify([
      card.name.trim().toLowerCase(),
      card.process?.id ?? null,
    ]);
    map.set(key, [...(map.get(key) ?? []), card]);
  }
  return [...map.entries()].filter(([, group]) => group.length > 1);
}

/** The operation's name; its process too where two groups share the name. */
function groupName(groups: ReturnType<typeof batchGroups>, key: string) {
  const first = groups.find(([one]) => one === key)?.[1][0];
  const name = first?.name.trim() ?? "";
  const twins = groups.filter(
    ([, [other]]) => other?.name.trim().toLowerCase() === name.toLowerCase(),
  );
  return twins.length > 1 && first?.process
    ? `${name} · ${first.process.name}`
    : name;
}

/** Plans a batch from one of the groups. */
function NewBatchDialog({
  workspaceId,
  open,
  onClose,
}: {
  workspaceId: string;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const queue = useFloorQueue(workspaceId, {}, open);
  const rights = useProjectRights(workspaceId);
  const create = useCreateBatch(workspaceId);
  const explain = useExplainPosting();
  const [group, setGroup] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const groups = useMemo(() => {
    const may = (projectId: string) => {
      const mine = rights.data?.get(projectId);
      return !mine || !!mine.statements.work_order?.includes("update");
    };
    return batchGroups(
      (queue.data?.cards ?? []).filter((card) => may(card.project.id)),
    );
  }, [queue.data, rights.data]);
  const cards = groups.find(([key]) => key === group)?.[1] ?? [];
  const reset = () => {
    setGroup(null);
    setChosen([]);
    setNote("");
    setError(null);
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
      title={t("production:batches.newTitle")}
      description={t("production:batches.newDescription")}
      submitLabel={t("production:batches.create")}
      submitDisabled={chosen.length < 2}
      pending={create.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        create.mutate(
          { operationIds: chosen, note: orNull(note) },
          {
            onSuccess: (done) => {
              toast.success(
                t("production:batches.created", { number: done.number }),
              );
              reset();
              onClose();
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${id}-group`}
        label={t("production:batches.operation")}
        hint={
          groups.length === 0 ? t("production:batches.noGroups") : undefined
        }
      >
        <OptionSelect
          id={`${id}-group`}
          value={group}
          onChange={(next) => {
            setGroup(next);
            setChosen([]);
          }}
          noneLabel={t("production:batches.chooseOperation")}
          options={groups.map(([key, list]) => ({
            value: key,
            label: t("production:batches.groupOption", {
              name: groupName(groups, key),
              count: list.length,
            }),
          }))}
        />
      </FormField>
      {cards.length > 0 && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1 font-medium text-sm">
            {t("production:batches.pickOrders")}
          </legend>
          {cards.map((card) => (
            <label
              key={card.id}
              htmlFor={`batch-${card.id}`}
              className="flex items-center gap-2 text-sm"
            >
              <Checkbox
                id={`batch-${card.id}`}
                checked={chosen.includes(card.id)}
                disabled={
                  chosen.length >= MAX_ORDERS && !chosen.includes(card.id)
                }
                onCheckedChange={(on) =>
                  setChosen((list) =>
                    on
                      ? [...list, card.id]
                      : list.filter((one) => one !== card.id),
                  )
                }
              />
              <span className="font-medium">{card.order.number}</span>
              <span className="truncate text-muted-foreground">
                {card.item.name}
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <FormField id={`${id}-note`} label={t("production:extras.note")}>
        <Input
          id={`${id}-note`}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** What each order made; open pieces are filled in. */
export function FinishBatchDialog({
  workspaceId,
  batch,
  onClose,
}: {
  workspaceId: string;
  batch: OperationBatch | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const finish = useFinishBatch(workspaceId);
  const explain = useExplainPosting(aboutMember(batch));
  const [good, setGood] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [shortReason, setShortReason] = useState("");
  // Orders finished on their own meanwhile are out of it.
  const members = (batch?.members ?? []).filter(
    (member) => member.status !== "done" && member.status !== "cancelled",
  );
  const startingGood = (member: (typeof members)[number]) => {
    const typed = good[member.operationId];
    if (typed !== undefined) return typed;
    const open = addDecimal(member.targetQuantity, `-${member.goodQuantity}`);
    return compareDecimal(open, "0") > 0 ? open : "0";
  };
  // Where finishing short is not allowed, a reason would not help.
  const settings = useProductionSettings(workspaceId, !!batch);
  const mayShort = settings.data?.finishShort === "warn";
  const short = members.some((member) => {
    const typed = startingGood(member);
    return (
      isQuantity(typed) &&
      compareDecimal(
        addDecimal(member.goodQuantity, typed),
        member.targetQuantity,
      ) < 0
    );
  });
  const ready = members.every(
    (member) =>
      isQuantity(startingGood(member)) || startingGood(member) === "0",
  );
  return (
    <FormDialog
      open={!!batch}
      onOpenChange={(next) => {
        if (!next) {
          setGood({});
          setError(null);
          setWarnings([]);
          setShortReason("");
          onClose();
        }
      }}
      title={t("production:batches.finishTitle", {
        number: batch?.number ?? "",
      })}
      description={t("production:batches.finishDescription")}
      submitLabel={t("production:batches.finish")}
      submitDisabled={!ready}
      pending={finish.isPending}
      error={error}
      onSubmit={() => {
        if (!batch) return;
        setError(null);
        finish.mutate(
          {
            batchId: batch.id,
            reports: members.map((member) => ({
              operationId: member.operationId,
              good: startingGood(member),
            })),
            ...(short && mayShort && shortReason.trim()
              ? { shortReason: shortReason.trim() }
              : {}),
            acknowledgedWarnings: warnings,
          },
          {
            onSuccess: () => {
              toast.success(
                t("production:batches.finished", { number: batch.number }),
              );
              setGood({});
              setWarnings([]);
              setShortReason("");
              onClose();
            },
            onError: (caught) => {
              const codes = warningCodes(caught);
              setWarnings((all) => [...new Set([...all, ...codes])]);
              setError(explain(caught));
            },
          },
        );
      }}
    >
      {members.map((member) => (
        <FormField
          key={member.operationId}
          id={`${id}-${member.operationId}`}
          label={`${member.workOrderNumber} · ${member.itemName}`}
        >
          <QuantityInput
            id={`${id}-${member.operationId}`}
            value={startingGood(member)}
            onChange={(next) => {
              setGood((all) => ({ ...all, [member.operationId]: next }));
              // What was accepted was about the old numbers.
              setWarnings([]);
            }}
          />
        </FormField>
      ))}
      {short && mayShort && (
        <FormField
          id={`${id}-short`}
          label={t("production:batches.shortReason")}
        >
          <Input
            id={`${id}-short`}
            maxLength={500}
            value={shortReason}
            onChange={(event) => setShortReason(event.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** The order a problem is about: a batch runs several. */
export const aboutMember =
  (batch: OperationBatch | null) => (problem: PostingProblem) =>
    batch?.members.find((member) => member.operationId === problem.target?.id)
      ?.workOrderNumber;

/** The warning codes of a 409, so pressing again confirms them. */
export function warningCodes(caught: unknown): string[] {
  if (!(caught instanceof HttpError) || caught.status !== 409) return [];
  try {
    const parsed = JSON.parse(caught.message) as {
      problems?: { code: string; severity: string }[];
    };
    const problems = parsed.problems ?? [];
    return problems.every((p) => p.severity === "warn")
      ? problems.map((p) => p.code)
      : [];
  } catch {
    return [];
  }
}
