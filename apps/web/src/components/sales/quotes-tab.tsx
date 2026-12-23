import { Download, FileText, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import {
  type BulkFieldOption,
  BulkUpdateDialog,
} from "@/components/list-toolkit/bulk-update-dialog";
import {
  ListToolkitMenus,
  SelectionBar,
  ToolkitRow,
  useListToolkit,
  useRowSelection,
} from "@/components/list-toolkit/list-toolkit";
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
import { quoteKeys, useQuotes } from "@/hooks/queries/sales/use-quotes";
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

// What a saved view keeps: the filters, search and sort in the address.
const VIEW_KEYS = [
  "q",
  "status",
  "customerId",
  "itemId",
  "userId",
  "from",
  "to",
  "sort",
];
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
  const { canCreateSalesQuotes, canReadCustomers, canUpdateSalesQuotes } =
    useWorkspacePermission();
  const canBulk = canUpdateSalesQuotes();
  const [bulkOpen, setBulkOpen] = useState(false);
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
  const toolkit = useListToolkit({
    workspaceId,
    list: "sales-quotes",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "due", label: t("sales:quotes.fields.expiresOn") },
      { id: "lines", label: t("records:listTools.col.lines") },
      { id: "reference", label: t("sales:quotes.fields.reference") },
      { id: "total", label: t("records:listTools.col.total") },
      { id: "status", label: t("records:listTools.col.status") },
    ],
  });
  const selection = useRowSelection(
    quotes.map((quote) => quote.id),
    JSON.stringify([filters, sort, page]),
  );
  const bulkFields: BulkFieldOption[] = [
    {
      name: "ownerId",
      label: t("sales:quotes.fields.owner"),
      kind: "member",
      clearable: true,
    },
    {
      name: "expiresOn",
      label: t("sales:quotes.fields.expiresOn"),
      kind: "day",
      clearable: true,
    },
  ];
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
          <>
            <ListToolkitMenus toolkit={toolkit} />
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
          </>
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
          {canBulk && (
            <SelectionBar
              selection={selection}
              rowCount={quotes.length}
              onBulk={() => setBulkOpen(true)}
            />
          )}
          <ListRows label={t("sales:tabs.quotes")}>
            {quotes.map((quote) => (
              <ToolkitRow
                key={quote.id}
                selection={canBulk ? selection : null}
                id={quote.id}
                label={t("records:listTools.selectRow", { name: quote.number })}
              >
                <QuoteRow
                  workspaceId={workspaceId}
                  quote={quote}
                  show={toolkit.visible}
                />
              </ToolkitRow>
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

      {bulkOpen && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          list="sales-quotes"
          fields={bulkFields}
          rows={quotes
            .filter((quote) => selection.isChosen(quote.id))
            .map((quote) => ({
              id: quote.id,
              label: `${quote.number} · ${quote.customer.name}`,
            }))}
          invalidate={quoteKeys.all(workspaceId)}
          onOpenChange={setBulkOpen}
          onDone={selection.clear}
        />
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
  show = () => true,
}: {
  workspaceId: string;
  quote: QuoteSummary;
  /** The list's column chooser. */
  show?: (column: string) => boolean;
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
              !show("due") ? null : quote.order ? (
                <span key="order">
                  {t("sales:quotes.list.order", { number: quote.order.number })}
                </span>
              ) : quote.expiresOn ? (
                <ValidUntil key="valid" quote={quote} />
              ) : null,
              show("lines")
                ? t("sales:quotes.list.lines", { count: quote.lineCount })
                : null,
              show("reference") ? quote.reference : null,
            ]}
          />
          {show("total") && (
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
          )}
          {show("status") && (
            <QuoteStatusBadge
              status={quote.status}
              className="sm:min-w-28 sm:justify-start"
            />
          )}
        </>
      }
    />
  );
}
