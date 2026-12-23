import { Paperclip, Plus, Receipt } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  Expense,
  ExpenseDecision,
  ExpenseStatus,
} from "@/fetchers/costing/costing";
import { useDecideExpense } from "@/hooks/mutations/costing/use-costing-mutations";
import { useExpenses } from "@/hooks/queries/costing/use-costing";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { budgetProblemText } from "./budget-problem-text";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";
import { ExpenseDecisionDialog } from "./expense-decision-dialog";
import { ExpenseFormDialog } from "./expense-form-dialog";
import { ExpenseReceiptDialog } from "./expense-receipt-dialog";
import {
  ExpenseStatusBadge,
  useExpenseStatusLabels,
} from "./expense-status-badge";
import { useCostDate } from "./use-cost-date";
import { useMoney } from "./use-money";

const ALL = "all";
const STATUSES: ExpenseStatus[] = [
  "submitted",
  "approved",
  "rejected",
  "withdrawn",
  "voided",
];

/**
 * Expense claims: submit, withdraw my own while they wait, and (with
 * expense:approve) approve, reject or void. Without expense:read only my
 * own claims are listed, as the API answers.
 */
export function ExpensesTab({
  workspaceId,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  /** The submit dialog, opened from the top bar. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { day } = useCostDate();
  const { user } = useAuth();
  const { canCreateExpenses, canReadExpenses, canApproveExpenses } =
    useWorkspacePermission();
  const seesEveryone = canReadExpenses() || canApproveExpenses();
  const statusLabels = useExpenseStatusLabels();
  const [status, setStatus] = useState<ExpenseStatus | typeof ALL>(
    canApproveExpenses() ? "submitted" : ALL,
  );
  const [scope, setScope] = useState<"everyone" | "mine">("everyone");
  const [deciding, setDeciding] = useState<{
    expense: Expense;
    decision: "approve" | "reject" | "void";
  } | null>(null);
  const [receiptOf, setReceiptOf] = useState<Expense | null>(null);
  const query = useMemo(
    () => ({
      ...(status !== ALL ? { status } : {}),
      ...(!seesEveryone || scope === "mine" ? { mine: "true" as const } : {}),
    }),
    [status, scope, seesEveryone],
  );
  const list = useExpenses(workspaceId, query);
  const decide = useDecideExpense(workspaceId);
  const preflight = usePreflight();
  const { money } = useMoney(list.data?.currency);

  const run = (expense: Expense, decision: ExpenseDecision, note?: string) =>
    void preflight
      .run((acknowledgedWarnings) =>
        decide.mutateAsync(
          {
            id: expense.id,
            decision,
            note: note || undefined,
            acknowledgedWarnings,
          },
          {
            onSuccess: () => {
              setDeciding(null);
              toast.success(
                decision === "approve"
                  ? t("costing:expenses.approved")
                  : decision === "reject"
                    ? t("costing:expenses.rejected")
                    : decision === "void"
                      ? t("costing:expenses.voided")
                      : t("costing:expenses.withdrawn"),
              );
            },
            onError: (failure) => {
              // Over budget: the dialog says it.
              if (readPreflight(failure)) return;
              toast.error(
                failure instanceof HttpError && failure.message
                  ? failure.message
                  : t("costing:expenses.decideError"),
              );
            },
          },
        ),
      )
      .catch(() => undefined);

  const toolbar = (
    <div className="flex flex-wrap items-center gap-1.5 border-border/60 border-b px-3 py-2 sm:px-4">
      <Select
        value={status}
        onValueChange={(value) =>
          setStatus(
            STATUSES.includes(value as ExpenseStatus)
              ? (value as ExpenseStatus)
              : ALL,
          )
        }
      >
        <SelectTrigger
          size="sm"
          className="h-7.5 w-40 text-xs"
          aria-label={t("costing:expenses.statusFilter")}
        >
          <SelectValue>
            {status === ALL
              ? t("costing:expenses.allStatuses")
              : statusLabels[status]}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>
            {t("costing:expenses.allStatuses")}
          </SelectItem>
          {STATUSES.map((value) => (
            <SelectItem key={value} value={value}>
              {statusLabels[value]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {seesEveryone && (
        <ToggleGroup
          value={[scope]}
          onValueChange={(value) => {
            const next = value[0];
            if (next === "everyone" || next === "mine") setScope(next);
          }}
          size="sm"
          variant="outline"
          aria-label={t("costing:expenses.scope")}
        >
          <ToggleGroupItem value="everyone">
            {t("costing:expenses.everyone")}
          </ToggleGroupItem>
          <ToggleGroupItem value="mine">
            {t("costing:expenses.mine")}
          </ToggleGroupItem>
        </ToggleGroup>
      )}
    </div>
  );

  let content: React.ReactNode;
  if (list.isPending) {
    content = <CostingRowsSkeleton />;
  } else if (list.isError) {
    content = <CostingLoadError onRetry={() => list.refetch()} />;
  } else if (list.data.expenses.length === 0) {
    content = (
      <CostingEmpty
        icon={<Receipt aria-hidden />}
        title={t("costing:expenses.emptyTitle")}
        description={
          status === ALL
            ? t("costing:expenses.emptyDescription")
            : t("costing:expenses.emptyFiltered")
        }
        action={
          canCreateExpenses() ? (
            <Button size="sm" onClick={() => onAddingChange(true)}>
              <Plus aria-hidden />
              {t("costing:expenses.add")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ul aria-label={t("costing:expenses.listLabel")}>
        {list.data.expenses.map((expense) => {
          const mine = Boolean(user && expense.submittedBy === user.id);
          const waiting = expense.status === "submitted";
          const amount = money(expense.amountMinor);
          const meta = [
            expense.projectName,
            expense.taskTitle,
            expense.kind === "material" ? t("costing:kinds.material") : null,
            expense.billable ? t("costing:billable.label") : null,
            expense.submittedByName ?? t("costing:formerMember"),
            day(expense.entryDate),
          ]
            .filter(Boolean)
            .join(" · ");
          // Four eyes: claimants withdraw their own claim instead, and the
          // API refuses to let them approve or void it, unless nobody else may.
          const canDecide =
            canApproveExpenses() &&
            (!mine || list.data.selfApproval === "only_you");
          // The claimant adds it while the claim waits; others open it.
          const receiptEditable = waiting && mine && canCreateExpenses();
          const actions = [
            (expense.receiptCount > 0 || receiptEditable) && (
              <Button
                key="receipt"
                size="xs"
                variant="ghost"
                aria-label={t("costing:receipt.open", {
                  description: expense.description,
                })}
                onClick={() => setReceiptOf(expense)}
              >
                <Paperclip aria-hidden />
                {expense.receiptCount > 0
                  ? t("costing:receipt.button", {
                      count: expense.receiptCount,
                    })
                  : t("costing:receipt.add")}
              </Button>
            ),
            waiting && canDecide && (
              <Button
                key="approve"
                size="xs"
                disabled={decide.isPending}
                onClick={() =>
                  mine
                    ? setDeciding({ expense, decision: "approve" })
                    : run(expense, "approve")
                }
              >
                {t("costing:expenses.approve")}
              </Button>
            ),
            waiting && canDecide && !mine && (
              <Button
                key="reject"
                size="xs"
                variant="outline"
                disabled={decide.isPending}
                onClick={() => setDeciding({ expense, decision: "reject" })}
              >
                {t("costing:expenses.reject")}
              </Button>
            ),
            waiting && mine && canCreateExpenses() && (
              <Button
                key="withdraw"
                size="xs"
                variant="outline"
                disabled={decide.isPending}
                onClick={() => run(expense, "withdraw")}
              >
                {t("costing:expenses.withdraw")}
              </Button>
            ),
            expense.status === "approved" && canDecide && (
              <Button
                key="void"
                size="xs"
                variant="ghost"
                disabled={decide.isPending}
                onClick={() => setDeciding({ expense, decision: "void" })}
              >
                {t("costing:expenses.void")}
              </Button>
            ),
          ].filter(Boolean);
          return (
            <li
              key={expense.id}
              className="flex flex-col gap-2 border-border/50 border-b px-3 py-2.5 sm:flex-row sm:items-center sm:gap-4 sm:px-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-start gap-3">
                  <span className="line-clamp-2 min-w-0 flex-1 break-words font-medium text-sm">
                    {expense.description}
                  </span>
                  <span className="shrink-0 font-medium text-sm tabular-nums sm:hidden">
                    {amount}
                  </span>
                </div>
                <p className="line-clamp-2 text-muted-foreground text-xs sm:line-clamp-1">
                  <ExpenseStatusBadge
                    status={expense.status}
                    className="me-1.5 align-middle"
                  />
                  {meta}
                </p>
                {expense.decisionNote && (
                  <p className="break-words text-muted-foreground text-xs">
                    {t("costing:expenses.noteShown", {
                      note: expense.decisionNote,
                    })}
                  </p>
                )}
              </div>
              <span className="hidden shrink-0 text-right font-medium text-sm tabular-nums sm:block sm:min-w-24">
                {amount}
              </span>
              {/* Kept on wider screens so amounts line up across rows. */}
              <div
                className={cn(
                  "flex shrink-0 flex-wrap gap-1.5 sm:w-56 sm:justify-end",
                  actions.length === 0 && "max-sm:hidden",
                )}
              >
                {actions}
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <div>
      {toolbar}
      {content}
      <ExpenseFormDialog
        workspaceId={workspaceId}
        open={adding}
        onOpenChange={onAddingChange}
      />
      <ExpenseReceiptDialog
        workspaceId={workspaceId}
        expense={receiptOf}
        canEdit={Boolean(
          receiptOf &&
            user &&
            receiptOf.submittedBy === user.id &&
            receiptOf.status === "submitted",
        )}
        onClose={() => {
          setReceiptOf(null);
          // The count on the row follows what was added or removed.
          void list.refetch();
        }}
      />
      <ExpenseDecisionDialog
        decision={deciding?.decision ?? null}
        own={Boolean(user && deciding?.expense.submittedBy === user.id)}
        description={deciding?.expense.description ?? ""}
        pending={decide.isPending}
        onClose={() => setDeciding(null)}
        onConfirm={(note) =>
          deciding && run(deciding.expense, deciding.decision, note)
        }
      />
      <PreflightDialog
        {...preflight.dialogProps}
        describe={(problem) => budgetProblemText(t, problem)}
      />
    </div>
  );
}
