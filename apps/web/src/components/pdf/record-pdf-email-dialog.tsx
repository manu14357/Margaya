import { MailX } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { RecordPdfRef } from "@/fetchers/pdf/record-pdf";
import { useEmailRecordPdf } from "@/hooks/mutations/pdf/use-email-record-pdf";
import { useRecordPdfEmailDraft } from "@/hooks/queries/pdf/use-record-pdf-email-draft";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

/**
 * Emails a record's customer document (the service report, the return slip)
 * as a PDF. The text is a draft the API wrote in the language chosen here.
 */
export function RecordPdfEmailDialog({
  pdf,
  documentName,
  open,
  onOpenChange,
}: {
  pdf: RecordPdfRef;
  /** What the document is called, for the title: "service report". */
  documentName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const [locale, setLocale] = useState(i18n.language);
  const draft = useRecordPdfEmailDraft(pdf, locale, open);
  const email = useEmailRecordPdf(pdf);
  // Null until typed over: the draft then counts.
  const [to, setTo] = useState<string | null>(null);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saving = useRef(false);
  const asked = useAskedSave<unknown>((caught) =>
    setError(
      caught instanceof HttpError &&
        (caught.status === 403 || caught.status === 404)
        ? t("pdf:ui.forbidden")
        : t("records:email.error"),
    ),
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh email each time the dialog opens
  useEffect(() => {
    if (!open) return;
    setLocale(i18n.language);
    setTo(null);
    setCc("");
    setSubject(null);
    setMessage(null);
    setError(null);
  }, [open]);

  const values = {
    to: to ?? draft.data?.to.join(", ") ?? "",
    subject: subject ?? draft.data?.subject ?? "",
    message: message ?? draft.data?.message ?? "",
  };
  const available = draft.data?.available ?? false;
  const recipients = readAddresses(values.to);
  const lastSent = draft.data?.lastSent;

  const submit = () => {
    setError(null);
    // A second press while the first is running, or asks its question.
    if (saving.current) return;
    saving.current = true;
    void asked
      .save(async (acknowledgedWarnings) => {
        const sent = await email.mutateAsync({
          to: recipients,
          cc: readAddresses(cc),
          subject: values.subject.trim(),
          message: values.message.trim(),
          locale,
          acknowledgedWarnings,
        });
        toast.success(t("records:email.sent", { to: sent.to }));
        onOpenChange(false);
        return sent;
      })
      .finally(() => {
        saving.current = false;
      });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("records:email.title", { document: documentName })}
        description={t("records:email.description")}
        submitLabel={t("records:email.submit")}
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
                <AlertTitle>{t("records:email.offTitle")}</AlertTitle>
                <AlertDescription>
                  {t("records:email.offDescription")}
                </AlertDescription>
              </Alert>
            )}
            {lastSent && (
              <p className="text-muted-foreground text-sm">
                {t("records:email.lastSent", {
                  to: lastSent.to,
                  date: formatDateTime(lastSent.at, i18n.language),
                })}
              </p>
            )}
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField
                id={id("to")}
                label={t("records:email.to")}
                hint={t("records:email.toHint")}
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
              <FormField id={id("locale")} label={t("records:email.language")}>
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
            <FormField id={id("subject")} label={t("records:email.subject")}>
              <Input
                id={id("subject")}
                value={values.subject}
                maxLength={200}
                disabled={!available}
                onChange={(event) => setSubject(event.target.value)}
              />
            </FormField>
            <FormField id={id("message")} label={t("records:email.message")}>
              <Textarea
                id={id("message")}
                rows={7}
                maxLength={5_000}
                value={values.message}
                disabled={!available}
                onChange={(event) => setMessage(event.target.value)}
              />
            </FormField>
          </>
        )}
      </FormDialog>
      <PreflightDialog
        {...asked.dialogProps}
        describe={(problem) =>
          problem.code === "recently_sent"
            ? t("records:email.recentlySent", {
                to: String(problem.values?.to ?? ""),
              })
            : problem.message
        }
      />
    </>
  );
}
