import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  useAttachReceipt,
  useCreateExpense,
} from "@/hooks/mutations/costing/use-costing-mutations";
import { useCostingSettings } from "@/hooks/queries/costing/use-costing";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { parseMoneyInput, todayIso } from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { budgetProblemText } from "./budget-problem-text";
import { isReceiptFile, RECEIPT_ACCEPT } from "./expense-receipt-dialog";

type Kind = "expense" | "material";

/**
 * Submits an expense claim. From the Expenses tab the project is picked;
 * from a task's cost card the project and task are fixed.
 */
export function ExpenseFormDialog({
  workspaceId,
  open,
  onOpenChange,
  projectId: fixedProjectId,
  taskId,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId?: string;
  taskId?: string;
}) {
  const { t } = useTranslation();
  const ids = {
    project: useId(),
    description: useId(),
    amount: useId(),
    date: useId(),
    kind: useId(),
    billable: useId(),
    receipt: useId(),
    receiptHint: useId(),
    error: useId(),
  };
  const settings = useCostingSettings(workspaceId, open);
  const currency = settings.data?.currency ?? "USD";
  const { data: projects } = useGetProjects({ workspaceId });
  const create = useCreateExpense(workspaceId);
  const attach = useAttachReceipt(workspaceId);
  const preflight = usePreflight();
  const [projectId, setProjectId] = useState(fixedProjectId ?? "");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(todayIso());
  const [kind, setKind] = useState<Kind>("expense");
  const [billable, setBillable] = useState<boolean | null>(null);
  const [receipt, setReceipt] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setProjectId(fixedProjectId ?? "");
      setDescription("");
      setAmount("");
      setDate(todayIso());
      setKind("expense");
      setBillable(null);
      setReceipt(null);
      setError(null);
    }
  }
  const isBillable = billable ?? settings.data?.defaultBillable ?? false;
  const openProjects = (projects ?? []).filter(
    (project) => !("archivedAt" in project && project.archivedAt),
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const amountMinor = parseMoneyInput(amount, currency);
    if (!projectId) return setError(t("costing:expenseForm.projectRequired"));
    if (!amountMinor) return setError(t("costing:expenseForm.amountInvalid"));
    if (receipt && !isReceiptFile(receipt)) {
      return setError(t("costing:receipt.wrongType"));
    }
    setError(null);
    void preflight
      .run((acknowledgedWarnings) =>
        create.mutateAsync(
          {
            projectId,
            json: {
              description: description.trim(),
              amountMinor,
              entryDate: date,
              kind,
              billable: isBillable,
              ...(taskId ? { taskId } : {}),
              acknowledgedWarnings,
            },
          },
          {
            onSuccess: (expense) => {
              toast.success(t("costing:expenseForm.submitted"));
              onOpenChange(false);
              // The claim stands without it; the list offers to add it again.
              if (receipt) {
                attach.mutate(
                  { expenseId: expense.id, file: receipt },
                  {
                    onError: () =>
                      toast.error(t("costing:receipt.uploadFailed")),
                  },
                );
              }
            },
            onError: (failure) => {
              // Over budget: the dialog below says it.
              if (readPreflight(failure)) return;
              setError(
                failure instanceof HttpError && failure.message
                  ? failure.message
                  : t("costing:expenseForm.error"),
              );
            },
          },
        ),
      )
      .catch(() => undefined);
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{t("costing:expenseForm.title")}</DialogTitle>
              <DialogDescription>
                {t("costing:expenseForm.description")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              {!fixedProjectId && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.project}>
                    {t("costing:expenseForm.project")}
                  </Label>
                  <Select
                    value={projectId}
                    onValueChange={(value) => setProjectId(String(value ?? ""))}
                  >
                    <SelectTrigger id={ids.project} className="w-full">
                      <SelectValue>
                        {openProjects.find(
                          (project) => project.id === projectId,
                        )?.name ?? t("costing:expenseForm.projectPlaceholder")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {openProjects.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor={ids.description}>
                  {t("costing:expenseForm.what")}
                </Label>
                <Input
                  id={ids.description}
                  required
                  maxLength={500}
                  value={description}
                  placeholder={t("costing:expenseForm.whatPlaceholder")}
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={ids.amount}>
                    {t("costing:expenseForm.amount", { currency })}
                  </Label>
                  <Input
                    id={ids.amount}
                    required
                    inputMode="decimal"
                    autoComplete="off"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    aria-describedby={error ? ids.error : undefined}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.date}>
                    {t("costing:expenseForm.date")}
                  </Label>
                  <Input
                    id={ids.date}
                    type="date"
                    required
                    value={date}
                    max={todayIso()}
                    onChange={(event) => setDate(event.target.value)}
                  />
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={ids.kind}>
                    {t("costing:expenseForm.kind")}
                  </Label>
                  <Select
                    value={kind}
                    onValueChange={(value) =>
                      setKind(value === "material" ? "material" : "expense")
                    }
                  >
                    <SelectTrigger id={ids.kind} className="w-full">
                      <SelectValue>
                        {kind === "material"
                          ? t("costing:kinds.material")
                          : t("costing:kinds.expense")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="expense">
                        {t("costing:kinds.expense")}
                      </SelectItem>
                      <SelectItem value="material">
                        {t("costing:kinds.material")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 sm:h-9 sm:self-end">
                  <Checkbox
                    id={ids.billable}
                    checked={isBillable}
                    onCheckedChange={(checked) => setBillable(checked === true)}
                  />
                  <Label htmlFor={ids.billable}>
                    {t("costing:billable.label")}
                  </Label>
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.receipt}>
                  {t("costing:receipt.label")}
                </Label>
                <Input
                  id={ids.receipt}
                  type="file"
                  accept={RECEIPT_ACCEPT}
                  aria-describedby={ids.receiptHint}
                  onChange={(event) =>
                    setReceipt(event.target.files?.[0] ?? null)
                  }
                />
                <p
                  id={ids.receiptHint}
                  className="text-muted-foreground text-xs"
                >
                  {t("costing:receipt.hint")}
                </p>
              </div>
              {error && (
                <p
                  id={ids.error}
                  role="alert"
                  className="text-destructive-foreground text-sm"
                >
                  {error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={create.isPending}
                onClick={() => onOpenChange(false)}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button type="submit" loading={create.isPending}>
                {t("costing:expenseForm.submit")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PreflightDialog
        {...preflight.dialogProps}
        describe={(problem) => budgetProblemText(t, problem)}
      />
    </>
  );
}
