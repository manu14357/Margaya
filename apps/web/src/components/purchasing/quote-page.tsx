import { useNavigate } from "@tanstack/react-router";
import {
  Ban,
  Check,
  FileDown,
  FileText,
  History,
  Link2,
  LockOpen,
  Paperclip,
  Pencil,
  Plus,
  Save,
  Send,
  ShoppingCart,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import RecordTasksPanel from "@/components/app-record/record-tasks-panel";
import WorkspaceLayout from "@/components/common/workspace-layout";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  ConfirmDelete,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { useRecordPdfDownload } from "@/components/pdf/download-pdf-button";
import { RecordFiles } from "@/components/record-page";
import {
  type RecordPageAction,
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type {
  Quote,
  QuoteActionInput,
  QuoteLine,
} from "@/fetchers/purchasing/rfqs";
import {
  useQuoteMutations,
  useQuotePriceChanges,
  useSendQuote,
  useSupplierQuote,
} from "@/hooks/queries/purchasing/use-rfqs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateTime } from "@/lib/format";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { Money } from "./price";
import { PriceChangesDialog } from "./price-changes-dialog";
import { QuoteFormDialog } from "./quote-forms";
import { QuoteLineDialog } from "./quote-line-dialog";
import { QuoteOrderDialog } from "./quote-order-dialog";
import { LineMenu, LineWhat, NoteBlock, QuoteHistory } from "./quote-parts";
import {
  ConfirmStep,
  orderLink,
  QUOTE_RECORD,
  QuoteStatusBadge,
  QuotesBack,
  rfqLink,
  trimZeros,
  useDay,
  useQuoteError,
} from "./quote-ui";
import { SendQuoteDialog } from "./send-quote-dialog";
import { ShareLinkDialog } from "./share-link-dialog";
import { orNull, supplierLink, TEXT_LINK } from "./supplier-ui";

const TABS = ["quote", "files", "history"] as const;
type Tab = (typeof TABS)[number];

type PageProps = { workspaceId: string; quoteId: string; search: ModuleSearch };

/** One supplier's quote: its lines and prices, typed in or answered online. */
export function QuotePage(props: PageProps) {
  return (
    <AppGate workspaceId={props.workspaceId} appKey="purchasing">
      <QuoteContent {...props} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while Purchasing is off. */
function QuoteContent({ workspaceId, quoteId, search }: PageProps) {
  const { t } = useTranslation();
  const quote = useSupplierQuote(workspaceId, quoteId);
  if (quote.data) {
    return (
      <QuoteView workspaceId={workspaceId} quote={quote.data} search={search} />
    );
  }
  return (
    <>
      <PageTitle title={t("purchasing:quotes.view.quotes")} />
      <WorkspaceLayout
        title={t("purchasing:title")}
        back={<QuotesBack workspaceId={workspaceId} kind="quotes" />}
      >
        {quote.isPending ? (
          <RecordSkeleton />
        ) : (
          <LoadError onRetry={() => void quote.refetch()} />
        )}
      </WorkspaceLayout>
    </>
  );
}

type Question = "accept" | "decline" | "cancel" | "delete" | null;

function QuoteView({
  workspaceId,
  quote,
  search,
}: {
  workspaceId: string;
  quote: Quote;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const day = useDay();
  const reasonId = useId();
  const explain = useQuoteError();
  const { canSendRfqs, canUpdateSuppliers, canUpdateRfqs } =
    useWorkspacePermission();
  const actions = useQuoteMutations(workspaceId, quote.id);
  const pdf = useRecordPdfDownload({
    workspaceId,
    recordType: "supplier_quote",
    recordId: quote.id,
    document: "request",
  });
  const send = useSendQuote(workspaceId);
  const [dialog, setDialog] = useState<
    "edit" | "send" | "links" | "order" | null
  >(null);
  const [question, setQuestion] = useState<Question>(null);
  const [pricesOpen, setPricesOpen] = useState(false);
  const [pricesError, setPricesError] = useState<string | null>(null);
  const priceChanges = useQuotePriceChanges(workspaceId, quote.id, pricesOpen);
  const [reason, setReason] = useState("");
  const may = (action: string) => quote.allowedActions.includes(action);
  const tab: Tab = TABS.find((value) => value === search.view) ?? "quote";
  const hasPrice = quote.lines.some(
    (line) => !line.noBid && line.prices.some((price) => price.priced),
  );
  const linkable = ["requested", "submitted", "declined"].includes(
    quote.status,
  );

  const fail = (caught: unknown) => toast.error(explain(caught));
  const ask = (next: Question) => (open: boolean) =>
    setQuestion(open ? next : null);
  const show = (next: typeof dialog) => (open: boolean) =>
    setDialog(open ? next : null);
  const change = (input: QuoteActionInput) =>
    actions.action.mutate(input, {
      onSuccess: () => {
        setQuestion(null);
        setReason("");
      },
      onError: fail,
    });
  const savePrices = () => {
    setPricesError(null);
    setPricesOpen(true);
  };
  const applyPrices = () =>
    actions.savePrices.mutate(undefined, {
      onSuccess: ({ saved }) => {
        setPricesOpen(false);
        toast.success(
          t("purchasing:quotes.toast.pricesSaved", { count: saved }),
        );
      },
      onError: (caught) => setPricesError(explain(caught)),
    });
  const remove = () =>
    actions.remove.mutate(undefined, {
      onSuccess: () => {
        toast.success(
          t("purchasing:quotes.toast.deleted", { number: quote.number }),
        );
        void navigate({
          to: "/dashboard/workspace/$workspaceId/purchasing",
          params: { workspaceId },
          search: { tab: "quotes", kind: "quotes" },
        });
      },
      onError: fail,
    });

  // A draft quote is sent first; once there are prices, ordering comes next.
  const canOrder = may("order") && hasPrice && !quote.pricesHidden;
  const primary = canOrder ? (
    <RecordPrimaryAction
      icon={ShoppingCart}
      label={t("purchasing:quotes.actions.order")}
      onClick={() => setDialog("order")}
    />
  ) : may("accept") && hasPrice ? (
    <RecordPrimaryAction
      icon={Check}
      label={t("purchasing:quotes.actions.accept")}
      onClick={() => setQuestion("accept")}
    />
  ) : may("send") && quote.status === "draft" && quote.lines.length > 0 ? (
    <RecordPrimaryAction
      icon={Send}
      label={t("purchasing:quotes.actions.send")}
      onClick={() => setDialog("send")}
    />
  ) : undefined;

  const moreActions: RecordPageAction[] = [];
  if (may("edit")) {
    moreActions.push({
      id: "edit",
      label: t("purchasing:quotes.actions.edit"),
      icon: Pencil,
      onSelect: () => setDialog("edit"),
    });
  }
  if (may("send") && quote.lines.length > 0) {
    moreActions.push({
      id: "send",
      label:
        quote.status === "draft"
          ? t("purchasing:quotes.actions.send")
          : t("purchasing:quotes.actions.askAgain"),
      icon: Send,
      onSelect: () => setDialog("send"),
    });
  }
  if (quote.lines.length > 0) {
    moreActions.push({
      id: "pdf",
      label: pdf.label,
      icon: FileDown,
      disabled: pdf.busy,
      onSelect: () => void pdf.download(),
    });
  }
  if (linkable && canSendRfqs()) {
    moreActions.push({
      id: "links",
      label: t("purchasing:quotes.actions.links"),
      icon: Link2,
      onSelect: () => setDialog("links"),
    });
  }
  if (may("accept") && canOrder) {
    moreActions.push({
      id: "accept",
      label: t("purchasing:quotes.actions.accept"),
      icon: Check,
      onSelect: () => setQuestion("accept"),
    });
  }
  if (
    hasPrice &&
    !quote.pricesHidden &&
    canUpdateRfqs() &&
    canUpdateSuppliers() &&
    quote.status !== "cancelled" &&
    quote.lines.some((line) => line.item)
  ) {
    moreActions.push({
      id: "prices",
      label: t("purchasing:quotes.actions.savePrices"),
      icon: Save,
      onSelect: savePrices,
    });
  }
  if (may("reopen")) {
    moreActions.push({
      id: "reopen",
      label: t("purchasing:quotes.actions.reopen"),
      icon: LockOpen,
      onSelect: () => change({ action: "reopen" }),
    });
  }
  if (may("decline")) {
    moreActions.push({
      id: "decline",
      label: t("purchasing:quotes.actions.decline"),
      icon: Ban,
      onSelect: () => setQuestion("decline"),
    });
  }
  if (may("cancel")) {
    moreActions.push({
      id: "cancel",
      label: t("purchasing:quotes.actions.cancelQuote"),
      icon: X,
      destructive: true,
      onSelect: () => setQuestion("cancel"),
    });
  }
  if (may("delete")) {
    moreActions.push({
      id: "delete",
      label: t("purchasing:quotes.actions.delete"),
      icon: Trash2,
      destructive: true,
      onSelect: () => setQuestion("delete"),
    });
  }

  return (
    <>
      <RecordPageShell
        title={quote.supplier.name}
        number={quote.number}
        place={t("purchasing:title")}
        back={<QuotesBack workspaceId={workspaceId} kind="quotes" />}
        status={<QuoteStatusBadge status={quote.status} />}
        meta={
          quote.rfq && (
            <span>
              {rfqLink(
                workspaceId,
                quote.rfq.id,
                <span className={TEXT_LINK}>
                  {quote.rfq.number} · {quote.rfq.title}
                </span>,
              )}
            </span>
          )
        }
        primaryAction={primary}
        moreActions={moreActions}
        banner={
          quote.expired && quote.validUntil ? (
            <Alert variant="warning">
              <TriangleAlert aria-hidden />
              <AlertDescription className="text-foreground">
                {t("purchasing:quotes.problems.quote_expired", {
                  quote: quote.number,
                  date: day(quote.validUntil),
                })}
              </AlertDescription>
            </Alert>
          ) : undefined
        }
        tabs={[
          {
            value: "quote",
            label: t("purchasing:quotes.tabs.quote"),
            icon: FileText,
          },
          {
            value: "files",
            label: t("purchasing:quotes.tabs.files"),
            icon: Paperclip,
          },
          {
            value: "history",
            label: t("purchasing:quotes.tabs.history"),
            icon: History,
          },
        ]}
        tab={tab}
        onTabChange={(view) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/purchasing/quotes/$quoteId",
            params: { workspaceId, quoteId: quote.id },
            search: view === "quote" ? {} : { view },
            replace: true,
          })
        }
        properties={
          tab === "quote" ? (
            <QuoteProperties workspaceId={workspaceId} quote={quote} />
          ) : undefined
        }
      >
        {tab === "quote" && (
          <div className="flex flex-col gap-8">
            <QuoteLines workspaceId={workspaceId} quote={quote} />
            <RecordTasksPanel
              workspaceId={workspaceId}
              recordType={QUOTE_RECORD}
              recordId={quote.id}
              canEdit={canUpdateRfqs()}
              defaultTaskTitle={`${quote.number} · ${quote.supplier.name}`}
              closed={quote.status === "cancelled"}
            />
          </div>
        )}
        {tab === "files" && (
          <RecordFiles
            workspaceId={workspaceId}
            recordType={QUOTE_RECORD}
            recordId={quote.id}
            canEdit={canUpdateRfqs()}
          />
        )}
        {tab === "history" && (
          <QuoteHistory
            workspaceId={workspaceId}
            recordType={QUOTE_RECORD}
            recordId={quote.id}
          />
        )}
      </RecordPageShell>

      <QuoteFormDialog
        workspaceId={workspaceId}
        quote={quote}
        open={dialog === "edit"}
        onOpenChange={show("edit")}
      />
      <PriceChangesDialog
        open={pricesOpen}
        onOpenChange={setPricesOpen}
        preview={priceChanges}
        pending={actions.savePrices.isPending}
        error={pricesError}
        onApply={applyPrices}
      />
      <SendQuoteDialog
        number={quote.number}
        description={t("purchasing:quotes.send.quoteDescription", {
          supplier: quote.supplier.name,
        })}
        recipients={[
          { id: quote.id, name: quote.supplier.name, email: quote.email },
        ]}
        send={(email) => send.mutateAsync({ quoteId: quote.id, email })}
        open={dialog === "send"}
        onOpenChange={show("send")}
      />
      {dialog === "links" && (
        <ShareLinkDialog
          workspaceId={workspaceId}
          recordType={QUOTE_RECORD}
          recordId={quote.id}
          kind="supplier_quote"
          open
          onOpenChange={show("links")}
        />
      )}
      {canOrder && (
        <QuoteOrderDialog
          workspaceId={workspaceId}
          quote={quote}
          open={dialog === "order"}
          onOpenChange={show("order")}
          onOrdered={(orderId) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
              params: { workspaceId, orderId },
            })
          }
        />
      )}
      <ConfirmStep
        title={t("purchasing:quotes.confirm.acceptTitle")}
        description={t("purchasing:quotes.confirm.acceptDescription")}
        action={t("purchasing:quotes.actions.accept")}
        open={question === "accept"}
        onOpenChange={ask("accept")}
        onConfirm={() => change({ action: "accept" })}
        pending={actions.action.isPending}
      />
      <ConfirmStep
        title={t("purchasing:quotes.confirm.declineTitle")}
        description={t("purchasing:quotes.confirm.declineDescription")}
        action={t("purchasing:quotes.actions.decline")}
        open={question === "decline"}
        onOpenChange={ask("decline")}
        onConfirm={() => change({ action: "decline", reason: orNull(reason) })}
        pending={actions.action.isPending}
      >
        <div className="space-y-1.5">
          <Label htmlFor={reasonId}>
            {t("purchasing:quotes.confirm.declineReason")}
          </Label>
          <Textarea
            id={reasonId}
            rows={2}
            maxLength={5_000}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </ConfirmStep>
      <ConfirmStep
        title={t("purchasing:quotes.confirm.cancelQuoteTitle")}
        description={t("purchasing:quotes.confirm.cancelQuoteDescription")}
        action={t("purchasing:quotes.actions.cancelQuote")}
        destructive
        open={question === "cancel"}
        onOpenChange={ask("cancel")}
        onConfirm={() => change({ action: "cancel" })}
        pending={actions.action.isPending}
      />
      <ConfirmDelete
        name={quote.number}
        description={t("purchasing:quotes.confirm.deleteQuoteDescription")}
        open={question === "delete"}
        onOpenChange={ask("delete")}
        pending={actions.remove.isPending}
        onConfirm={remove}
      />
    </>
  );
}

function QuoteProperties({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: Quote;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const { canReadSuppliers } = useWorkspacePermission();
  const none = (
    <span className="text-muted-foreground">
      {t("purchasing:quotes.properties.none")}
    </span>
  );
  const foreign = quote.currency !== quote.companyCurrency;
  return (
    <div className="flex flex-col gap-3">
      <PropertyPanel title={t("purchasing:quotes.properties.title")}>
        <PropertyRow label={t("purchasing:quotes.properties.supplier")}>
          {canReadSuppliers()
            ? supplierLink(
                workspaceId,
                quote.supplier.id,
                <span className={TEXT_LINK}>{quote.supplier.name}</span>,
              )
            : quote.supplier.name}
        </PropertyRow>
        <PropertyRow label={t("purchasing:quotes.properties.contact")}>
          {quote.contact || quote.email ? (
            <span className="min-w-0 break-words">
              {[quote.contact?.name, quote.email].filter(Boolean).join(" · ")}
            </span>
          ) : (
            none
          )}
        </PropertyRow>
        {quote.rfq && (
          <PropertyRow label={t("purchasing:quotes.properties.request")}>
            {rfqLink(
              workspaceId,
              quote.rfq.id,
              <span className={TEXT_LINK}>{quote.rfq.number}</span>,
            )}
          </PropertyRow>
        )}
        {quote.order && (
          <PropertyRow label={t("purchasing:quotes.properties.order")}>
            {orderLink(
              workspaceId,
              quote.order.id,
              <span className={TEXT_LINK}>{quote.order.number}</span>,
            )}
          </PropertyRow>
        )}
        <PropertyRow label={t("purchasing:quotes.form.supplierReference")}>
          {quote.supplierReference ?? none}
        </PropertyRow>
        <PropertyRow label={t("purchasing:quotes.form.validUntil")}>
          {quote.validUntil ? day(quote.validUntil) : none}
        </PropertyRow>
        <PropertyRow label={t("purchasing:quotes.form.currency")}>
          {quote.currency}
        </PropertyRow>
        {foreign && quote.exchangeRate !== null && (
          <PropertyRow label={t("purchasing:quotes.form.exchangeRate")}>
            <span className="tabular-nums">
              {t("purchasing:quotes.properties.rate", {
                currency: quote.currency,
                rate: trimZeros(quote.exchangeRate),
                company: quote.companyCurrency,
              })}
            </span>
          </PropertyRow>
        )}
        <PropertyRow label={t("purchasing:quotes.form.shippingCost")}>
          {quote.shippingCost === null && !quote.pricesHidden ? (
            none
          ) : (
            <Money value={quote.shippingCost} currency={quote.currency} />
          )}
        </PropertyRow>
        {quote.submittedAt && (
          <PropertyRow label={t("purchasing:quotes.properties.answered")}>
            {[
              quote.submittedByName,
              formatDateTime(quote.submittedAt, i18n.language),
            ]
              .filter(Boolean)
              .join(" · ")}
          </PropertyRow>
        )}
        {quote.createdByName && (
          <PropertyRow label={t("purchasing:quotes.properties.createdBy")}>
            {quote.createdByName}
          </PropertyRow>
        )}
      </PropertyPanel>
      {quote.status === "declined" && (
        <NoteBlock
          title={t("purchasing:quotes.properties.declineReason")}
          text={quote.declineReason}
        />
      )}
      <NoteBlock
        title={t("purchasing:quotes.form.supplierNote")}
        text={quote.supplierNote}
      />
      <NoteBlock
        title={t("purchasing:quotes.form.internalNotes")}
        text={quote.internalNotes}
      />
    </div>
  );
}

function QuoteLines({
  workspaceId,
  quote,
}: {
  workspaceId: string;
  quote: Quote;
}) {
  const { t } = useTranslation();
  const explain = useQuoteError();
  const { deleteLine } = useQuoteMutations(workspaceId, quote.id);
  // Prices someone can't see, they can't change either.
  const editable = quote.allowedActions.includes("edit") && !quote.pricesHidden;
  const canAdd = editable && !quote.rfq;
  const [line, setLine] = useState<QuoteLine | null>(null);
  const [open, setOpen] = useState(false);
  const edit = (row: QuoteLine | null) => {
    setLine(row);
    setOpen(true);
  };
  return (
    <RecordSection
      id="quote-lines"
      title={t("purchasing:quotes.lines.title")}
      actions={
        canAdd && (
          <Button variant="ghost" size="xs" onClick={() => edit(null)}>
            <Plus aria-hidden />
            {t("purchasing:quotes.lines.add")}
          </Button>
        )
      }
    >
      {quote.lines.length === 0 ? (
        <SectionEmpty>{t("purchasing:quotes.lines.emptyQuote")}</SectionEmpty>
      ) : (
        <ul className="flex flex-col gap-3">
          {quote.lines.map((row) => (
            <QuoteLineCard
              key={row.id}
              workspaceId={workspaceId}
              quote={quote}
              line={row}
              onEdit={editable ? () => edit(row) : undefined}
              onRemove={
                canAdd
                  ? () =>
                      deleteLine.mutate(row.id, {
                        onError: (caught) => toast.error(explain(caught)),
                      })
                  : undefined
              }
            />
          ))}
        </ul>
      )}
      {editable && (
        <QuoteLineDialog
          workspaceId={workspaceId}
          quote={quote}
          line={line}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </RecordSection>
  );
}

/** A line with one row per quantity; labels repeat on phones. */
function QuoteLineCard({
  workspaceId,
  quote,
  line,
  onEdit,
  onRemove,
}: {
  workspaceId: string;
  quote: Quote;
  line: QuoteLine;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const formatQuantity = useFormatQuantity();
  const factor = trimZeros(line.conversionFactor);
  const extras = [
    line.supplierPartNumber &&
      `${t("purchasing:quotes.lines.partNumber")}: ${line.supplierPartNumber}`,
    factor !== "1" &&
      line.item &&
      t("purchasing:quotes.lines.packOf", {
        unit: line.unitCode ?? "",
        count: Number(factor),
      }),
  ].filter(Boolean);
  const headers = [
    t("purchasing:quotes.lines.quantity"),
    t("purchasing:quotes.lines.unitPrice"),
    t("purchasing:quotes.lines.setupPrice"),
    t("purchasing:quotes.lines.leadTime"),
    t("purchasing:quotes.lines.total"),
  ];
  return (
    <li className="min-w-0 overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex items-start gap-2 px-3 py-2">
        <div className="min-w-0 flex-1 space-y-0.5">
          <LineWhat workspaceId={workspaceId} line={line} />
          {extras.length > 0 && (
            <p className="break-words text-muted-foreground text-xs">
              {extras.join(" · ")}
            </p>
          )}
        </div>
        {line.noBid && (
          <Badge variant="outline">
            {t("purchasing:quotes.lines.noBidShort")}
          </Badge>
        )}
        {onEdit && (
          <LineMenu
            name={line.description}
            onEdit={onEdit}
            onRemove={onRemove}
          />
        )}
      </div>
      {!line.noBid && (
        <table className="w-full border-border border-t text-left text-sm max-sm:block">
          <thead className="max-sm:sr-only">
            <tr className="text-muted-foreground text-xs">
              {headers.map((header, index) => (
                <th
                  key={header}
                  scope="col"
                  className={
                    index === 0
                      ? "px-3 py-1.5 font-normal"
                      : "px-3 py-1.5 text-right font-normal"
                  }
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="max-sm:block">
            {line.prices.map((price) => (
              <tr
                key={price.id}
                className="border-border/60 border-t tabular-nums max-sm:grid max-sm:grid-cols-2 max-sm:gap-x-3 max-sm:px-3 max-sm:py-2"
              >
                <td className="px-3 py-1.5 max-sm:col-span-2 max-sm:p-0 max-sm:font-medium">
                  <span className="inline-flex flex-wrap items-center gap-1.5">
                    {formatQuantity(price.quantity, line.unitCode)}
                    {price.selected && (
                      <Badge variant="success" size="sm">
                        {t("purchasing:quotes.lines.chosen")}
                      </Badge>
                    )}
                  </span>
                </td>
                {!price.priced ? (
                  <td
                    colSpan={4}
                    className="px-3 py-1.5 text-right text-muted-foreground max-sm:col-span-2 max-sm:p-0 max-sm:text-left"
                  >
                    {t("purchasing:quotes.lines.notPriced")}
                  </td>
                ) : (
                  <>
                    <PriceFact label={headers[1] ?? ""}>
                      <Money
                        value={price.unitPrice}
                        currency={quote.currency}
                        decimals={6}
                      />
                    </PriceFact>
                    <PriceFact label={headers[2] ?? ""}>
                      {price.setupPrice === null && !quote.pricesHidden ? (
                        "—"
                      ) : (
                        <Money
                          value={price.setupPrice}
                          currency={quote.currency}
                        />
                      )}
                    </PriceFact>
                    <PriceFact label={headers[3] ?? ""}>
                      {price.leadTimeDays === null
                        ? "—"
                        : t("purchasing:quotes.lines.days", {
                            count: price.leadTimeDays,
                          })}
                    </PriceFact>
                    <PriceFact label={headers[4] ?? ""} strong>
                      <Money value={price.amount} currency={quote.currency} />
                    </PriceFact>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {line.supplierNote && (
        <p className="whitespace-pre-wrap break-words border-border border-t px-3 py-2 text-muted-foreground text-xs">
          {line.supplierNote}
        </p>
      )}
    </li>
  );
}

function PriceFact({
  label,
  strong,
  children,
}: {
  label: string;
  strong?: boolean;
  children: React.ReactNode;
}) {
  return (
    <td
      className={`px-3 py-1.5 text-right max-sm:flex max-sm:justify-between max-sm:gap-2 max-sm:p-0 max-sm:py-0.5 ${strong ? "font-medium" : ""}`}
    >
      <span
        aria-hidden
        className="font-normal text-muted-foreground text-xs sm:hidden"
      >
        {label}
      </span>
      {children}
    </td>
  );
}
