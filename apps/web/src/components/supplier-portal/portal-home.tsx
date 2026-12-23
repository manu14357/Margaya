import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, Download } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatAmount } from "@/components/purchasing/price";
import { SupplierHeader } from "@/components/purchasing/public-supplier-frame";
import { useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import {
  getPortalPdf,
  type PortalCorrectiveAction,
  type PortalDocument,
  type PortalOrderRow,
  type PortalQuoteRow,
  portalPdfName,
} from "@/fetchers/purchasing/supplier-portal-public";
import {
  usePortalCorrectiveActions,
  usePortalDocuments,
  usePortalHome,
  usePortalOrders,
  usePortalQuotes,
  usePortalSignedIn,
} from "@/hooks/queries/purchasing/use-supplier-portal-public";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";
import { PortalFrame, type PortalTab } from "./portal-frame";
import { PortalSignIn } from "./portal-sign-in";

export const PORTAL_TABS: readonly PortalTab[] = [
  "orders",
  "quotes",
  "corrective-actions",
  "documents",
];

/** The portal's start: sign-in, or this supplier's orders, quotes and files. */
export function PortalHomePage({ tab }: { tab: PortalTab }) {
  const { signedIn, signedInNow } = usePortalSignedIn();
  if (!signedIn) return <PortalSignIn onSignedIn={signedInNow} />;
  return <PortalHome tab={tab} />;
}

function PortalHome({ tab }: { tab: PortalTab }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const home = usePortalHome();
  return (
    <PortalFrame
      signedIn
      query={{
        isPending: home.isPending,
        error: home.error,
        hasData: Boolean(home.data),
        refetch: () => void home.refetch(),
      }}
    >
      {home.data && (
        <>
          <SupplierHeader
            company={home.data.company}
            eyebrow={t("supplierPortal:title")}
            title={home.data.supplierName}
            to={
              home.data.contactName
                ? t("supplierPortal:home.signedInAs", {
                    name: home.data.contactName,
                  })
                : t("supplierPortal:home.intro", {
                    company: home.data.company.name,
                  })
            }
          />
          <Tabs
            value={tab}
            onValueChange={(next) =>
              void navigate({
                to: "/supplier-portal",
                search: { tab: next as PortalTab },
                replace: true,
              })
            }
          >
            <TabsList
              variant="underline"
              className="max-w-full justify-start overflow-x-auto"
            >
              <TabsTab value="orders">
                {t("supplierPortal:tabs.orders")}
              </TabsTab>
              <TabsTab value="quotes">
                {t("supplierPortal:tabs.quotes")}
              </TabsTab>
              <TabsTab value="corrective-actions">
                {t("supplierPortal:tabs.correctiveActions")}
              </TabsTab>
              <TabsTab value="documents">
                {t("supplierPortal:tabs.documents")}
              </TabsTab>
            </TabsList>
            <TabsPanel value="orders" className="pt-4">
              <OrdersTab />
            </TabsPanel>
            <TabsPanel value="quotes" className="pt-4">
              <QuotesTab />
            </TabsPanel>
            <TabsPanel value="corrective-actions" className="pt-4">
              <CorrectiveActionsTab />
            </TabsPanel>
            <TabsPanel value="documents" className="pt-4">
              <DocumentsTab />
            </TabsPanel>
          </Tabs>
        </>
      )}
    </PortalFrame>
  );
}

type ListQuery<T> = {
  isPending: boolean;
  isError: boolean;
  error: unknown;
  data: T[] | undefined;
  refetch: () => unknown;
};

/** A tab's list with its loading, empty and error states. */
function PortalList<T>({
  query,
  empty,
  children,
}: {
  query: ListQuery<T>;
  empty: string;
  children: (item: T) => ReactNode;
}) {
  const { t } = useTranslation();
  if (query.isPending) {
    return (
      <div aria-busy="true" className="flex flex-col gap-2">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (query.isError || !query.data) {
    const busy = query.error instanceof HttpError && query.error.status === 429;
    return (
      <div className="flex flex-col items-start gap-2 rounded-lg border border-border border-dashed px-4 py-6 text-sm">
        <p className="text-muted-foreground">
          {busy
            ? t("supplierPortal:errors.tooMany")
            : t("supplierPortal:errors.list")}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          {t("supplierPortal:errors.retry")}
        </Button>
      </div>
    );
  }
  if (query.data.length === 0) {
    return (
      <p className="rounded-lg border border-border border-dashed px-4 py-6 text-center text-muted-foreground text-sm">
        {empty}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
      {query.data.map(children)}
    </ul>
  );
}

function Row({
  title,
  status,
  facts,
  aside,
  link,
}: {
  title: ReactNode;
  status?: ReactNode;
  facts: readonly (string | null | undefined | false)[];
  aside?: ReactNode;
  link?: ReactNode;
}) {
  const body = (
    <>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
          {title}
          {status}
        </p>
        <p className="break-words text-muted-foreground text-xs">
          {facts.filter(Boolean).join(" · ")}
        </p>
      </div>
      {aside}
    </>
  );
  return <li className="flex items-center gap-3 px-4 py-3">{link ?? body}</li>;
}

const linkClass =
  "-mx-4 -my-3 flex min-w-0 flex-1 items-center gap-3 px-4 py-3 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring";

function OrdersTab() {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const orders = usePortalOrders();
  const status = (order: PortalOrderRow) =>
    ({
      open: t("supplierPortal:orders.status.open"),
      partly_received: t("supplierPortal:orders.status.partlyReceived"),
      received: t("supplierPortal:orders.status.received"),
      closed: t("supplierPortal:orders.status.closed"),
    })[order.status];
  return (
    <PortalList query={orders} empty={t("supplierPortal:orders.empty")}>
      {(order) => (
        <Row
          key={order.id}
          title={order.number}
          facts={[]}
          link={
            <Link
              to="/supplier-portal/orders/$orderId"
              params={{ orderId: order.id }}
              className={linkClass}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
                  <span className="break-all font-mono">{order.number}</span>
                  <Badge variant="outline">{status(order)}</Badge>
                  {!order.confirmedAt && order.status === "open" && (
                    <Badge variant="warning">
                      {t("supplierPortal:orders.toConfirm")}
                    </Badge>
                  )}
                </p>
                <p className="break-words text-muted-foreground text-xs">
                  {[
                    order.orderDate &&
                      t("supplierPortal:orders.ordered", {
                        date: day(order.orderDate),
                      }),
                    order.promisedDate
                      ? t("supplierPortal:orders.promised", {
                          date: day(order.promisedDate),
                        })
                      : order.requiredDate &&
                        t("supplierPortal:orders.required", {
                          date: day(order.requiredDate),
                        }),
                    formatAmount(
                      order.total,
                      order.currency,
                      i18n.resolvedLanguage,
                    ),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
            </Link>
          }
        />
      )}
    </PortalList>
  );
}

function QuotesTab() {
  const { t } = useTranslation();
  const day = useDay();
  const quotes = usePortalQuotes();
  const status = (quote: PortalQuoteRow) =>
    ({
      open: t("supplierPortal:quotes.status.open"),
      submitted: t("supplierPortal:quotes.status.submitted"),
      declined: t("supplierPortal:quotes.status.declined"),
      closed: t("supplierPortal:quotes.status.closed"),
    })[quote.status];
  return (
    <PortalList query={quotes} empty={t("supplierPortal:quotes.empty")}>
      {(quote) => (
        <Row
          key={quote.id}
          title={quote.number}
          facts={[]}
          link={
            <Link
              to="/supplier-portal/quotes/$quoteId"
              params={{ quoteId: quote.id }}
              className={linkClass}
            >
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium text-sm">
                  <span className="break-all font-mono">{quote.number}</span>
                  <Badge
                    variant={
                      quote.status === "open" && quote.canAnswer
                        ? "warning"
                        : "outline"
                    }
                  >
                    {status(quote)}
                  </Badge>
                </p>
                <p className="break-words text-muted-foreground text-xs">
                  {[
                    quote.title,
                    quote.dueDate &&
                      t("supplierPortal:quotes.due", {
                        date: day(quote.dueDate),
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <ChevronRight
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
            </Link>
          }
        />
      )}
    </PortalList>
  );
}

function CorrectiveActionsTab() {
  const { t } = useTranslation();
  const day = useDay();
  const actions = usePortalCorrectiveActions();
  const status = (action: PortalCorrectiveAction) =>
    ({
      open: t("supplierPortal:correctiveActions.status.open"),
      answered: t("supplierPortal:correctiveActions.status.answered"),
      closed: t("supplierPortal:correctiveActions.status.closed"),
    })[action.status];
  return (
    <PortalList
      query={actions}
      empty={t("supplierPortal:correctiveActions.empty")}
    >
      {(action) => (
        <Row
          key={action.id}
          title={<span className="break-all font-mono">{action.number}</span>}
          status={<Badge variant="outline">{status(action)}</Badge>}
          facts={[
            action.title,
            action.dueDate &&
              t("supplierPortal:correctiveActions.due", {
                date: day(action.dueDate),
              }),
          ]}
        />
      )}
    </PortalList>
  );
}

function DocumentsTab() {
  const { t } = useTranslation();
  const documents = usePortalDocuments();
  return (
    <PortalList query={documents} empty={t("supplierPortal:documents.empty")}>
      {(document) => (
        <Row
          key={`${document.kind}-${document.recordId}`}
          title={<span className="break-all font-mono">{document.number}</span>}
          facts={[
            document.kind === "purchase_order"
              ? t("supplierPortal:documents.order")
              : t("supplierPortal:documents.quote"),
            document.revision
              ? t("supplierPortal:documents.revision", {
                  revision: document.revision,
                })
              : null,
          ]}
          aside={<PdfButton document={document} />}
        />
      )}
    </PortalList>
  );
}

export function PdfButton({
  document,
  label,
}: {
  document: Pick<PortalDocument, "kind" | "recordId" | "number" | "revision">;
  label?: string;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const name = portalPdfName(document);
  const download = async () => {
    setBusy(true);
    try {
      saveFile(
        await getPortalPdf(document, i18n.resolvedLanguage ?? "en-US"),
        name,
      );
    } catch {
      toast.error(t("supplierPortal:documents.downloadError"));
    } finally {
      setBusy(false);
    }
  };
  const text = label ?? t("supplierPortal:documents.download");
  return (
    <Button
      variant="outline"
      size="sm"
      loading={busy}
      onClick={() => void download()}
      aria-label={
        label
          ? undefined
          : t("supplierPortal:documents.downloadNamed", { name })
      }
    >
      <Download aria-hidden />
      {text}
    </Button>
  );
}
