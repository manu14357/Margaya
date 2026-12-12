import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { submissionKey } from "@/components/inventory/count-errors";
import { ConfirmDelete } from "@/components/maintenance/maintenance-common";
import { ConfirmStep } from "@/components/purchasing/quote-ui";
import { ShareLinkDialog } from "@/components/purchasing/share-link-dialog";
import type { CreatedQuote, Quote } from "@/fetchers/sales/quotes";
import type { QuoteMutations } from "@/hooks/mutations/sales/use-quote-mutations";
import { toast } from "@/lib/toast";
import { QuoteAcceptDialog, QuoteLoseDialog } from "./quote-answer-dialogs";
import { QuoteEditDialog } from "./quote-edit-dialog";
import { QuoteSendDialog } from "./quote-send-dialog";
import {
  can,
  QUOTE_RECORD,
  useQuoteError,
  useQuoteName,
  useQuoteProblem,
} from "./quote-ui";

export type QuoteStep =
  | "edit"
  | "send"
  | "email"
  | "links"
  | "accept"
  | "lose"
  | "revise"
  | "copy"
  | "cancel"
  | "delete";

/** The dialogs of a quote's steps; one is open at a time. */
export function QuoteDialogs({
  workspaceId,
  quote,
  mutations,
  step,
  onStepChange,
  onOpenQuote,
}: {
  workspaceId: string;
  quote: Quote;
  mutations: QuoteMutations;
  step: QuoteStep | null;
  onStepChange: (step: QuoteStep | null) => void;
  /** Goes to the revision or the copy that was made. */
  onOpenQuote: (quoteId: string) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const nameOf = useQuoteName();
  const describe = useQuoteProblem();
  const explain = useQuoteError();
  const failed = (caught: unknown) => toast.error(explain(caught));
  const asked = useAskedSave<CreatedQuote>(failed);
  // One key per opening: a double click copies once.
  const copyKey = useRef(submissionKey());
  useEffect(() => {
    if (step === "copy") copyKey.current = submissionKey();
  }, [step]);
  const name = nameOf(quote);
  const dialog = (wanted: QuoteStep) => ({
    open: step === wanted,
    onOpenChange: (open: boolean) => onStepChange(open ? wanted : null),
  });

  return (
    <>
      <QuoteEditDialog
        workspaceId={workspaceId}
        quote={quote}
        update={mutations.update}
        {...dialog("edit")}
      />
      <QuoteSendDialog
        workspaceId={workspaceId}
        quote={quote}
        mutations={mutations}
        again={step === "email"}
        open={step === "send" || step === "email"}
        onOpenChange={(open) => !open && onStepChange(null)}
      />
      <ShareLinkDialog
        workspaceId={workspaceId}
        recordType={QUOTE_RECORD}
        recordId={quote.id}
        kind="sales_quote"
        wording={{
          title: t("sales:quotes.links.title"),
          description: quote.onlineAnswers
            ? t("sales:quotes.links.description")
            : t("sales:quotes.links.descriptionNoAnswers"),
          canCreate: can(quote, "share"),
        }}
        {...dialog("links")}
      />
      <QuoteAcceptDialog
        quote={quote}
        accept={mutations.accept}
        {...dialog("accept")}
      />
      <QuoteLoseDialog
        workspaceId={workspaceId}
        lose={mutations.lose}
        {...dialog("lose")}
      />
      <ConfirmStep
        title={t("sales:quotes.revise.title", { quote: name })}
        description={t("sales:quotes.revise.description")}
        action={t("sales:quotes.actions.revise")}
        pending={mutations.revise.isPending}
        onConfirm={() =>
          mutations.revise.mutate(undefined, {
            onSuccess: (next) => {
              toast.success(t("sales:quotes.toast.revised"));
              onStepChange(null);
              onOpenQuote(next.id);
            },
            onError: failed,
          })
        }
        {...dialog("revise")}
      />
      <ConfirmStep
        title={t("sales:quotes.copy.title", { quote: name })}
        description={t("sales:quotes.copy.description")}
        action={t("sales:quotes.actions.copy")}
        pending={mutations.copy.isPending}
        onConfirm={() =>
          void asked.save(async (acknowledgedWarnings) => {
            const made = await mutations.copy.mutateAsync({
              acknowledgedWarnings,
              idempotencyKey: copyKey.current,
            });
            toast.success(
              t("sales:quotes.toast.created", { number: made.number }),
            );
            onStepChange(null);
            onOpenQuote(made.id);
            return made;
          })
        }
        {...dialog("copy")}
      />
      <ConfirmStep
        title={t("sales:quotes.cancel.title", { quote: name })}
        description={t("sales:quotes.cancel.description")}
        action={t("sales:quotes.actions.cancel")}
        destructive
        pending={mutations.cancel.isPending}
        onConfirm={() =>
          mutations.cancel.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("sales:quotes.toast.cancelled"));
              onStepChange(null);
            },
            onError: failed,
          })
        }
        {...dialog("cancel")}
      />
      <ConfirmDelete
        name={name}
        description={
          quote.revision === 0
            ? t("sales:quotes.delete.description")
            : t("sales:quotes.delete.revisionDescription")
        }
        pending={mutations.remove.isPending}
        onConfirm={() =>
          mutations.remove.mutate(undefined, {
            onSuccess: ({ restoredId }) => {
              toast.success(t("sales:quotes.toast.deleted", { quote: name }));
              if (restoredId) {
                onOpenQuote(restoredId);
                return;
              }
              void navigate({
                to: "/dashboard/workspace/$workspaceId/sales",
                params: { workspaceId },
                search: { tab: "quotes" },
                replace: true,
              });
            },
            onError: failed,
          })
        }
        {...dialog("delete")}
      />
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}
