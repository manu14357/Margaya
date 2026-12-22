import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  ContractDetail,
  ContractSummary,
} from "@/fetchers/service/contracts";
import { cn } from "@/lib/cn";

// What the contract list, a contract's page and its dialogs share.

export const CONTRACT_RECORD = "service_contract";

type State = ContractSummary["state"];

const STATE_DOT: Record<State, string> = {
  upcoming: "bg-(--status-unstarted)",
  active: "bg-(--status-completed)",
  expired: "bg-(--status-started)",
  cancelled: "bg-(--status-cancelled)",
};

export function useContractStateLabels(): Record<State, string> {
  const { t } = useTranslation();
  return {
    upcoming: t("service:contracts.state.upcoming"),
    active: t("service:contracts.state.active"),
    expired: t("service:contracts.state.expired"),
    cancelled: t("service:contracts.state.cancelled"),
  };
}

export function ContractStateBadge({ state }: { state: State }) {
  const labels = useContractStateLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATE_DOT[state])}
      />
      {labels[state]}
    </Badge>
  );
}

export function useBillingLabels(): Record<ContractSummary["billing"], string> {
  const { t } = useTranslation();
  return {
    included: t("service:contracts.billing.included"),
    contract_rate: t("service:contracts.billing.contractRate"),
  };
}

type FeeFrequency = NonNullable<ContractSummary["fee"]>["frequency"];

export function useFeeFrequencyLabels(): Record<FeeFrequency, string> {
  const { t } = useTranslation();
  return {
    monthly: t("service:contracts.fee.frequencies.monthly"),
    quarterly: t("service:contracts.fee.frequencies.quarterly"),
    yearly: t("service:contracts.fee.frequencies.yearly"),
  };
}

export const contractLink = (
  workspaceId: string,
  contractId: string,
  children?: ReactNode,
  className?: string,
): ReactElement<{ className?: string; children?: ReactNode }> => (
  <Link
    to="/dashboard/workspace/$workspaceId/service/contracts/$contractId"
    params={{ workspaceId, contractId }}
    className={className}
  >
    {children}
  </Link>
);

/** "2 of 6 visits", "3.5 of 20 h": what is used of what is included. */
export function useUseText() {
  const { t } = useTranslation();
  return (
    contract: Pick<
      ContractSummary | ContractDetail,
      "used" | "includedVisits" | "includedHours"
    >,
  ): string[] => {
    const parts: string[] = [];
    if (contract.includedVisits !== null) {
      parts.push(
        t("service:contracts.use.visits", {
          used: contract.used.visits,
          count: contract.includedVisits,
        }),
      );
    }
    if (contract.includedHours !== null) {
      parts.push(
        t("service:contracts.use.hours", {
          used: Number(contract.used.hours),
          included: Number(contract.includedHours),
        }),
      );
    }
    return parts;
  };
}

/** Past what is included: shown as a warning. */
export function isPastAllowance(
  contract: Pick<ContractSummary, "used" | "includedVisits" | "includedHours">,
) {
  return (
    (contract.includedVisits !== null &&
      contract.used.visits > contract.includedVisits) ||
    (contract.includedHours !== null &&
      Number(contract.used.hours) > Number(contract.includedHours))
  );
}
