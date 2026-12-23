import { Link2 } from "lucide-react";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { LinkRow } from "@/components/purchasing/share-link-dialog";
import { ShareLinkOnce } from "@/components/purchasing/share-link-once";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { CustomerStatus } from "@/fetchers/customers/customers";
import type { CreatedShareLink } from "@/fetchers/purchasing/share-links";
import {
  useCreateShareLink,
  useRevokeShareLink,
  useShareLinks,
} from "@/hooks/queries/purchasing/use-share-links";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { CUSTOMER_RECORD } from "./customer-ui";

const DAY_CHOICES = [7, 14, 30, 60, 90, 180, 365] as const;

/**
 * The links to a customer's portal, for the customer page: make one (its
 * address shows once), see who opened it and when, and turn one off. Shows
 * nothing to people who may not share customers.
 */
export function PortalLink({
  workspaceId,
  customer,
}: {
  workspaceId: string;
  customer: { id: string; status: CustomerStatus };
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const { canShareWithCustomers, canReadSalesPrices } =
    useWorkspacePermission();
  const allowed = canShareWithCustomers();
  const record = {
    recordType: CUSTOMER_RECORD,
    recordId: customer.id,
  } as const;
  const links = useShareLinks(workspaceId, record, allowed);
  const create = useCreateShareLink(workspaceId);
  const revoke = useRevokeShareLink(workspaceId);
  const [days, setDays] = useState<string | null>(null);
  const [showPrices, setShowPrices] = useState(false);
  const [made, setMade] = useState<CreatedShareLink | null>(null);
  // A second click arrives before the button is busy, and would leave a
  // working link whose address nobody saw.
  const making = useRef(false);
  if (!allowed) return null;

  const make = () => {
    if (making.current) return;
    making.current = true;
    create.mutate(
      {
        ...record,
        showPrices,
        ...(days ? { expiresInDays: Number(days) } : {}),
      },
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

  return (
    <RecordSection
      id={`${baseId}-heading`}
      title={t("customerPortal:links.title")}
    >
      <div className="flex min-w-0 flex-col gap-4">
        <p className="text-muted-foreground text-sm">
          {t("customerPortal:links.description")}
        </p>
        {made && (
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
        )}
        {customer.status === "inactive" ? (
          <p className="text-muted-foreground text-sm">
            {t("customerPortal:links.inactive")}
          </p>
        ) : (
          !made && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="flex w-full flex-col gap-1.5 sm:w-60">
                  <Label htmlFor={`${baseId}-days`}>
                    {t("purchasing:links.worksFor")}
                  </Label>
                  <OptionSelect
                    id={`${baseId}-days`}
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
              {canReadSalesPrices() && (
                <label
                  htmlFor={`${baseId}-prices`}
                  className="flex w-fit items-center gap-2 text-sm pointer-coarse:min-h-11"
                >
                  <Checkbox
                    id={`${baseId}-prices`}
                    checked={showPrices}
                    onCheckedChange={(checked) =>
                      setShowPrices(checked === true)
                    }
                  />
                  {t("customerPortal:links.showPrices")}
                </label>
              )}
            </div>
          )
        )}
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
                    ? t("customerPortal:links.withPrices")
                    : undefined
                }
                pending={revoke.isPending && revoke.variables === link.id}
                onTurnOff={() =>
                  revoke.mutate(link.id, {
                    onSuccess: () => {
                      if (made?.id === link.id) setMade(null);
                      toast.success(t("purchasing:links.turnedOff"));
                    },
                    onError: (error) =>
                      toast.error(
                        errorText(error, t("purchasing:links.turnOffFailed")),
                      ),
                  })
                }
              />
            ))}
          </SectionList>
        )}
        {made && (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={() => setMade(null)}
          >
            {t("customerPortal:links.another")}
          </Button>
        )}
      </div>
    </RecordSection>
  );
}
