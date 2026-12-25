import { MailX } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { AiHelpLocale } from "@/fetchers/ai/commercial";
import type { Order } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useEmailDraft } from "@/hooks/queries/purchasing/use-orders";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import { formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useOrderError, useOrderProblem } from "./order-ui";
import { FormDialog } from "./quote-forms";
import { FormField, useGuardedSave } from "./supplier-ui";

/** The addresses in a typed list: commas, semicolons, spaces or lines. */
export function readAddresses(value: string): string[] {
  return [...new Set(value.split(/[\s,;]+/).filter(Boolean))];
}

/**
 * The copy list every document email takes, typed like the To field. The
 * API leaves out anyone already in To.
 */
export function EmailCcField({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <FormField
      id={id}
      label={t("records:email.cc")}
      hint={t("records:email.ccHint")}
    >
      <Input
        id={id}
        value={value}
        inputMode="email"
        autoComplete="off"
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  );
}

/**
 * Emails the released order with its PDF. The text is a draft the API wrote
 * in the language chosen here; each opening can send once.
 */
export function OrderEmailDialog({
  workspaceId,
  order,
  email,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Order;
  email: OrderMutations["email"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const describe = useOrderProblem();
  const explain = useOrderError();
  const [locale, setLocale] = useState(i18n.language);
  const draft = useEmailDraft(workspaceId, order.id, locale, open);
  // Null until typed over: the draft then counts.
  const [to, setTo] = useState<string | null>(null);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [includeLink, setIncludeLink] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const submission = useSubmissionKey();
  const saving = useRef(false);
  const guarded = useGuardedSave<unknown>((caught) =>
    setError(explain(caught)),
  );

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
    // A second press while the first is running, or asks its question.
    if (saving.current) return;
    saving.current = true;
    const what = {
      to: recipients,
      cc: readAddresses(cc),
      subject: values.subject.trim(),
      message: values.message.trim(),
      includeLink,
      locale,
    };
    const run = guarded.save(async (acknowledgedWarnings) => {
      const result = await email.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(
        t("purchasing:orders.toast.sent", { to: recipients.join(", ") }),
      );
      onOpenChange(false);
      return result;
    });
    void run.finally(() => {
      saving.current = false;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("purchasing:orders.send.title", { number: order.number })}
        description={t("purchasing:orders.send.description")}
        submitLabel={t("purchasing:orders.send.submit")}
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
                <AlertTitle>{t("purchasing:orders.send.offTitle")}</AlertTitle>
                <AlertDescription>
                  {t("purchasing:orders.send.offDescription")}
                </AlertDescription>
              </Alert>
            )}
            {order.sentAt && (
              <p className="text-muted-foreground text-sm">
                {t("purchasing:orders.send.lastSent", {
                  to: order.sentTo ?? "",
                  date: formatDateTime(order.sentAt, i18n.language),
                })}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField
                id={id("to")}
                label={t("purchasing:orders.send.to")}
                hint={t("purchasing:orders.send.toHint")}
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
                label={t("purchasing:orders.send.language")}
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
              label={t("purchasing:orders.send.subject")}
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
              label={t("purchasing:orders.send.message")}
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
            {order.lines.some((line) => line.late) && (
              <AiWords
                workspaceId={workspaceId}
                app="purchasing"
                projectId={order.project?.id}
                topic={{ kind: "late_order", orderId: order.id }}
                label={t("ai:commercial.draftLate")}
                locale={locale as AiHelpLocale}
                // Without email here the text goes out some other way.
                {...(available
                  ? { onUse: setMessage }
                  : { copy: true, plain: true })}
              />
            )}
            <div className="flex items-start gap-2">
              <Checkbox
                id={id("link")}
                className="mt-0.5"
                checked={includeLink}
                disabled={!available}
                onCheckedChange={(checked) => setIncludeLink(checked === true)}
              />
              <Label htmlFor={id("link")} className="font-normal leading-5">
                {t("purchasing:orders.send.includeLink")}
              </Label>
            </div>
          </>
        )}
      </FormDialog>
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}
