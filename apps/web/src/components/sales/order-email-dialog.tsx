import { MailX } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import {
  EmailCcField,
  readAddresses,
} from "@/components/purchasing/order-email-dialog";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { SalesOrder } from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useSalesOrderEmailDraft } from "@/hooks/queries/sales/use-sales-orders";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useSalesOrderError, useSalesOrderProblem } from "./order-ui";

/**
 * Emails the order confirmation with its PDF. The text is a draft the API
 * wrote in the language chosen here; each opening can send once.
 */
export function SalesOrderEmailDialog({
  workspaceId,
  order,
  email,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  email: SalesOrderMutations["email"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const describe = useSalesOrderProblem();
  const explain = useSalesOrderError();
  const [locale, setLocale] = useState(i18n.language);
  const draft = useSalesOrderEmailDraft(workspaceId, order.id, locale, open);
  // Null until typed over: the draft then counts.
  const [to, setTo] = useState<string | null>(null);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [includeLink, setIncludeLink] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  const asked = useAskedSave<unknown>((caught) => setError(explain(caught)));

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh email each time the dialog opens
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setLocale(i18n.language);
    setTo(null);
    setCc("");
    setSubject(null);
    setMessage(null);
    setIncludeLink(true);
    setError(null);
  }, [open]);

  const values = {
    to: to ?? draft.data?.to.join(", ") ?? "",
    subject: subject ?? draft.data?.subject ?? "",
    message: message ?? draft.data?.message ?? "",
  };
  const available = draft.data?.available ?? false;
  const recipients = readAddresses(values.to);

  const submit = () => {
    setError(null);
    const what = {
      to: recipients,
      cc: readAddresses(cc),
      subject: values.subject.trim(),
      message: values.message.trim(),
      includeLink,
      locale,
    };
    void asked.save(async (acknowledgedWarnings) => {
      const sent = await email.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(
        t("sales:orders.toast.emailed", { to: recipients.join(", ") }),
      );
      onOpenChange(false);
      return sent;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("sales:orders.send.title", { number: order.number })}
        description={t("sales:orders.send.description")}
        submitLabel={t("sales:orders.send.submit")}
        submitDisabled={
          !available ||
          recipients.length === 0 ||
          !values.subject.trim() ||
          !values.message.trim()
        }
        pending={email.isPending}
        error={error}
        onSubmit={submit}
      >
        {draft.isError ? (
          <LoadError onRetry={() => void draft.refetch()} />
        ) : !draft.data ? (
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : (
          <>
            {!available && (
              <Alert variant="warning">
                <MailX aria-hidden />
                <AlertTitle>{t("sales:orders.send.offTitle")}</AlertTitle>
                <AlertDescription>
                  {t("sales:orders.send.offDescription")}
                </AlertDescription>
              </Alert>
            )}
            {order.emailedAt && (
              <p className="text-muted-foreground text-sm">
                {t("sales:orders.send.lastSent", {
                  to: order.emailedTo ?? "",
                  date: formatDateTime(order.emailedAt, i18n.language),
                })}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField
                id={id("to")}
                label={t("sales:orders.send.to")}
                hint={t("sales:orders.send.toHint")}
              >
                <Input
                  id={id("to")}
                  value={values.to}
                  inputMode="email"
                  autoComplete="off"
                  disabled={!available}
                  onChange={(event) => setTo(event.target.value)}
                />
              </FormField>
              <FormField
                id={id("locale")}
                label={t("sales:orders.send.language")}
              >
                <OptionSelect
                  id={id("locale")}
                  value={locale}
                  onChange={(next) => {
                    if (!next) return;
                    setLocale(next);
                    // The text follows the language; the addresses stay.
                    setTo(values.to);
                    setSubject(null);
                    setMessage(null);
                  }}
                  options={GUEST_LOCALES.map((option) => ({
                    value: option.code,
                    label: option.nativeName,
                  }))}
                />
              </FormField>
            </div>
            <EmailCcField
              id={id("cc")}
              value={cc}
              disabled={!available}
              onChange={setCc}
            />
            <FormField
              id={id("subject")}
              label={t("sales:orders.send.subject")}
            >
              <Input
                id={id("subject")}
                value={values.subject}
                maxLength={200}
                disabled={!available}
                onChange={(event) => setSubject(event.target.value)}
              />
            </FormField>
            <FormField
              id={id("message")}
              label={t("sales:orders.send.message")}
            >
              <Textarea
                id={id("message")}
                rows={7}
                maxLength={5_000}
                value={values.message}
                disabled={!available}
                onChange={(event) => setMessage(event.target.value)}
              />
            </FormField>
            <div className="flex items-start gap-2">
              <Checkbox
                id={id("link")}
                className="mt-0.5"
                checked={includeLink}
                disabled={!available}
                onCheckedChange={(checked) => setIncludeLink(checked === true)}
              />
              <Label htmlFor={id("link")} className="font-normal leading-5">
                {t("sales:orders.send.includeLink")}
              </Label>
            </div>
          </>
        )}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
