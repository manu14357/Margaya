import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import type {
  ContractorKind,
  ContractorWarning,
} from "@/fetchers/people/contractors";
import { dayOf } from "@/lib/schedule/zoned";

// What the contractor list, page and order section share.

export const contractorLink = (workspaceId: string, contractorId: string) => (
  <Link
    to="/dashboard/workspace/$workspaceId/people/contractors/$contractorId"
    params={{ workspaceId, contractorId }}
  />
);

export function useContractorKindLabels(): Record<ContractorKind, string> {
  const { t } = useTranslation();
  return {
    contractor: t("people:contractors.kinds.contractor"),
    partner: t("people:contractors.kinds.partner"),
  };
}

export function useContractorWarningLabels(): Record<
  ContractorWarning,
  string
> {
  const { t } = useTranslation();
  return {
    inactive: t("people:contractors.warnings.inactive"),
    no_access_today: t("people:contractors.warnings.noAccessToday"),
    no_access_planned: t("people:contractors.warnings.noAccessPlanned"),
  };
}

/** The days a contractor may be on site, in words. */
export function useAccessText() {
  const { t } = useTranslation();
  const day = useDay();
  return ({
    accessFrom,
    accessUntil,
  }: {
    accessFrom: string | null;
    accessUntil: string | null;
  }) => {
    if (accessFrom && accessUntil) {
      return t("people:contractors.access.between", {
        from: day(accessFrom),
        until: day(accessUntil),
      });
    }
    if (accessFrom) {
      return t("people:contractors.access.from", { from: day(accessFrom) });
    }
    if (accessUntil) {
      return t("people:contractors.access.until", { until: day(accessUntil) });
    }
    return t("people:contractors.access.always");
  };
}

const ownZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Inactive, on site today, access over, partner: always in words. */
export function ContractorBadges({
  contractor,
}: {
  contractor: {
    kind: ContractorKind;
    active: boolean;
    onSiteToday: boolean;
    accessUntil?: string | null;
  };
}) {
  const { t } = useTranslation();
  const kinds = useContractorKindLabels();
  // The API says who may be here today, on the site's own calendar; what is
  // left to say is that the last day has passed, not that it is to come.
  const ended =
    contractor.active &&
    !contractor.onSiteToday &&
    !!contractor.accessUntil &&
    contractor.accessUntil < dayOf(Date.now(), ownZone());
  return (
    <>
      {!contractor.active && (
        <Badge variant="outline">{t("people:contractors.inactive")}</Badge>
      )}
      {contractor.onSiteToday && (
        <Badge variant="success">{t("people:contractors.onSiteToday")}</Badge>
      )}
      {ended && (
        <Badge variant="warning">{t("people:contractors.accessEnded")}</Badge>
      )}
      {contractor.kind === "partner" && (
        <Badge variant="secondary">{kinds.partner}</Badge>
      )}
    </>
  );
}
