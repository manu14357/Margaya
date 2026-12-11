import { Ban, ShieldCheck, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { Order } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useReleaseCheck } from "@/hooks/queries/purchasing/use-orders";
import { readPreflight, warningCodes } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { lineTitle, useOrderError, useOrderProblem } from "./order-ui";
import { FormDialog } from "./quote-forms";
import { FormField, orNull } from "./supplier-ui";

type DialogProps = { open: boolean; onOpenChange: (open: boolean) => void };

/**
 * What a release will do, before it happens: what stops it, what to check
 * first, and whether somebody has to approve it.
 */
export function OrderReleaseDialog({
  workspaceId,
  order,
  release,
  open,
  onOpenChange,
}: DialogProps & {
  workspaceId: string;
  order: Order;
  release: OrderMutations["release"];
}) {
  const { t } = useTranslation();
  const describe = useOrderProblem();
  const explain = useOrderError();
  const check = useReleaseCheck(workspaceId, order.id, open);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const problems = check.data?.problems ?? [];
  const blocks = problems.filter((problem) => problem.severity === "block");
  const warnings = problems.filter((problem) => problem.severity === "warn");
  const approval = check.data?.approval ?? null;

  const submit = () => {
    setError(null);
    release.mutate(
      { acknowledgedWarnings: warningCodes(warnings) },
      {
        onSuccess: ({ outcome }) => {
          toast.success(
            outcome === "in_approval"
              ? t("purchasing:orders.toast.sentForApproval")
              : t("purchasing:orders.toast.released", { number: order.number }),
          );
          onOpenChange(false);
        },
        onError: (caught) => {
          // Something changed since the check: show what it says now.
          if (readPreflight(caught)) void check.refetch();
          else setError(explain(caught));
        },
      },
    );
  };

  const list = (items: typeof problems) => (
    <ul className="space-y-1">
      {items.map((problem) => (
        <li key={`${problem.code}-${problem.target?.id ?? ""}`}>
          {describe(problem)}
        </li>
      ))}
    </ul>
  );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        order.amending
          ? t("purchasing:orders.release.titleChange", {
              number: order.number,
              revision: order.revision + 1,
            })
          : t("purchasing:orders.release.title", { number: order.number })
      }
      description={
        order.amending
          ? t("purchasing:orders.release.descriptionChange")
          : t("purchasing:orders.release.description")
      }
      submitLabel={
        approval
          ? t("purchasing:orders.release.ask")
          : t("purchasing:orders.release.submit")
      }
      submitDisabled={!check.data || check.isFetching || blocks.length > 0}
      pending={release.isPending}
      error={error}
      onSubmit={submit}
    >
      {check.isError ? (
        <LoadError onRetry={() => void check.refetch()} />
      ) : !check.data ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-4 w-3/4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      ) : (
        <>
          {blocks.length > 0 && (
            <Alert variant="error">
              <Ban aria-hidden />
              <AlertTitle>{t("purchasing:orders.release.blocked")}</AlertTitle>
              <AlertDescription>{list(blocks)}</AlertDescription>
            </Alert>
          )}
          {warnings.length > 0 && (
            <Alert variant="warning">
              <TriangleAlert aria-hidden />
              <AlertTitle>{t("purchasing:orders.release.checks")}</AlertTitle>
              <AlertDescription>{list(warnings)}</AlertDescription>
            </Alert>
          )}
          {approval && (
            <Alert variant="info">
              <ShieldCheck aria-hidden />
              <AlertTitle>{t("purchasing:orders.release.needs")}</AlertTitle>
              <AlertDescription>
                {t("purchasing:orders.release.needsWhy", {
                  policy: approval.policyName,
                })}
              </AlertDescription>
            </Alert>
          )}
          {problems.length === 0 && !approval && (
            <p className="text-muted-foreground text-sm">
              {t("purchasing:orders.release.ready")}
            </p>
          )}
        </>
      )}
    </FormDialog>
  );
}

/** A step that asks why: a change, a cancellation, a line closed short. */
export function ReasonDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  dismissLabel,
  required = false,
  pending,
  onSubmit,
}: DialogProps & {
  title: string;
  description: string;
  submitLabel: string;
  /** For steps called "cancel", where a Cancel button would mislead. */
  dismissLabel?: string;
  required?: boolean;
  pending: boolean;
  /** Reject to keep the dialog open with the error in words. */
  onSubmit: (reason: string | null) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useOrderError();
  const [reason, setReason] = useState("");
  const saving = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      submitLabel={submitLabel}
      dismissLabel={dismissLabel}
      submitDisabled={required && !reason.trim()}
      pending={pending}
      error={error}
      onSubmit={() => {
        // A fast second press says the same thing again.
        if (saving.current) return;
        saving.current = true;
        setError(null);
        onSubmit(orNull(reason))
          .then(
            () => onOpenChange(false),
            (caught) => {
              // Warnings are asked about in their own dialog.
              if (!readPreflight(caught)) setError(explain(caught));
            },
          )
          .finally(() => {
            saving.current = false;
          });
      }}
    >
      <FormField
        id={id}
        label={
          required
            ? t("purchasing:orders.reason")
            : t("purchasing:orders.reasonOptional")
        }
      >
        <Textarea
          id={id}
          rows={2}
          maxLength={500}
          autoFocus
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Notes what the supplier said on the phone or by email. */
export function OrderConfirmDialog({
  order,
  confirm,
  open,
  onOpenChange,
}: DialogProps & { order: Order; confirm: OrderMutations["confirm"] }) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const explain = useOrderError();
  const [name, setName] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [lineDates, setLineDates] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const waiting = order.lines.filter((line) => !line.complete);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    setName(order.contact?.name ?? "");
    setDate(order.promisedDate ?? order.requiredDate ?? "");
    setNote("");
    setLineDates(
      Object.fromEntries(
        waiting.map((line) => [line.id, line.promisedDate ?? ""]),
      ),
    );
    setError(null);
  }, [open]);

  const submit = () => {
    setError(null);
    confirm.mutate(
      {
        name: name.trim(),
        note: orNull(note),
        ...(date ? { promisedDate: date } : {}),
        lines: waiting
          .filter(
            (line) => (lineDates[line.id] ?? "") !== (line.promisedDate ?? ""),
          )
          .map((line) => ({
            lineId: line.id,
            promisedDate: lineDates[line.id] || null,
          })),
      },
      {
        onSuccess: () => {
          toast.success(t("purchasing:orders.toast.confirmed"));
          onOpenChange(false);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:orders.confirm.title")}
      description={t("purchasing:orders.confirm.description")}
      submitLabel={t("purchasing:orders.confirm.submit")}
      submitDisabled={!name.trim()}
      pending={confirm.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={id("name")} label={t("purchasing:orders.confirm.by")}>
          <Input
            id={id("name")}
            value={name}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField
          id={id("date")}
          label={t("purchasing:orders.fields.promisedDate")}
        >
          <Input
            id={id("date")}
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </FormField>
      </div>
      {waiting.length > 1 && (
        <fieldset className="min-w-0 space-y-2">
          <legend className="font-medium text-sm">
            {t("purchasing:orders.confirm.lines")}
          </legend>
          <ul className="divide-y divide-border/60 rounded-md border border-border">
            {waiting.map((line) => (
              <li
                key={line.id}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
              >
                <span className="min-w-0 flex-1 basis-40 break-words text-sm">
                  {lineTitle(line)}
                </span>
                <Input
                  type="date"
                  className="w-40"
                  aria-label={t("purchasing:orders.confirm.dateOf", {
                    name: lineTitle(line),
                  })}
                  value={lineDates[line.id] ?? ""}
                  onChange={(event) =>
                    setLineDates((current) => ({
                      ...current,
                      [line.id]: event.target.value,
                    }))
                  }
                />
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <FormField id={id("note")} label={t("purchasing:orders.confirm.note")}>
        <Textarea
          id={id("note")}
          rows={2}
          maxLength={5_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
