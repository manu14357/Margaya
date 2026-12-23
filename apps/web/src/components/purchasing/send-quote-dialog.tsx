import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SectionList } from "@/components/maintenance/maintenance-common";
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
import type { SentQuote, SentQuotes } from "@/fetchers/purchasing/rfqs";
import useGetConfig from "@/hooks/queries/config/use-get-config";
import { formatDateMedium } from "@/lib/format";
import { useQuoteError } from "./quote-ui";
import { ShareLinkOnce } from "./share-link-once";
import { FormError } from "./supplier-ui";

type Recipient = { id: string; name: string; email: string | null };

/**
 * Sends a request, or one quote, and then shows each supplier's link: the
 * only time it can be read. The links never reach the query cache.
 */
export function SendQuoteDialog({
  number,
  description,
  recipients,
  send,
  open,
  onOpenChange,
}: {
  number: string;
  description: string;
  recipients: readonly Recipient[];
  send: (email: boolean) => Promise<SentQuotes>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const explain = useQuoteError();
  const { data: config } = useGetConfig();
  const canEmail = config?.hasSmtp === true;
  const [email, setEmail] = useState(true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<SentQuote[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setEmail(true);
    setError(null);
    setSent(null);
  }, [open]);

  const submit = async () => {
    setPending(true);
    setError(null);
    try {
      setSent((await send(canEmail && email)).sent);
    } catch (caught) {
      setError(explain(caught));
    } finally {
      setPending(false);
    }
  };

  // Null for somebody who may not see prices: the link would show them.
  const linksHidden = sent?.some((quote) => quote.url === null) ?? false;

  const status = ({ email: mail, url }: SentQuote) => {
    if (mail.status !== "sent" && url === null) {
      return t("purchasing:quotes.send.notReached");
    }
    switch (mail.status) {
      case "sent":
        return t("purchasing:quotes.send.emailSent", { address: mail.to });
      case "failed":
        return t("purchasing:quotes.send.emailFailed", { address: mail.to });
      case "no_address":
        return t("purchasing:quotes.send.emailNone");
      default:
        return t("purchasing:quotes.send.emailNotSent");
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {sent
              ? linksHidden
                ? t("purchasing:quotes.send.sentHiddenTitle")
                : t("purchasing:quotes.send.sentTitle")
              : t("purchasing:quotes.send.title", { number })}
          </DialogTitle>
          <DialogDescription>
            {sent?.[0]
              ? linksHidden
                ? t("purchasing:quotes.send.sentHiddenDescription")
                : t("purchasing:quotes.send.sentDescription", {
                    date: formatDateMedium(sent[0].expiresAt, i18n.language),
                  })
              : description}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {sent ? (
            <ul className="space-y-4">
              {sent.map((quote) => (
                <li key={quote.quoteId} className="space-y-1">
                  {quote.url ? (
                    <ShareLinkOnce url={quote.url} label={quote.supplierName} />
                  ) : (
                    <p className="font-medium text-foreground text-sm">
                      {quote.supplierName}
                    </p>
                  )}
                  <p className="text-muted-foreground text-xs">
                    {status(quote)}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <>
              <SectionList>
                {recipients.map((recipient) => (
                  <li
                    key={recipient.id}
                    className="flex min-w-0 flex-col gap-0.5 px-3 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
                  >
                    <span className="min-w-0 truncate text-sm">
                      {recipient.name}
                    </span>
                    <span className="min-w-0 truncate text-muted-foreground text-xs">
                      {recipient.email ?? t("purchasing:quotes.send.noAddress")}
                    </span>
                  </li>
                ))}
              </SectionList>
              {canEmail ? (
                <div className="flex items-start gap-2">
                  <Checkbox
                    id={id}
                    className="mt-0.5"
                    checked={email}
                    onCheckedChange={(checked) => setEmail(checked === true)}
                  />
                  <div className="space-y-0.5">
                    <label htmlFor={id} className="text-sm">
                      {t("purchasing:quotes.send.email")}
                    </label>
                    <p className="text-muted-foreground text-xs">
                      {t("purchasing:quotes.send.emailHint")}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-muted-foreground text-sm">
                  {t("purchasing:quotes.send.emailOff")}
                </p>
              )}
              <FormError>{error}</FormError>
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          {sent ? (
            <Button onClick={() => onOpenChange(false)}>
              {t("purchasing:quotes.send.done")}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                {t("purchasing:quotes.form.cancel")}
              </Button>
              <Button loading={pending} onClick={() => void submit()}>
                {t("purchasing:quotes.send.confirm")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
