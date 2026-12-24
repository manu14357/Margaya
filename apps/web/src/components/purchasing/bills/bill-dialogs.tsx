import { TriangleAlert, UserCheck } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useEditConflict } from "@/components/app-record/edit-conflict";
import { useSignatureStep } from "@/components/signatures/use-signature-step";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Bill } from "@/fetchers/finance/bills";
import { getBill } from "@/fetchers/finance/bills";
import type { BillMutations } from "@/hooks/mutations/finance/use-bill-mutations";
import { toast } from "@/lib/toast";
import { ReasonDialog } from "../order-step-dialogs";
import { FormDialog } from "../quote-forms";
import { FormField, orNull } from "../supplier-ui";
import { isMismatchRefusal, useBillError } from "./bill-ui";

export type BillStep = "edit" | "approve" | "paid" | "void";

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

const today = () => {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** The dialogs of a bill's steps; one is open at a time. */
export function BillDialogs({
  workspaceId,
  bill,
  mutations,
  step,
  onStepChange,
}: {
  workspaceId: string;
  bill: Bill;
  mutations: BillMutations;
  step: BillStep | null;
  onStepChange: (step: BillStep | null) => void;
}) {
  const { t } = useTranslation();
  const credit = bill.kind === "credit";
  const dialog = (name: BillStep) => ({
    open: step === name,
    onOpenChange: (open: boolean) => onStepChange(open ? name : null),
  });
  return (
    <>
      <BillEditDialog
        workspaceId={workspaceId}
        bill={bill}
        mutations={mutations}
        {...dialog("edit")}
      />
      <ApproveDialog
        workspaceId={workspaceId}
        bill={bill}
        mutations={mutations}
        {...dialog("approve")}
      />
      <PaidDialog bill={bill} mutations={mutations} {...dialog("paid")} />
      <ReasonDialog
        required
        title={t("purchasing:bills.void.title", { number: bill.number })}
        description={
          credit
            ? t("purchasing:bills.credit.voidDescription")
            : t("purchasing:bills.void.description")
        }
        submitLabel={
          credit
            ? t("purchasing:bills.credit.void")
            : t("purchasing:bills.void.submit")
        }
        dismissLabel={
          credit
            ? t("purchasing:bills.credit.keep")
            : t("purchasing:bills.void.keep")
        }
        pending={mutations.void.isPending}
        onSubmit={async (reason) => {
          await mutations.void.mutateAsync(reason ?? "");
          toast.success(
            credit
              ? t("purchasing:bills.credit.voidedToast")
              : t("purchasing:bills.toast.voided"),
          );
        }}
        {...dialog("void")}
      />
    </>
  );
}

/**
 * Approves the bill. A bill that doesn't match needs a reason ("Approve
 * anyway"); a workspace that asks signatures for bills asks the password
 * in the signing step.
 */
function ApproveDialog({
  workspaceId,
  bill,
  mutations,
  open,
  onOpenChange,
}: DialogProps & {
  workspaceId: string;
  bill: Bill;
  mutations: BillMutations;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useBillError();
  const step = useSignatureStep(workspaceId, "supplier_bill");
  const [reason, setReason] = useState("");
  const [askReason, setAskReason] = useState(bill.matchResult === "mismatch");
  const [error, setError] = useState<string | null>(null);

  // Filled in when it opens; what loads again meanwhile leaves the typing.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setReason("");
      setAskReason(bill.matchResult === "mismatch");
      setError(null);
    }
  }

  const credit = bill.kind === "credit";
  const problems = bill.lines.reduce(
    (sum, line) => sum + (line.matchProblems?.length ?? 0),
    0,
  );

  const submit = () => {
    setError(null);
    step
      .run(["approved"], (signature) =>
        mutations.approve.mutateAsync({
          overrideReason: askReason ? orNull(reason) : null,
          ...(signature ? { signature } : {}),
        }),
      )
      .then((ran) => {
        if (!ran) return;
        toast.success(
          credit
            ? t("purchasing:bills.credit.approvedToast")
            : t("purchasing:bills.toast.approved"),
        );
        onOpenChange(false);
      })
      .catch((caught) => {
        if (!askReason && isMismatchRefusal(caught)) {
          // It stopped matching since the page loaded.
          setAskReason(true);
        }
        setError(explain(caught));
      });
  };

  return (
    <>
      <FormDialog
        open={open}
        onOpenChange={onOpenChange}
        title={
          askReason
            ? t("purchasing:bills.approve.anywayTitle", { number: bill.number })
            : t("purchasing:bills.approve.title", { number: bill.number })
        }
        description={
          askReason
            ? credit
              ? t("purchasing:bills.credit.anywayDescription")
              : t("purchasing:bills.approve.anywayDescription")
            : credit
              ? t("purchasing:bills.credit.approveDescription")
              : t("purchasing:bills.approve.description")
        }
        submitLabel={
          askReason
            ? t("purchasing:bills.actions.approveAnyway")
            : t("purchasing:bills.actions.approve")
        }
        submitDisabled={askReason && !reason.trim()}
        pending={mutations.approve.isPending}
        error={error}
        onSubmit={submit}
      >
        {bill.selfApproval === "only_you" && (
          <Alert variant="info">
            <UserCheck aria-hidden />
            <AlertTitle>{t("purchasing:bills.approve.aloneTitle")}</AlertTitle>
            <AlertDescription>
              {t("purchasing:bills.approve.aloneDescription")}
            </AlertDescription>
          </Alert>
        )}
        {askReason ? (
          <>
            <Alert variant="warning">
              <TriangleAlert aria-hidden />
              <AlertTitle>
                {credit
                  ? t("purchasing:bills.credit.mismatchTitle")
                  : t("purchasing:bills.approve.mismatchTitle")}
              </AlertTitle>
              <AlertDescription>
                {t("purchasing:bills.approve.mismatchProblems", {
                  count: problems,
                })}
              </AlertDescription>
            </Alert>
            <FormField
              id={`${baseId}-reason`}
              label={t("purchasing:bills.approve.reason")}
            >
              <Textarea
                id={`${baseId}-reason`}
                rows={2}
                maxLength={500}
                autoFocus
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </FormField>
          </>
        ) : (
          step.required && (
            <p className="text-muted-foreground text-sm">
              {t("purchasing:bills.approve.passwordHint")}
            </p>
          )
        )}
      </FormDialog>
      {step.dialog}
    </>
  );
}

/** Sets the day the bill was paid. Margaya only keeps the date. */
function PaidDialog({
  bill,
  mutations,
  open,
  onOpenChange,
}: DialogProps & { bill: Bill; mutations: BillMutations }) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useBillError();
  const credit = bill.kind === "credit";
  const [day, setDay] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Filled in when it opens; what loads again meanwhile leaves the typing.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setDay(bill.paidOn ?? today());
      setError(null);
    }
  }
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        credit
          ? t("purchasing:bills.credit.usedTitle", { number: bill.number })
          : t("purchasing:bills.paidDialog.title", { number: bill.number })
      }
      description={
        credit
          ? t("purchasing:bills.credit.usedDescription")
          : t("purchasing:bills.paidDialog.description")
      }
      submitLabel={
        credit
          ? t("purchasing:bills.credit.markUsed")
          : t("purchasing:bills.paidDialog.submit")
      }
      submitDisabled={!day}
      pending={mutations.paid.isPending}
      error={error}
      onSubmit={() =>
        mutations.paid.mutate(day, {
          onSuccess: () => {
            toast.success(t("purchasing:bills.toast.paid"));
            onOpenChange(false);
          },
          onError: (caught) => setError(explain(caught)),
        })
      }
    >
      <FormField
        id={`${baseId}-day`}
        label={
          credit
            ? t("purchasing:bills.credit.usedOn")
            : t("purchasing:bills.fields.paidOn")
        }
      >
        <Input
          id={`${baseId}-day`}
          type="date"
          value={day}
          onChange={(event) => setDay(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

const detailsOf = (bill: Bill) => ({
  reference: bill.supplierReference ?? "",
  billDate: bill.billDate,
  dueDate: bill.dueDate ?? "",
  notes: bill.notes ?? "",
});

/** The supplier's reference, the dates and the notes. */
function BillEditDialog({
  workspaceId,
  bill,
  mutations,
  open,
  onOpenChange,
}: DialogProps & {
  workspaceId: string;
  bill: Bill;
  mutations: BillMutations;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useBillError();
  const [reference, setReference] = useState("");
  const [billDate, setBillDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState(() => detailsOf(bill));
  const others = useEditConflict();
  const fill = (details: ReturnType<typeof detailsOf>) => {
    setReference(details.reference);
    setBillDate(details.billDate);
    setDueDate(details.dueDate);
    setNotes(details.notes);
  };
  // Filled in when it opens; what loads again meanwhile leaves the typing.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      const fresh = detailsOf(bill);
      setOpened(fresh);
      fill(fresh);
      setError(null);
    }
  }
  const submit = async () => {
    setError(null);
    const met = await others.check(
      opened,
      { reference, billDate, dueDate, notes },
      async () => {
        const now = await getBill(workspaceId, bill.id);
        return { form: detailsOf(now), updatedAt: now.updatedAt };
      },
    );
    if (met) {
      setOpened(met.latest);
      fill(met.draft);
      setError(met.message);
      return;
    }
    mutations.update.mutate(
      {
        supplierReference: orNull(reference),
        billDate,
        dueDate: dueDate || null,
        notes: orNull(notes),
        readAt: others.readAt(),
      },
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) => {
          if (others.late(caught, () => void submit())) return;
          setError(explain(caught));
        },
      },
    );
  };
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:bills.edit.title", { number: bill.number })}
      submitLabel={t("purchasing:bills.edit.submit")}
      submitDisabled={!billDate}
      pending={others.checking || mutations.update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField
        id={id("reference")}
        label={t("purchasing:bills.fields.supplierReference")}
      >
        <Input
          id={id("reference")}
          maxLength={120}
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={id("date")}
          label={t("purchasing:bills.fields.billDate")}
        >
          <Input
            id={id("date")}
            type="date"
            value={billDate}
            onChange={(event) => setBillDate(event.target.value)}
          />
        </FormField>
        <FormField id={id("due")} label={t("purchasing:bills.fields.dueDate")}>
          <Input
            id={id("due")}
            type="date"
            min={billDate || undefined}
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={id("notes")} label={t("purchasing:bills.fields.notes")}>
        <Textarea
          id={id("notes")}
          rows={3}
          maxLength={2000}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
