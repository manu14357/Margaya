import { Download, FileText, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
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
import { ListPager } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import {
  QUOTES_PAGE,
  type QuoteListQuery,
  type QuoteSort,
  type QuoteStatus,
  type QuoteSummary,
} from "@/fetchers/sales/quotes";
import { useExportQuotes } from "@/hooks/mutations/sales/use-quote-mutations";
import { useQuotes } from "@/hooks/queries/sales/use-quotes";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { SalesMoney } from "./money";
import { QuoteCreateDialog } from "./quote-create-dialog";
import {
  QUOTE_STATUSES,
  quoteLink,
  useQuoteName,
  ValidUntil,
} from "./quote-ui";
import { QuoteStatusBadge, useQuoteStatusLabels } from "./status";

const SORTS = [
  "-created",
  "expires",
  "customer",
  "-number",
] as const satisfies readonly QuoteSort[];

/** The address as the API's filters. */
function quoteFilters(search: ModuleSearch) {
  const status = (search.status ?? "")
    .split(",")
    .filter((value) =>
      ["open", "won", ...QUOTE_STATUSES].includes(value as QuoteStatus),
    );
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status.length > 0 ? { status: status.join(",") } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
    ...(search.itemId ? { itemId: search.itemId } : {}),
    ...(search.userId ? { ownerId: search.userId } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

/** Every quote, newest first; a quote's older revisions stay on its page. */
export function QuotesTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const labels = useQuoteStatusLabels();
  const { canCreateSalesQuotes, canReadCustomers } = useWorkspacePermission();
  // A new quote needs its customer looked up.
  const canCreate = canCreateSalesQuotes() && canReadCustomers();
  const [creating, setCreating] = useState(false);
  const exportList = useExportQuotes(workspaceId);
  const [text, setText] = useState(search.q ?? "");

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q, page: "" }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const filters = quoteFilters(search);
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const sort = SORTS.find((value) => value === search.sort) ?? "-created";
  const query: QuoteListQuery = {
    ...filters,
    sort,
    limit: String(QUOTES_PAGE),
    offset: String((page - 1) * QUOTES_PAGE),
  };
  const list = useQuotes(workspaceId, query);
  const quotes = list.data?.quotes ?? [];
  const filtered = Object.keys(filters).length > 0;
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });

  return (
    <>
      <PageActions>
        <ReadDocumentButton workspaceId={workspaceId} kind="customer_request" />
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("sales:quotes.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          <Button
            variant="outline"
            size="sm"
            className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
            title={t("sales:quotes.list.export")}
            loading={exportList.isPending}
            onClick={() =>
              exportList.mutate(filters, {
                onSuccess: ({ truncated }) => {
                  if (truncated) {
                    toast.warning(t("sales:quotes.toast.exportCut"));
                  }
                },
                onError: () =>
                  toast.error(t("sales:quotes.toast.exportFailed")),
              })
            }
          >
            <Download aria-hidden />
            <span className="max-sm:sr-only">
              {t("sales:quotes.list.export")}
            </span>
          </Button>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("sales:quotes.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:quotes.fields.status")}
          noneLabel={t("sales:quotes.list.anyStatus")}
          value={filters.status ?? null}
          onChange={(value) => change({ status: value ?? "" })}
          options={[
            { value: "open", label: t("sales:quotes.list.open") },
            { value: "won", label: t("sales:quotes.list.won") },
            ...QUOTE_STATUSES.map((value) => ({ value, label: labels[value] })),
          ]}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("sales:quotes.fields.customer")}
            noneLabel={t("sales:quotes.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) => change({ customerId: customerId ?? "" })}
          />
        )}
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:quotes.list.sort")}
          value={sort}
          onChange={(value) =>
            change({ sort: !value || value === "-created" ? "" : value })
          }
          options={[
            { value: "-created", label: t("sales:quotes.list.sortNewest") },
            { value: "expires", label: t("sales:quotes.list.sortExpires") },
            { value: "customer", label: t("sales:quotes.list.sortCustomer") },
            { value: "-number", label: t("sales:quotes.list.sortNumber") },
          ]}
        />
      </ListToolbar>

      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : quotes.length === 0 ? (
        filtered || page > 1 ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("sales:quotes.list.noMatchTitle")}
            description={t("sales:quotes.list.noMatchDescription")}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setText("");
                  change({
                    q: "",
                    status: "",
                    customerId: "",
                    itemId: "",
                    userId: "",
                    from: "",
                    to: "",
                  });
                }}
              >
                {t("sales:quotes.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<FileText aria-hidden />}
            title={t("sales:quotes.list.emptyTitle")}
            description={t("sales:quotes.list.emptyDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("sales:quotes.new")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("sales:tabs.quotes")}>
            {quotes.map((quote) => (
              <li key={quote.id}>
                <QuoteRow workspaceId={workspaceId} quote={quote} />
              </li>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={list.data.total}
            pageSize={QUOTES_PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {canCreate && (
        <QuoteCreateDialog
          workspaceId={workspaceId}
          customerId={search.customerId}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </>
  );
}

const DONE: readonly QuoteStatus[] = ["lost", "cancelled", "replaced"];

export function QuoteRow({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: QuoteSummary;
}) {
  const { t } = useTranslation();
  const nameOf = useQuoteName();
  return (
    <ListRowLink
      link={quoteLink(workspaceId, quote.id)}
      number={nameOf(quote)}
      title={quote.customer.name}
      muted={DONE.includes(quote.status)}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              quote.order ? (
                <span key="order">
                  {t("sales:quotes.list.order", { number: quote.order.number })}
                </span>
              ) : quote.expiresOn ? (
                <ValidUntil key="valid" quote={quote} />
              ) : null,
              t("sales:quotes.list.lines", { count: quote.lineCount }),
              quote.reference,
            ]}
          />
          <span className="text-xs max-sm:order-1 sm:w-32 sm:text-end">
            {quote.totalFrom && quote.total !== null && (
              <span className="text-muted-foreground">
                {t("sales:quotes.from")}{" "}
              </span>
            )}
            <SalesMoney
              value={quote.total}
              currency={quote.currency}
              className="font-medium"
            />
          </span>
          <QuoteStatusBadge status={quote.status} />
        </>
      }
    />
  );
}
