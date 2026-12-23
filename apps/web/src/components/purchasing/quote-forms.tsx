import {
  type FormEvent,
  type ReactNode,
  useEffect,
  useId,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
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
import { Textarea } from "@/components/ui/textarea";
import type { Quote, Rfq } from "@/fetchers/purchasing/rfqs";
import {
  useCreateQuote,
  useCreateRfq,
  useQuoteMutations,
  useRfqMutations,
} from "@/hooks/queries/purchasing/use-rfqs";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { PriceInput } from "./price";
import { trimZeros, useQuoteError } from "./quote-ui";
import { SupplierPicker } from "./supplier-picker";
import { FormError, FormField, orNull } from "./supplier-ui";

/** The frame every quote form shares: title, fields, error, two buttons. */
export function FormDialog({
  open,
  onOpenChange,
  title,
  description,
  submitLabel,
  dismissLabel,
  submitDisabled,
  destructive,
  pending,
  error,
  onSubmit,
  children,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  submitLabel: string;
  /** Instead of "Cancel". */
  dismissLabel?: string;
  submitDisabled?: boolean;
  /** For deleting and cancelling. */
  destructive?: boolean;
  pending: boolean;
  error: string | null;
  onSubmit: () => void;
  children: ReactNode;
  className?: string;
}) {
  const { t } = useTranslation();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // A dialog inside a form's React tree would submit that form too.
    event.stopPropagation();
    if (!pending && !submitDisabled) onSubmit();
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={className ?? "sm:max-w-lg"}>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && (
              <DialogDescription>{description}</DialogDescription>
            )}
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {children}
            <FormError>{error}</FormError>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {dismissLabel ?? t("purchasing:quotes.form.cancel")}
            </Button>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              loading={pending}
              disabled={submitDisabled}
            >
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type RfqDraft = {
  title: string;
  dueDate: string;
  requiredDate: string;
  supplierNotes: string;
  internalNotes: string;
};
const rfqDraft = (rfq?: Rfq): RfqDraft => ({
  title: rfq?.title ?? "",
  dueDate: rfq?.dueDate ?? "",
  requiredDate: rfq?.requiredDate ?? "",
  supplierNotes: rfq?.supplierNotes ?? "",
  internalNotes: rfq?.internalNotes ?? "",
});

/** Starts a request for quote, or changes the words and dates of one. */
export function RfqFormDialog({
  workspaceId,
  rfq,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  rfq?: Rfq;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (rfq: Rfq) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useQuoteError();
  const create = useCreateRfq(workspaceId);
  const { update } = useRfqMutations(workspaceId, rfq?.id ?? "");
  const [draft, setDraft] = useState(() => rfqDraft(rfq));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(rfqDraft(rfq));
    setError(null);
  }, [open]);

  const set = (key: keyof RfqDraft) => (value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const submit = () => {
    setError(null);
    const input = {
      title: draft.title.trim(),
      dueDate: draft.dueDate || null,
      requiredDate: draft.requiredDate || null,
      supplierNotes: orNull(draft.supplierNotes),
      internalNotes: orNull(draft.internalNotes),
    };
    (rfq ? update : create).mutate(input, {
      onSuccess: (saved) => {
        toast.success(
          rfq
            ? t("purchasing:quotes.toast.saved")
            : t("purchasing:quotes.toast.created", { number: saved.number }),
        );
        onOpenChange(false);
        onSaved?.(saved);
      },
      onError: (caught) => setError(explain(caught)),
    });
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        rfq
          ? t("purchasing:quotes.form.editTitle")
          : t("purchasing:quotes.form.newTitle")
      }
      description={
        rfq
          ? rfq.status === "sent"
            ? t("purchasing:quotes.form.editSentDescription")
            : undefined
          : t("purchasing:quotes.form.newDescription")
      }
      submitLabel={
        rfq
          ? t("purchasing:quotes.form.save")
          : t("purchasing:quotes.form.create")
      }
      submitDisabled={!draft.title.trim()}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={`${baseId}-title`}
        label={t("purchasing:quotes.form.title")}
      >
        <Input
          id={`${baseId}-title`}
          value={draft.title}
          maxLength={200}
          required
          autoFocus={!rfq}
          autoComplete="off"
          onChange={(event) => set("title")(event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-due`}
          label={t("purchasing:quotes.form.dueDate")}
        >
          <Input
            id={`${baseId}-due`}
            type="date"
            value={draft.dueDate}
            onChange={(event) => set("dueDate")(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${baseId}-required`}
          label={t("purchasing:quotes.form.requiredDate")}
        >
          <Input
            id={`${baseId}-required`}
            type="date"
            value={draft.requiredDate}
            onChange={(event) => set("requiredDate")(event.target.value)}
          />
        </FormField>
      </div>
      <FormField
        id={`${baseId}-supplier-notes`}
        label={t("purchasing:quotes.form.supplierNotes")}
        hint={t("purchasing:quotes.form.supplierNotesHint")}
      >
        <Textarea
          id={`${baseId}-supplier-notes`}
          rows={3}
          maxLength={5_000}
          value={draft.supplierNotes}
          onChange={(event) => set("supplierNotes")(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${baseId}-internal-notes`}
        label={t("purchasing:quotes.form.internalNotes")}
        hint={t("purchasing:quotes.form.internalNotesHint")}
      >
        <Textarea
          id={`${baseId}-internal-notes`}
          rows={2}
          maxLength={5_000}
          value={draft.internalNotes}
          onChange={(event) => set("internalNotes")(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Starts a quote typed in by hand: the supplier and its currency. */
export function NewQuoteDialog({
  workspaceId,
  supplierId: initialSupplier,
  open,
  onOpenChange,
  onSaved,
}: {
  workspaceId: string;
  supplierId?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (quote: Quote) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useQuoteError();
  const create = useCreateQuote(workspaceId);
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [currency, setCurrency] = useState("");
  const [reference, setReference] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setSupplierId(initialSupplier ?? null);
    setCurrency("");
    setReference("");
    setValidUntil("");
    setError(null);
  }, [open, initialSupplier]);

  const submit = () => {
    if (!supplierId) return;
    const code = currency.trim().toUpperCase();
    if (code && !/^[A-Z]{3}$/.test(code)) {
      setError(t("purchasing:quotes.form.currencyInvalid"));
      return;
    }
    setError(null);
    create.mutate(
      {
        supplierId,
        ...(code ? { currency: code } : {}),
        supplierReference: orNull(reference),
        validUntil: validUntil || null,
      },
      {
        onSuccess: (quote) => {
          toast.success(
            t("purchasing:quotes.toast.created", { number: quote.number }),
          );
          onOpenChange(false);
          onSaved(quote);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:quotes.form.newQuoteTitle")}
      description={t("purchasing:quotes.form.newQuoteDescription")}
      submitLabel={t("purchasing:quotes.form.createQuote")}
      submitDisabled={!supplierId}
      pending={create.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={`${baseId}-supplier`}
        label={t("purchasing:quotes.form.supplier")}
      >
        <SupplierPicker
          id={`${baseId}-supplier`}
          workspaceId={workspaceId}
          value={supplierId}
          onChange={(next, supplier) => {
            setSupplierId(next);
            setCurrency(supplier?.currency ?? "");
          }}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-reference`}
          label={t("purchasing:quotes.form.supplierReference")}
        >
          <Input
            id={`${baseId}-reference`}
            value={reference}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => setReference(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${baseId}-valid`}
          label={t("purchasing:quotes.form.validUntil")}
        >
          <Input
            id={`${baseId}-valid`}
            type="date"
            value={validUntil}
            onChange={(event) => setValidUntil(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${baseId}-currency`}
          label={t("purchasing:quotes.form.currency")}
          hint={t("purchasing:quotes.form.currencyHint")}
        >
          <Input
            id={`${baseId}-currency`}
            value={currency}
            maxLength={3}
            autoComplete="off"
            className="uppercase"
            onChange={(event) => setCurrency(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

type QuoteDraft = {
  currency: string;
  exchangeRate: string;
  supplierReference: string;
  validUntil: string;
  shippingCost: string;
  supplierNote: string;
  internalNotes: string;
};
const quoteDraft = (quote: Quote): QuoteDraft => ({
  currency: quote.currency,
  exchangeRate: trimZeros(quote.exchangeRate),
  supplierReference: quote.supplierReference ?? "",
  validUntil: quote.validUntil ?? "",
  shippingCost: trimZeros(quote.shippingCost),
  supplierNote: quote.supplierNote ?? "",
  internalNotes: quote.internalNotes ?? "",
});

/** Changes what a quote says as a whole; its lines have their own form. */
export function QuoteFormDialog({
  workspaceId,
  quote,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  quote: Quote;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const explain = useQuoteError();
  const { update } = useQuoteMutations(workspaceId, quote.id);
  const [draft, setDraft] = useState(() => quoteDraft(quote));
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the record refetches under it
  useEffect(() => {
    if (!open) return;
    setDraft(quoteDraft(quote));
    setError(null);
  }, [open]);

  const set = (key: keyof QuoteDraft) => (value: string) =>
    setDraft((current) => ({ ...current, [key]: value }));
  const currency = draft.currency.trim().toUpperCase();
  const foreign = currency !== quote.companyCurrency;

  const submit = () => {
    if (!/^[A-Z]{3}$/.test(currency)) {
      setError(t("purchasing:quotes.form.currencyInvalid"));
      return;
    }
    setError(null);
    const before = quoteDraft(quote);
    const rate = typedDecimal(draft.exchangeRate);
    const shipping = typedDecimal(draft.shippingCost) || "0";
    update.mutate(
      {
        ...(currency !== quote.currency ? { currency } : {}),
        supplierReference: orNull(draft.supplierReference),
        validUntil: draft.validUntil || null,
        supplierNote: orNull(draft.supplierNote),
        internalNotes: orNull(draft.internalNotes),
        // Amounts only when they changed: someone who may not see prices
        // must not overwrite them with nothing.
        ...(foreign && rate && rate !== before.exchangeRate
          ? { exchangeRate: rate }
          : {}),
        ...(!quote.pricesHidden && shipping !== (before.shippingCost || "0")
          ? { shippingCost: shipping }
          : {}),
      },
      {
        onSuccess: () => {
          toast.success(t("purchasing:quotes.toast.saved"));
          onOpenChange(false);
        },
        onError: (caught) => setError(explain(caught)),
      },
    );
  };

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:quotes.form.editQuoteTitle")}
      submitLabel={t("purchasing:quotes.form.save")}
      pending={update.isPending}
      error={error}
      onSubmit={submit}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${baseId}-reference`}
          label={t("purchasing:quotes.form.supplierReference")}
        >
          <Input
            id={`${baseId}-reference`}
            value={draft.supplierReference}
            maxLength={200}
            autoComplete="off"
            onChange={(event) => set("supplierReference")(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${baseId}-valid`}
          label={t("purchasing:quotes.form.validUntil")}
        >
          <Input
            id={`${baseId}-valid`}
            type="date"
            value={draft.validUntil}
            onChange={(event) => set("validUntil")(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${baseId}-currency`}
          label={t("purchasing:quotes.form.currency")}
        >
          <Input
            id={`${baseId}-currency`}
            value={draft.currency}
            maxLength={3}
            autoComplete="off"
            className="uppercase"
            onChange={(event) => set("currency")(event.target.value)}
          />
        </FormField>
        {!quote.pricesHidden && (
          <FormField
            id={`${baseId}-shipping`}
            label={t("purchasing:quotes.form.shippingCost")}
          >
            <PriceInput
              id={`${baseId}-shipping`}
              value={draft.shippingCost}
              currency={currency || quote.currency}
              onChange={set("shippingCost")}
            />
          </FormField>
        )}
        {foreign && !quote.pricesHidden && (
          <FormField
            id={`${baseId}-rate`}
            label={t("purchasing:quotes.form.exchangeRate")}
            hint={t("purchasing:quotes.form.exchangeRateHint", {
              company: quote.companyCurrency,
              currency: currency || quote.currency,
            })}
            className="sm:col-span-2"
          >
            <Input
              id={`${baseId}-rate`}
              inputMode="decimal"
              value={draft.exchangeRate}
              maxLength={24}
              autoComplete="off"
              onChange={(event) => set("exchangeRate")(event.target.value)}
            />
          </FormField>
        )}
      </div>
      <FormField
        id={`${baseId}-note`}
        label={t("purchasing:quotes.form.supplierNote")}
      >
        <Textarea
          id={`${baseId}-note`}
          rows={2}
          maxLength={5_000}
          value={draft.supplierNote}
          onChange={(event) => set("supplierNote")(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${baseId}-internal`}
        label={t("purchasing:quotes.form.internalNotes")}
        hint={t("purchasing:quotes.form.internalNotesHint")}
      >
        <Textarea
          id={`${baseId}-internal`}
          rows={2}
          maxLength={5_000}
          value={draft.internalNotes}
          onChange={(event) => set("internalNotes")(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
