import { useNavigate } from "@tanstack/react-router";
import { FileQuestion, Plus, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ReadDocumentButton } from "@/components/ai-extract/read-document";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  QuoteListQuery,
  QuoteSummary,
  RfqListQuery,
  RfqSummary,
} from "@/fetchers/purchasing/rfqs";
import {
  useRfqs,
  useSupplierQuotes,
} from "@/hooks/queries/purchasing/use-rfqs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { todayIso } from "@/lib/costing/money";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { NewQuoteDialog, RfqFormDialog } from "./quote-forms";
import {
  ListPager,
  QUOTE_STATUSES,
  QuoteStatusBadge,
  quoteLink,
  RFQ_STATUSES,
  RfqStatusBadge,
  rfqLink,
  useDay,
  useQuoteStatusLabels,
  useRfqStatusLabels,
} from "./quote-ui";
import { SupplierPicker } from "./supplier-picker";

const pageOf = (search: ModuleSearch) => {
  const page = Number(search.page);
  return Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1;
};

/** The address as the API's filters; a made-up value is left out. */
export function rfqQuery(search: ModuleSearch): RfqListQuery {
  const status = (["open", ...RFQ_STATUSES] as const).find(
    (value) => value === search.status,
  );
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    page: pageOf(search),
  };
}

export function quoteQuery(search: ModuleSearch): QuoteListQuery {
  const status = (["open", ...QUOTE_STATUSES] as const).find(
    (value) => value === search.status,
  );
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.supplierId ? { supplierId: search.supplierId } : {}),
    page: pageOf(search),
  };
}

/** Requests for quote, and every supplier's quote, in two lists. */
export function QuotesTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canCreateRfqs, canReadSuppliers } = useWorkspacePermission();
  const canCreate = canCreateRfqs();
  const rfqLabels = useRfqStatusLabels();
  const quoteLabels = useQuoteStatusLabels();
  const showQuotes = search.kind === "quotes";
  const [newRequest, setNewRequest] = useState(false);
  const [newQuote, setNewQuote] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const rfqs = useRfqs(workspaceId, rfqQuery(search), !showQuotes);
  const quotes = useSupplierQuotes(workspaceId, quoteQuery(search), showQuotes);
  const list = showQuotes ? quotes : rfqs;
  const count = showQuotes
    ? (quotes.data?.quotes.length ?? 0)
    : (rfqs.data?.rfqs.length ?? 0);

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q, page: "" }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const filtered = Boolean(
    search.q || search.status || (showQuotes && search.supplierId),
  );
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", supplierId: "", page: "" });
  };
  const statusOptions = showQuotes
    ? QUOTE_STATUSES.map((value) => ({ value, label: quoteLabels[value] }))
    : RFQ_STATUSES.map((value) => ({ value, label: rfqLabels[value] }));
  const statusValue = showQuotes
    ? quoteQuery(search).status
    : rfqQuery(search).status;

  return (
    <>
      {canCreate && (
        <PageActions>
          {showQuotes && (
            <ReadDocumentButton
              workspaceId={workspaceId}
              kind="supplier_quote"
            />
          )}
          {/* The list being looked at decides which one is the button. */}
          <HeaderAction
            icon={Plus}
            label={
              showQuotes
                ? t("purchasing:quotes.newQuote")
                : t("purchasing:quotes.newRequest")
            }
            onClick={() =>
              showQuotes ? setNewQuote(true) : setNewRequest(true)
            }
          />
          <MoreActions
            actions={[
              showQuotes
                ? {
                    id: "request",
                    label: t("purchasing:quotes.newRequest"),
                    icon: Plus,
                    onSelect: () => setNewRequest(true),
                  }
                : {
                    id: "quote",
                    label: t("purchasing:quotes.newQuote"),
                    icon: Plus,
                    onSelect: () => setNewQuote(true),
                  },
            ]}
          />
        </PageActions>
      )}
      <ListToolbar>
        <ToggleGroup
          variant="outline"
          size="sm"
          aria-label={t("purchasing:quotes.view.label")}
          value={[showQuotes ? "quotes" : "requests"]}
          onValueChange={(next) => {
            const value = next[0];
            if (!value) return;
            setText("");
            // Statuses differ between the two lists, so filters start over.
            onSearchChange({
              kind: value === "quotes" ? "quotes" : "",
              q: "",
              status: "",
              supplierId: "",
              page: "",
            });
          }}
        >
          <ToggleGroupItem value="requests">
            {t("purchasing:quotes.view.requests")}
          </ToggleGroupItem>
          <ToggleGroupItem value="quotes">
            {t("purchasing:quotes.view.quotes")}
          </ToggleGroupItem>
        </ToggleGroup>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={
            showQuotes
              ? t("purchasing:quotes.search.quotes")
              : t("purchasing:quotes.search.requests")
          }
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:quotes.filter.status")}
          noneLabel={t("purchasing:quotes.filter.all")}
          value={statusValue ?? null}
          onChange={(value) =>
            onSearchChange({ status: value ?? "", page: "" })
          }
          options={[
            { value: "open", label: t("purchasing:quotes.filter.open") },
            ...statusOptions,
          ]}
        />
        {showQuotes && canReadSuppliers() && (
          <SupplierPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            value={search.supplierId ?? null}
            onChange={(supplierId) =>
              onSearchChange({ supplierId: supplierId ?? "", page: "" })
            }
            noneLabel={t("purchasing:quotes.filter.supplier")}
            label={t("purchasing:quotes.form.supplier")}
          />
        )}
      </ListToolbar>

      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : count === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("purchasing:quotes.empty.filteredTitle")}
            description={t("purchasing:quotes.empty.filteredDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("purchasing:quotes.filter.clear")}
              </Button>
            }
          />
        ) : showQuotes ? (
          <EmptyState
            icon={<FileQuestion aria-hidden />}
            title={t("purchasing:quotes.empty.quotesTitle")}
            description={t("purchasing:quotes.empty.quotesDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setNewQuote(true)}>
                  <Plus aria-hidden />
                  {t("purchasing:quotes.newQuote")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <EmptyState
            icon={<FileQuestion aria-hidden />}
            title={t("purchasing:quotes.empty.requestsTitle")}
            description={t("purchasing:quotes.empty.requestsDescription")}
            action={
              canCreate ? (
                <Button size="sm" onClick={() => setNewRequest(true)}>
                  <Plus aria-hidden />
                  {t("purchasing:quotes.newRequest")}
                </Button>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          {showQuotes ? (
            <ListRows label={t("purchasing:quotes.list.quotes")}>
              {quotes.data?.quotes.map((quote) => (
                <li key={quote.id}>
                  <QuoteRow workspaceId={workspaceId} quote={quote} />
                </li>
              ))}
            </ListRows>
          ) : (
            <ListRows label={t("purchasing:quotes.list.requests")}>
              {rfqs.data?.rfqs.map((rfq) => (
                <li key={rfq.id}>
                  <RfqRow workspaceId={workspaceId} rfq={rfq} />
                </li>
              ))}
            </ListRows>
          )}
          <ListPager
            page={pageOf(search)}
            total={list.data?.total ?? 0}
            pageSize={list.data?.pageSize ?? 50}
            onPage={(page) =>
              onSearchChange({ page: page > 1 ? String(page) : "" })
            }
          />
        </>
      )}

      {canCreate && (
        <>
          <RfqFormDialog
            workspaceId={workspaceId}
            open={newRequest}
            onOpenChange={setNewRequest}
            onSaved={(rfq) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/purchasing/rfqs/$rfqId",
                params: { workspaceId, rfqId: rfq.id },
              })
            }
          />
          <NewQuoteDialog
            workspaceId={workspaceId}
            supplierId={showQuotes ? search.supplierId : undefined}
            open={newQuote}
            onOpenChange={setNewQuote}
            onSaved={(quote) =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/purchasing/quotes/$quoteId",
                params: { workspaceId, quoteId: quote.id },
              })
            }
          />
        </>
      )}
    </>
  );
}

function RfqRow({
  workspaceId,
  rfq,
}: {
  workspaceId: string;
  rfq: RfqSummary;
}) {
  const { t } = useTranslation();
  const day = useDay();
  return (
    <ListRowLink
      link={rfqLink(workspaceId, rfq.id)}
      number={rfq.number}
      title={rfq.title}
      muted={rfq.status === "cancelled"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              t("purchasing:quotes.list.lines", { count: rfq.lineCount }),
              rfq.supplierCount === 0
                ? t("purchasing:quotes.list.noSuppliers")
                : t("purchasing:quotes.list.answered", {
                    answered: rfq.answeredCount,
                    asked: rfq.supplierCount,
                  }),
              rfq.dueDate &&
                (rfq.status === "draft" || rfq.status === "sent") &&
                t("purchasing:quotes.list.due", { date: day(rfq.dueDate) }),
            ]}
          />
          <RfqStatusBadge status={rfq.status} />
        </>
      }
    />
  );
}

function QuoteRow({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: QuoteSummary;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const finished = ["ordered", "cancelled", "declined"].includes(quote.status);
  const expired =
    !finished && quote.validUntil !== null && quote.validUntil < todayIso();
  return (
    <ListRowLink
      link={quoteLink(workspaceId, quote.id)}
      number={quote.number}
      title={quote.supplier.name}
      muted={quote.status === "cancelled"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              quote.rfq &&
                t("purchasing:quotes.list.for", { request: quote.rfq.number }),
              quote.supplierReference,
              quote.validUntil &&
                (expired ? (
                  <span className="text-destructive-foreground">
                    {t("purchasing:quotes.list.expired", {
                      date: day(quote.validUntil),
                    })}
                  </span>
                ) : (
                  t("purchasing:quotes.list.validUntil", {
                    date: day(quote.validUntil),
                  })
                )),
            ]}
          />
          <QuoteStatusBadge status={quote.status} />
        </>
      }
    />
  );
}
