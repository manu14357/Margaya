import { FileSignature, Plus, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { formatAmount } from "@/components/purchasing/price";
import { ListPager, useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type {
  ContractQuery,
  ContractState,
  ContractSummary,
} from "@/fetchers/service/contracts";
import { useContracts } from "@/hooks/queries/service/use-contracts";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { ContractFormDialog } from "./contract-form-dialog";
import {
  ContractStateBadge,
  contractLink,
  isPastAllowance,
  useContractStateLabels,
  useUseText,
} from "./contract-ui";

const STATES: readonly ContractState[] = [
  "current",
  "active",
  "upcoming",
  "expired",
  "cancelled",
  "all",
];

const PAGE = 50;

/** The address as the API's filters. */
export function contractQuery(search: ModuleSearch): ContractQuery {
  const state = STATES.find((value) => value === search.status);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(state ? { state } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
  };
}

/** Service → Contracts: who is covered, until when, and what is used. */
export function ContractsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const stateLabels = useContractStateLabels();
  const { canCreateServiceContracts, canReadCustomers } =
    useWorkspacePermission();
  const canCreate = canCreateServiceContracts();
  const query = contractQuery(search);
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const contracts = useContracts(workspaceId, {
    ...query,
    limit: String(PAGE),
    offset: String((page - 1) * PAGE),
  });
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  const [text, setText] = useSearchText(search.q, (q) => change({ q }));
  const [creating, setCreating] = useState(false);
  const rows = contracts.data?.contracts ?? [];
  const filtered = Boolean(
    search.q || search.customerId || (query.state && query.state !== "current"),
  );
  const clear = () => {
    setText("");
    change({ q: "", status: "", customerId: "" });
  };
  const filterLabel = (value: ContractState) =>
    value === "current"
      ? t("service:contracts.list.current")
      : value === "all"
        ? t("service:contracts.list.all")
        : stateLabels[value];

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("service:contracts.actions.create")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("service:contracts.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:contracts.list.stateLabel")}
          value={query.state ?? "current"}
          onChange={(value) =>
            change({ status: value && value !== "current" ? value : "" })
          }
          options={STATES.map((value) => ({
            value,
            label: filterLabel(value),
          }))}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("service:contracts.fields.customer")}
            noneLabel={t("service:contracts.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) => change({ customerId: customerId ?? "" })}
          />
        )}
      </ListToolbar>

      {contracts.isPending ? (
        <RowsSkeleton />
      ) : contracts.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void contracts.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:contracts.list.noMatchTitle")}
            description={t("service:contracts.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("service:contracts.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<FileSignature aria-hidden />}
            title={t("service:contracts.list.emptyTitle")}
            description={t("service:contracts.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("service:contracts.actions.create")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("service:tabs.contracts")}>
            {rows.map((row) => (
              <li key={row.id}>
                <ContractRow workspaceId={workspaceId} row={row} />
              </li>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={contracts.data?.total ?? 0}
            pageSize={PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {canCreate && (
        <ContractFormDialog
          workspaceId={workspaceId}
          customerId={search.customerId}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </>
  );
}

function ContractRow({
  workspaceId,
  row,
}: {
  workspaceId: string;
  row: ContractSummary;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const describeUse = useUseText();
  const money = (value: string) =>
    formatAmount(value, row.fee?.currency ?? "", i18n.resolvedLanguage);
  const fee =
    row.fee && row.invoicedToDate !== null
      ? row.contractValue !== null
        ? t("service:contracts.fee.invoicedOf", {
            invoiced: money(row.invoicedToDate),
            value: money(row.contractValue),
          })
        : t("service:contracts.fee.invoiced", {
            invoiced: money(row.invoicedToDate),
          })
      : null;
  return (
    <ListRowLink
      link={contractLink(workspaceId, row.id)}
      number={row.number}
      title={`${row.customer.name} · ${row.name}`}
      muted={row.state === "expired" || row.state === "cancelled"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              row.endsOn
                ? t("service:contracts.list.until", { date: day(row.endsOn) })
                : t("service:contracts.list.noEnd"),
              ...describeUse(row),
              ...(fee ? [fee] : []),
            ]}
          />
          {row.endingSoon && row.state === "active" && (
            <Badge variant="warning">
              {t("service:contracts.list.endingSoon")}
            </Badge>
          )}
          {isPastAllowance(row) && (
            <Badge variant="error">
              {t("service:contracts.list.pastAllowance")}
            </Badge>
          )}
          <ContractStateBadge state={row.state} />
        </>
      }
    />
  );
}
