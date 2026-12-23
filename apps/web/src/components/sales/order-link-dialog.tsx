import { Link2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { LinkRow } from "@/components/purchasing/share-link-dialog";
import { ShareLinkOnce } from "@/components/purchasing/share-link-once";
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
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  CreatedShareLink,
  ShareLink,
} from "@/fetchers/purchasing/share-links";
import { SALES_ORDER_RECORD } from "@/hooks/mutations/sales/use-sales-order-mutations";
import {
  useCreateShareLink,
  useRevokeShareLink,
  useShareLinks,
} from "@/hooks/queries/purchasing/use-share-links";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";

/**
 * The links that show a customer where their order is: make one (its address
 * shows once), see visits, and turn one off.
 */
export function SalesOrderLinkDialog({
  workspaceId,
  orderId,
  canShowPrices,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  orderId: string;
  /** Only someone who sees prices may pass them on. */
  canShowPrices: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const record = {
    recordType: SALES_ORDER_RECORD,
    recordId: orderId,
  } as const;
  const links = useShareLinks(workspaceId, record, open);
  const create = useCreateShareLink(workspaceId);
  const revoke = useRevokeShareLink(workspaceId);
  const [showPrices, setShowPrices] = useState(false);
  const [made, setMade] = useState<CreatedShareLink | null>(null);

  const change = (next: boolean) => {
    if (!next) {
      setMade(null);
      setShowPrices(false);
    }
    onOpenChange(next);
  };

  // A double click arrives before the button shows as busy, and would leave
  // a second working link whose address nobody saw.
  const making = useRef(false);
  const make = () => {
    if (making.current) return;
    making.current = true;
    create.mutate(
      { ...record, showPrices: canShowPrices && showPrices },
      {
        onSuccess: setMade,
        onError: (error) =>
          toast.error(errorText(error, t("purchasing:links.createFailed"))),
        onSettled: () => {
          making.current = false;
        },
      },
    );
  };
  const turnOff = (link: ShareLink) =>
    revoke.mutate(link.id, {
      onSuccess: () => {
        if (made?.id === link.id) setMade(null);
        toast.success(t("purchasing:links.turnedOff"));
      },
      onError: (error) =>
        toast.error(errorText(error, t("purchasing:links.turnOffFailed"))),
    });

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("sales:orders.links.title")}</DialogTitle>
          <DialogDescription>
            {t("sales:orders.links.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="flex flex-col gap-5">
          {made ? (
            <div className="flex flex-col gap-1.5" role="status">
              <ShareLinkOnce
                url={made.url}
                label={t("purchasing:links.newLink")}
              />
              <p className="text-muted-foreground text-xs">
                {t("purchasing:links.once", {
                  date: formatDateMedium(made.expiresAt),
                })}
              </p>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              {canShowPrices ? (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id={`${id}-prices`}
                    checked={showPrices}
                    onCheckedChange={(checked) =>
                      setShowPrices(checked === true)
                    }
                  />
                  <Label htmlFor={`${id}-prices`} className="font-normal">
                    {t("sales:orders.links.showPrices")}
                  </Label>
                </div>
              ) : (
                <span className="text-muted-foreground text-sm">
                  {t("sales:orders.links.withoutPrices")}
                </span>
              )}
              <Button onClick={make} loading={create.isPending}>
                <Link2 aria-hidden />
                {t("purchasing:links.create")}
              </Button>
            </div>
          )}

          <section aria-labelledby={`${id}-made`} className="space-y-2">
            <h3 id={`${id}-made`} className="font-medium text-sm">
              {t("purchasing:links.made")}
            </h3>
            {links.isPending ? (
              <Skeleton className="h-14 w-full" />
            ) : links.isError ? (
              <LoadError onRetry={() => void links.refetch()} />
            ) : links.data.links.length === 0 ? (
              <SectionEmpty>{t("purchasing:links.empty")}</SectionEmpty>
            ) : (
              <SectionList>
                {links.data.links.map((link) => (
                  <LinkRow
                    key={link.id}
                    link={link}
                    note={
                      link.showPrices
                        ? t("sales:orders.links.showsPrices")
                        : undefined
                    }
                    onTurnOff={() => turnOff(link)}
                    pending={revoke.isPending && revoke.variables === link.id}
                  />
                ))}
              </SectionList>
            )}
          </section>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => change(false)}>
            {t("purchasing:links.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
