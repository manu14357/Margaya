import { MailX } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import {
  EmailCcField,
  readAddresses,
} from "@/components/purchasing/order-email-dialog";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { ShareLinkOnce } from "@/components/purchasing/share-link-once";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { SentEstimate, ServiceJob } from "@/fetchers/service/jobs";
import type { JobMutations } from "@/hooks/mutations/service/use-job-mutations";
import { useEstimateDraft } from "@/hooks/queries/service/use-jobs";
import { GUEST_LOCALES } from "@/hooks/use-guest-locale";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { useJobCall, useJobError } from "./job-ui";

/** Writes down an answer that came by phone, by email or on paper. */
export function AnswerDialog({
  job,
  mutations,
  answer,
  onClose,
}: {
  job: ServiceJob;
  mutations: JobMutations;
  /** Null: closed. */
  answer: "approved" | "declined" | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const explain = useJobError();
  const { answerEstimate } = mutations;
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!answer) return;
    setName(job.contact?.name ?? "");
    setNote("");
    setError(null);
  }, [answer]);
  const declined = answer === "declined";
  return (
    <FormDialog
      open={answer !== null}
      onOpenChange={(open) => !open && onClose()}
      title={
        declined
          ? t("service:jobs.estimate.answer.declineTitle")
          : t("service:jobs.estimate.answer.approveTitle")
      }
      description={t("service:jobs.estimate.answer.description")}
      submitLabel={
        declined
          ? t("service:jobs.estimate.answer.declined")
          : t("service:jobs.estimate.answer.approved")
      }
      submitDisabled={!name.trim()}
      pending={answerEstimate.isPending}
      error={error}
      onSubmit={() => {
        if (!answer) return;
        setError(null);
        answerEstimate.mutate(
          { answer, name: name.trim(), note: orNull(note) },
          {
            onSuccess: onClose,
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${id}-name`}
        label={t("service:jobs.estimate.answer.name")}
      >
        <Input
          id={`${id}-name`}
          maxLength={200}
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${id}-note`}
        label={t("service:jobs.estimate.answer.note")}
      >
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1_000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/**
 * Sends the estimate by email with its PDF, or only makes the link. Either
 * way the customer approves or declines behind the link, which shows once.
 */
export function SendEstimateDialog({
  workspaceId,
  job,
  mutations,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  job: ServiceJob;
  mutations: JobMutations;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const call = useJobCall();
  const [locale, setLocale] = useState(i18n.language);
  const draft = useEstimateDraft(workspaceId, job.id, locale, open);
  const [byEmail, setByEmail] = useState<boolean | null>(null);
  // Null until typed over: the draft then counts.
  const [to, setTo] = useState<string | null>(null);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<SentEstimate | null>(null);
  const saving = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a fresh start each time the dialog opens
  useEffect(() => {
    if (!open) return;
    setLocale(i18n.language);
    setByEmail(null);
    setTo(null);
    setCc("");
    setSubject(null);
    setMessage(null);
    setError(null);
    setSent(null);
  }, [open]);

  const available = draft.data?.available ?? false;
  // Without email on this server, a link is the way.
  const email = byEmail ?? (draft.data ? available : true);
  const values = {
    to: to ?? draft.data?.to.join(", ") ?? "",
    subject: subject ?? draft.data?.subject ?? "",
    message: message ?? draft.data?.message ?? "",
  };
  const recipients = readAddresses(values.to);
  const ready =
    !email ||
    (available &&
      recipients.length > 0 &&
      values.subject.trim() !== "" &&
      values.message.trim() !== "");

  const submit = () => {
    // A second press would make a second link and turn the first one off.
    if (saving.current) return;
    saving.current = true;
    setError(null);
    const what = email
      ? {
          to: recipients,
          cc: readAddresses(cc),
          subject: values.subject.trim(),
          message: values.message.trim(),
          locale,
        }
      : { to: [], locale };
    void call
      .run(
        what,
        async ({ acknowledgedWarnings }) => {
          const result = await mutations.sendEstimate.mutateAsync({
            ...what,
            acknowledgedWarnings,
          });
          if (email && !result.emailed) {
            toast.warning(t("service:jobs.toast.notEmailed"));
          } else {
            toast.success(t("service:jobs.toast.estimateSent"));
          }
          setSent(result);
        },
        setError,
      )
      .finally(() => {
        saving.current = false;
      });
  };

  if (sent) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("service:jobs.estimate.link.title")}</DialogTitle>
            <DialogDescription>
              {t("service:jobs.estimate.link.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-1.5">
            <ShareLinkOnce
              url={sent.url}
              label={t("purchasing:links.newLink")}
            />
            <p className="text-muted-foreground text-xs">
              {t("purchasing:links.once", {
                date: formatDateMedium(sent.expiresAt, i18n.language),
              })}
            </p>
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("service:jobs.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  let body: ReactNode;
  if (!email) {
    body = (
      <p className="text-muted-foreground text-sm">
        {t("service:jobs.estimate.sendDialog.linkHint")}
      </p>
    );
  } else if (draft.isError) {
    body = <LoadError onRetry={() => void draft.refetch()} />;
  } else if (!draft.data) {
    body = (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  } else if (!available) {
    body = (
      <Alert variant="warning">
        <MailX aria-hidden />
        <AlertTitle>{t("service:jobs.problems.emailOff")}</AlertTitle>
        <AlertDescription>
          {t("service:jobs.estimate.sendDialog.offDescription")}
        </AlertDescription>
      </Alert>
    );
  } else {
    body = (
      <>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <FormField
            id={id("to")}
            label={t("service:jobs.estimate.sendDialog.to")}
            hint={t("service:jobs.estimate.sendDialog.toHint")}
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
            label={t("service:jobs.estimate.sendDialog.language")}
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
          label={t("service:jobs.estimate.sendDialog.subject")}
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
          label={t("service:jobs.estimate.sendDialog.message")}
          hint={t("service:jobs.estimate.sendDialog.messageHint")}
        >
          <Textarea
            id={id("message")}
            rows={7}
            maxLength={5_000}
            value={values.message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </FormField>
      </>
    );
  }

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("service:jobs.estimate.sendDialog.title", {
          number: job.number,
        })}
        description={t("service:jobs.estimate.sendDialog.description")}
        submitLabel={
          email
            ? t("service:jobs.estimate.sendDialog.submit")
            : t("service:jobs.estimate.sendDialog.submitLink")
        }
        submitDisabled={!ready}
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        <FormField
          id={id("way")}
          label={t("service:jobs.estimate.sendDialog.way")}
        >
          <OptionSelect
            id={id("way")}
            value={email ? "email" : "link"}
            options={[
              {
                value: "email",
                label: t("service:jobs.estimate.sendDialog.wayEmail"),
              },
              {
                value: "link",
                label: t("service:jobs.estimate.sendDialog.wayLink"),
              },
            ]}
            onChange={(value) => value && setByEmail(value === "email")}
          />
        </FormField>
        {body}
      </FormDialog>
      {call.dialog}
    </>
  );
}
