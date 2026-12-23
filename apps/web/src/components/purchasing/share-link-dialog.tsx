import { Link2, Link2Off } from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  OptionSelect,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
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
import { Skeleton } from "@/components/ui/skeleton";
import type {
  CreatedShareLink,
  SharedRecord,
  ShareLink,
} from "@/fetchers/purchasing/share-links";
import {
  useCreateShareLink,
  useRevokeShareLink,
  useShareLinks,
} from "@/hooks/queries/purchasing/use-share-links";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium, formatDateTime } from "@/lib/format";
import { toast } from "@/lib/toast";
import { ShareLinkOnce } from "./share-link-once";

const DAY_CHOICES = [7, 14, 30, 60, 90, 180, 365] as const;

/**
 * The links that open one quote or order for a supplier without signing in:
 * make one (its address shows once), see visits, and turn one off.
 */
export function ShareLinkDialog({
  workspaceId,
  recordType,
  recordId,
  kind,
  wording,
  open,
  onOpenChange,
}: SharedRecord & {
  workspaceId: string;
  /** What the link opens; it decides the wording. */
  kind: ShareLink["kind"];
  /** For a customer's page: its own words, and who may make a link. */
  wording?: {
    title: string;
    description: string;
    canCreate: boolean;
    /** Why no new link can be made. */
    cannotCreate?: string;
  };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const { canUpdatePurchaseOrders, canReadCosts } = useWorkspacePermission();
  // The page behind a link shows prices.
  const canCreate =
    wording?.canCreate ?? (canUpdatePurchaseOrders() || canReadCosts());
  const record = { recordType, recordId };
  const links = useShareLinks(workspaceId, record, open);
  const create = useCreateShareLink(workspaceId);
  const revoke = useRevokeShareLink(workspaceId);
  const [days, setDays] = useState<string | null>(null);
  const [made, setMade] = useState<CreatedShareLink | null>(null);

  const change = (next: boolean) => {
    if (!next) setMade(null);
    onOpenChange(next);
  };

  // A double click arrives before the button shows as busy, and would leave a
  // second working link whose address nobody saw.
  const making = useRef(false);
  const make = () => {
    if (making.current) return;
    making.current = true;
    create.mutate(
      { ...record, ...(days ? { expiresInDays: Number(days) } : {}) },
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
          <DialogTitle>
            {wording?.title ?? t("purchasing:links.title")}
          </DialogTitle>
          <DialogDescription>
            {wording?.description ??
              (kind === "po_ack"
                ? t("purchasing:links.orderDescription")
                : t("purchasing:links.quoteDescription"))}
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
          ) : !canCreate ? (
            <p className="text-muted-foreground text-sm">
              {wording?.cannotCreate ?? t("purchasing:links.needsPrices")}
            </p>
          ) : (
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-44 flex-1 flex-col gap-1.5">
                <label
                  htmlFor="share-link-days"
                  className="font-medium text-foreground text-xs"
                >
                  {t("purchasing:links.worksFor")}
                </label>
                <OptionSelect
                  id="share-link-days"
                  value={days}
                  onChange={setDays}
                  noneLabel={t("purchasing:links.workspaceDefault")}
                  options={DAY_CHOICES.map((count) => ({
                    value: String(count),
                    label: t("purchasing:links.days", { count }),
                  }))}
                />
              </div>
              <Button onClick={make} loading={create.isPending}>
                <Link2 aria-hidden />
                {t("purchasing:links.create")}
              </Button>
            </div>
          )}

          <section aria-labelledby="share-links-made" className="space-y-2">
            <h3 id="share-links-made" className="font-medium text-sm">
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

/** One link: who it is for, whether it works, its visits, and "Turn off". */
export function LinkRow({
  link,
  note,
  onTurnOff,
  pending,
}: {
  link: ShareLink;
  /** What else to say about it, such as "Shows prices". */
  note?: string;
  onTurnOff: () => void;
  pending: boolean;
}) {
  const { t } = useTranslation();
  const expired = new Date(link.expiresAt).getTime() <= Date.now();
  const live = !link.revokedAt && !expired;
  return (
    <li className="flex min-w-0 items-center gap-3 px-3 py-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="min-w-0 truncate text-sm">
            {link.recipientName ??
              link.recipientEmail ??
              t("purchasing:links.anyone")}
          </span>
          <Badge variant={live ? "success" : "outline"}>
            {live
              ? t("purchasing:links.live")
              : link.revokedAt
                ? t("purchasing:links.off")
                : t("purchasing:links.expired")}
          </Badge>
        </div>
        <p className="text-muted-foreground text-xs">
          {[
            link.answeredAt &&
              t("purchasing:links.answered", {
                date: formatDateTime(link.answeredAt),
              }),
            link.openCount > 0 && link.lastOpenedAt
              ? t("purchasing:links.opened", {
                  count: link.openCount,
                  date: formatDateTime(link.lastOpenedAt),
                })
              : t("purchasing:links.notOpened"),
            live &&
              t("purchasing:links.until", {
                date: formatDateMedium(link.expiresAt),
              }),
            note,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {live && (
        <Button
          variant="ghost"
          size="sm"
          onClick={onTurnOff}
          loading={pending}
          aria-label={t("purchasing:links.turnOffNamed", {
            name:
              link.recipientName ??
              link.recipientEmail ??
              t("purchasing:links.anyone"),
          })}
        >
          <Link2Off aria-hidden />
          {t("purchasing:links.turnOff")}
        </Button>
      )}
    </li>
  );
}
