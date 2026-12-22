import { MailX } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { AiWords } from "@/components/ai-commercial/ai-words";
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
import { useDay } from "@/components/purchasing/quote-ui";
import { ShareLinkOnce } from "@/components/purchasing/share-link-once";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { AiHelpLocale } from "@/fetchers/ai/commercial";
import type { Quote, SentQuote } from "@/fetchers/sales/quotes";
import type { QuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { useQuoteEmailDraft } from "@/hooks/queries/sales/use-quotes";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useQuoteError, useQuoteName, useQuoteProblem } from "./quote-ui";

type Way = "email" | "link" | "mark";

/**
 * Sends a draft: by email with its PDF, as a private link to pass on, or just
 * marked as sent. From then on the quote says what it says now. With `again`
 * a quote that is out already goes to more people by email.
 */
export function QuoteSendDialog({
  workspaceId,
  quote,
  mutations,
  again,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  quote: Quote;
  mutations: Pick<QuoteMutations, "send" | "email">;
  again: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const nameOf = useQuoteName();
  const describe = useQuoteProblem();
  const explain = useQuoteError();
  const [locale, setLocale] = useState(i18n.language);
  const draft = useQuoteEmailDraft(workspaceId, quote.id, locale, open);
  const [way, setWay] = useState<Way | null>(null);
  // Null until typed over: the draft then counts.
  const [to, setTo] = useState<string | null>(null);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [includeLink, setIncludeLink] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<SentQuote["link"]>(null);
  const submission = useSubmissionKey();
  const saving = useRef(false);
  const asked = useAskedSave<unknown>((caught) => setError(explain(caught)));

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh start each time the dialog opens
  useEffect(() => {
    if (!open) return;
    submission.settle();
    setLocale(i18n.language);
    setWay(null);
    setTo(null);
    setCc("");
    setSubject(null);
    setMessage(null);
    setIncludeLink(true);
    setError(null);
    setLink(null);
  }, [open]);

  const available = draft.data?.available ?? false;
  // Without email on this server, a link is the usual way.
  const chosen: Way = again
    ? "email"
    : (way ?? (draft.data && !available ? "link" : "email"));
  const values = {
    to: to ?? draft.data?.to.join(", ") ?? "",
    subject: subject ?? draft.data?.subject ?? "",
    message: message ?? draft.data?.message ?? "",
  };
  const recipients = readAddresses(values.to);
  const ready =
    chosen !== "email" ||
    (available &&
      recipients.length > 0 &&
      values.subject.trim() !== "" &&
      values.message.trim() !== "");

  const submit = () => {
    setError(null);
    // A second press while the first is running, or asks its question.
    if (saving.current) return;
    saving.current = true;
    const email = {
      to: recipients,
      cc: readAddresses(cc),
      subject: values.subject.trim(),
      message: values.message.trim(),
      includeLink,
    };
    const keyFor = (what: unknown) => submission.keyFor(JSON.stringify(what));
    const run = again
      ? mutations.email
          .mutateAsync({
            ...email,
            locale,
            idempotencyKey: keyFor([email, locale]),
          })
          .then(
            () => {
              toast.success(
                t("sales:quotes.toast.emailed", { to: recipients.join(", ") }),
              );
              onOpenChange(false);
            },
            (caught) => setError(explain(caught)),
          )
      : asked.save(async (acknowledgedWarnings) => {
          const what = {
            ...(chosen === "email" ? { email } : {}),
            link: chosen === "link",
            locale,
          };
          const sent = await mutations.send.mutateAsync({
            ...what,
            acknowledgedWarnings,
            idempotencyKey: keyFor(what),
          });
          if (sent.emailed === false) {
            toast.warning(t("sales:quotes.toast.notEmailed"));
          } else {
            toast.success(
              chosen === "email"
                ? t("sales:quotes.toast.emailed", {
                    to: recipients.join(", "),
                  })
                : t("sales:quotes.toast.sent", { number: quote.number }),
            );
          }
          if (sent.link) setLink(sent.link);
          else onOpenChange(false);
          return sent;
        });
    void run.finally(() => {
      saving.current = false;
    });
  };

  if (link) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("sales:quotes.send.linkTitle")}</DialogTitle>
            <DialogDescription>
              {t("sales:quotes.send.linkDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-1.5">
            <ShareLinkOnce
              url={link.url}
              label={t("sales:quotes.send.linkLabel")}
            />
            <p className="text-muted-foreground text-xs">
              {t("sales:quotes.send.linkOnce", {
                date: formatDateMedium(link.expiresAt, i18n.language),
              })}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("sales:quotes.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  const name = nameOf(quote);
  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          again
            ? t("sales:quotes.send.againTitle", { quote: name })
            : t("sales:quotes.send.title", { quote: name })
        }
        description={
          again
            ? t("sales:quotes.send.againDescription")
            : quote.expiresOn
              ? t("sales:quotes.send.descriptionUntil", {
                  date: day(quote.expiresOn),
                })
              : t("sales:quotes.send.descriptionDays", {
                  count: quote.validDays,
                })
        }
        submitLabel={
          chosen === "link"
            ? t("sales:quotes.send.submitLink")
            : chosen === "mark"
              ? t("sales:quotes.send.submitMark")
              : t("sales:quotes.send.submit")
        }
        submitDisabled={!ready}
        pending={mutations.send.isPending || mutations.email.isPending}
        error={error}
        onSubmit={submit}
      >
        {!again && (
          <FormField id={id("way")} label={t("sales:quotes.send.way")}>
            <OptionSelect
              id={id("way")}
              value={chosen}
              options={[
                { value: "email", label: t("sales:quotes.send.wayEmail") },
                { value: "link", label: t("sales:quotes.send.wayLink") },
                { value: "mark", label: t("sales:quotes.send.wayMark") },
              ]}
              onChange={(value) => value && setWay(value as Way)}
            />
          </FormField>
        )}
        {chosen !== "email" ? (
          <p className="text-muted-foreground text-sm">
            {chosen === "link"
              ? quote.onlineAnswers
                ? t("sales:quotes.send.linkHint")
                : t("sales:quotes.send.linkHintNoAnswers")
              : t("sales:quotes.send.markHint")}
          </p>
        ) : draft.isError ? (
          <LoadError onRetry={() => void draft.refetch()} />
        ) : !draft.data ? (
          <div className="space-y-4" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : !available ? (
          <Alert variant="warning">
            <MailX aria-hidden />
            <AlertTitle>{t("sales:quotes.send.offTitle")}</AlertTitle>
            <AlertDescription>
              {t("sales:quotes.send.offDescription")}
            </AlertDescription>
          </Alert>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
              <FormField
                id={id("to")}
                label={t("sales:quotes.send.to")}
                hint={t("sales:quotes.send.toHint")}
              >
                <Input
                  id={id("to")}
                  value={values.to}
                  inputMode="email"
                  autoComplete="off"
                  onChange={(event) => setTo(event.target.value)}
                />
              </FormField>
              <FormField
                id={id("locale")}
                label={t("sales:quotes.send.language")}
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
              label={t("sales:quotes.send.subject")}
            >
              <Input
                id={id("subject")}
                value={values.subject}
                maxLength={200}
                onChange={(event) => setSubject(event.target.value)}
              />
            </FormField>
            <FormField
              id={id("message")}
              label={t("sales:quotes.send.message")}
              hint={t("sales:quotes.send.pdfHint")}
            >
              <Textarea
                id={id("message")}
                rows={7}
                maxLength={5_000}
                value={values.message}
                onChange={(event) => setMessage(event.target.value)}
              />
            </FormField>
            <AiWords
              workspaceId={workspaceId}
              app="sales"
              topic={{ kind: "quote_cover", quoteId: quote.id }}
              label={t("ai:commercial.draftMessage")}
              locale={locale as AiHelpLocale}
              onUse={setMessage}
            />
            <div className="flex items-start gap-2">
              <Checkbox
                id={id("link")}
                className="mt-0.5"
                checked={includeLink}
                onCheckedChange={(checked) => setIncludeLink(checked === true)}
              />
              <Label htmlFor={id("link")} className="font-normal leading-5">
                {quote.onlineAnswers
                  ? t("sales:quotes.send.includeLink")
                  : t("sales:quotes.send.includeLinkNoAnswers")}
              </Label>
            </div>
          </>
        )}
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
