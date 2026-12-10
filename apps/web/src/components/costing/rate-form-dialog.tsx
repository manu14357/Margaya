import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useRoleLabel } from "@/components/team/invite-role-select";
import { Button } from "@/components/ui/button";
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
import type { CostRate } from "@/fetchers/costing/costing";
import {
  useCreateCostRate,
  useUpdateCostRate,
} from "@/hooks/mutations/costing/use-costing-mutations";
import useWorkspaceRoles from "@/hooks/queries/workspace/use-workspace-roles";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import {
  moneyInputValue,
  parseMoneyInput,
  todayIso,
} from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { useRateLabels } from "./rate-labels";

// People and roles take labour and bill rates. Work-center rates come with
// work centers and are listed, not added, here.
type Kind = "labour" | "bill";
type Subject = "default" | "member" | "role";
const BUILT_IN_ROLES = ["owner", "admin", "member", "viewer", "guest"];

/**
 * Adds a rate, or edits one. A rate that already priced work keeps its
 * amount and start; only its end and note change (the API refuses the
 * rest), so later rates take over without re-pricing the past.
 */
export function RateFormDialog({
  workspaceId,
  currency,
  rate,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  currency: string;
  rate?: CostRate | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useRateLabels();
  const roleLabel = useRoleLabel();
  const ids = {
    kind: useId(),
    subjectType: useId(),
    subject: useId(),
    amount: useId(),
    from: useId(),
    to: useId(),
    note: useId(),
    error: useId(),
  };
  const create = useCreateCostRate(workspaceId);
  const update = useUpdateCostRate(workspaceId);
  const { data: users } = useGetActiveWorkspaceUsers(workspaceId);
  const { data: customRoles } = useWorkspaceRoles(workspaceId);
  const locked = Boolean(rate?.used);

  const initial = () => ({
    kind: (rate?.kind === "bill" ? "bill" : "labour") as Kind,
    subjectType: (rate?.subjectType === "member" || rate?.subjectType === "role"
      ? rate.subjectType
      : "default") as Subject,
    subjectId: rate?.subjectId ?? "",
    amount: rate ? moneyInputValue(rate.rateMinor, currency) : "",
    from: rate?.validFrom ?? todayIso(),
    to: rate?.validTo ?? "",
    note: rate?.note ?? "",
  });
  const [form, setForm] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initial());
      setError(null);
    }
  }
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const members = (users?.members ?? []).map((member) => ({
    id: member.userId,
    name: member.user?.name ?? member.userId,
  }));
  const roles = [
    ...BUILT_IN_ROLES,
    ...(customRoles ?? [])
      .map((role) => role.role)
      .filter((role) => !BUILT_IN_ROLES.includes(role)),
  ];
  const subjectName =
    form.subjectType === "member"
      ? members.find((member) => member.id === form.subjectId)?.name
      : form.subjectId
        ? roleLabel(form.subjectId)
        : undefined;

  const pending = create.isPending || update.isPending;
  const fail = (failure: Error) =>
    setError(
      failure instanceof HttpError && failure.message
        ? failure.message
        : t("costing:rateForm.error"),
    );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const rateMinor = parseMoneyInput(form.amount, currency);
    if (rateMinor === null)
      return setError(t("costing:rateForm.amountInvalid"));
    if (form.subjectType !== "default" && !form.subjectId) {
      return setError(t("costing:rateForm.subjectRequired"));
    }
    if (form.to && form.to < form.from) {
      return setError(t("costing:rateForm.endBeforeStart"));
    }
    setError(null);
    const done = () => {
      toast.success(
        rate ? t("costing:rateForm.saved") : t("costing:rateForm.added"),
      );
      onOpenChange(false);
    };
    if (rate) {
      update.mutate(
        {
          rateId: rate.id,
          json: locked
            ? { validTo: form.to || null, note: form.note.trim() || null }
            : {
                rateMinor,
                validFrom: form.from,
                validTo: form.to || null,
                note: form.note.trim() || null,
              },
        },
        { onSuccess: done, onError: fail },
      );
      return;
    }
    create.mutate(
      {
        kind: form.kind,
        subjectType: form.subjectType,
        subjectId: form.subjectType === "default" ? null : form.subjectId,
        rateMinor,
        validFrom: form.from,
        validTo: form.to || null,
        note: form.note.trim() || null,
      },
      { onSuccess: done, onError: fail },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {rate
                ? t("costing:rateForm.editTitle")
                : t("costing:rateForm.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {locked
                ? t("costing:rateForm.usedHint")
                : t("costing:rateForm.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.kind}>{t("costing:rateForm.kind")}</Label>
                <Select
                  value={form.kind}
                  disabled={Boolean(rate)}
                  onValueChange={(value) =>
                    set("kind", value === "bill" ? "bill" : "labour")
                  }
                >
                  <SelectTrigger id={ids.kind} className="w-full">
                    <SelectValue>{labels.kind[form.kind]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="labour">{labels.kind.labour}</SelectItem>
                    <SelectItem value="bill">{labels.kind.bill}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.subjectType}>
                  {t("costing:rateForm.appliesTo")}
                </Label>
                <Select
                  value={form.subjectType}
                  disabled={Boolean(rate)}
                  onValueChange={(value) => {
                    set(
                      "subjectType",
                      value === "member" || value === "role"
                        ? value
                        : "default",
                    );
                    set("subjectId", "");
                  }}
                >
                  <SelectTrigger id={ids.subjectType} className="w-full">
                    <SelectValue>
                      {labels.subject[form.subjectType]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="default">
                      {labels.subject.default}
                    </SelectItem>
                    <SelectItem value="role">{labels.subject.role}</SelectItem>
                    <SelectItem value="member">
                      {labels.subject.member}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            {form.subjectType !== "default" && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.subject}>
                  {form.subjectType === "member"
                    ? t("costing:rateForm.person")
                    : t("costing:rateForm.role")}
                </Label>
                <Select
                  value={form.subjectId}
                  disabled={Boolean(rate)}
                  onValueChange={(value) =>
                    set("subjectId", String(value ?? ""))
                  }
                >
                  <SelectTrigger id={ids.subject} className="w-full">
                    <SelectValue>
                      {subjectName ?? t("costing:rateForm.choose")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {form.subjectType === "member"
                      ? members.map((member) => (
                          <SelectItem key={member.id} value={member.id}>
                            {member.name}
                          </SelectItem>
                        ))
                      : roles.map((role) => (
                          <SelectItem key={role} value={role}>
                            {roleLabel(role)}
                          </SelectItem>
                        ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.amount}>
                {t("costing:rateForm.amount", { currency })}
              </Label>
              <Input
                id={ids.amount}
                required
                inputMode="decimal"
                autoComplete="off"
                disabled={locked}
                value={form.amount}
                onChange={(event) => set("amount", event.target.value)}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.from}>{t("costing:rateForm.from")}</Label>
                <Input
                  id={ids.from}
                  type="date"
                  required
                  disabled={locked}
                  value={form.from}
                  onChange={(event) => set("from", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.to}>{t("costing:rateForm.to")}</Label>
                <Input
                  id={ids.to}
                  type="date"
                  value={form.to}
                  min={form.from}
                  onChange={(event) => set("to", event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.note}>{t("costing:rateForm.note")}</Label>
              <Input
                id={ids.note}
                maxLength={500}
                value={form.note}
                onChange={(event) => set("note", event.target.value)}
              />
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
              disabled={pending}
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={pending}>
              {rate ? t("costing:rateForm.save") : t("costing:rateForm.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
