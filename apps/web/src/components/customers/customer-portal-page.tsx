import { useMutation, useQuery } from "@tanstack/react-query";
import { Download, FileText, Image } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { formatAmount } from "@/components/purchasing/price";
import {
  SupplierFrame,
  SupplierHeader,
} from "@/components/purchasing/public-supplier-frame";
import { useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  type CustomerPortal,
  getCustomerPortal,
  getPortalFile,
  type PortalFile,
  type PortalInvoice,
  type PortalJob,
  type PortalOrder,
  type PortalQuote,
} from "@/fetchers/customers/customer-portal";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

/**
 * A customer's portal, opened from a link: its orders with what left, quotes
 * that wait for an answer, service jobs, invoices to pay (only on a link that
 * shows prices) and shared files. Read-only.
 */
export function CustomerPortalPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const portal = useQuery({
    // No token in the key: a key can end up in a saved cache or an error
    // report. One page shows one link, and leaves nothing cached behind.
    queryKey: ["customer-portal"],
    queryFn: () => getCustomerPortal(token),
    gcTime: 0,
    retry: (count, error) =>
      count < 2 && !(error instanceof HttpError && error.status < 500),
    meta: { persist: false },
  });
  return (
    <SupplierFrame
      title={t("customerPortal:title")}
      query={{
        isPending: portal.isPending,
        error: portal.error,
        hasData: Boolean(portal.data),
        refetch: () => void portal.refetch(),
      }}
    >
      {portal.data && <Portal token={token} portal={portal.data} />}
    </SupplierFrame>
  );
}

function Portal({ token, portal }: { token: string; portal: CustomerPortal }) {
  const { t } = useTranslation();
  const { orders, quotes, jobs, invoices, files } = portal;
  const nothing =
    orders.length +
      quotes.length +
      jobs.length +
      invoices.length +
      files.length ===
    0;
  return (
    <>
      <SupplierHeader
        company={portal.company}
        eyebrow={t("customerPortal:eyebrow")}
        title={portal.customerName}
        to={t("customerPortal:intro", { company: portal.company.name })}
      />
      {nothing && (
        <p className="rounded-lg border border-border border-dashed px-4 py-6 text-center text-muted-foreground text-sm">
          {t("customerPortal:nothing")}
        </p>
      )}
      <Section title={t("customerPortal:quotes.title")} items={quotes}>
        {(quote) => (
          <QuoteCard key={`${quote.number}-${quote.revision}`} quote={quote} />
        )}
      </Section>
      <Section title={t("customerPortal:orders.title")} items={orders}>
        {(order) => <OrderCard key={order.number} order={order} />}
      </Section>
      <Section title={t("customerPortal:jobs.title")} items={jobs}>
        {(job) => <JobCard key={job.number} job={job} />}
      </Section>
      <Section title={t("customerPortal:invoices.title")} items={invoices}>
        {(invoice) => <InvoiceCard key={invoice.number} invoice={invoice} />}
      </Section>
      <Section title={t("customerPortal:files.title")} items={files}>
        {(file) => <FileRow key={file.id} token={token} file={file} />}
      </Section>
    </>
  );
}

function Section<Item>({
  title,
  items,
  children,
}: {
  title: string;
  items: readonly Item[];
  children: (item: Item) => ReactNode;
}) {
  const id = useId();
  if (items.length === 0) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="font-semibold text-base">
        {title}
      </h2>
      <div className="flex flex-col gap-3">{items.map(children)}</div>
    </section>
  );
}

/** One record: its number and status, a muted line, then what it holds. */
function Card({
  number,
  status,
  facts,
  children,
}: {
  number: string;
  status?: string;
  facts: readonly (string | null | undefined | false)[];
  children?: ReactNode;
}) {
  return (
    <article className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="space-y-1 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="break-all font-medium font-mono text-sm">{number}</h3>
          {status && <Badge variant="outline">{status}</Badge>}
        </div>
        <p className="break-words text-muted-foreground text-xs">
          {facts.filter(Boolean).join(" · ")}
        </p>
      </div>
      {children}
    </article>
  );
}

const PART_NUMBERS = "break-words font-mono text-muted-foreground text-xs";

function useAmount() {
  const { i18n } = useTranslation();
  return (value: string | null, currency: string | null) =>
    value && currency
      ? formatAmount(value, currency, i18n.resolvedLanguage)
      : null;
}

function OrderCard({ order }: { order: PortalOrder }) {
  const { t } = useTranslation();
  const day = useDay();
  const quantity = useFormatQuantity();
  const amount = useAmount();
  const status = {
    open: t("customerPortal:orders.status.open"),
    partly_shipped: t("customerPortal:orders.status.partly_shipped"),
    shipped: t("customerPortal:orders.status.shipped"),
    closed: t("customerPortal:orders.status.closed"),
  }[order.status];
  const total = amount(order.total, order.currency);
  return (
    <Card
      number={order.number}
      status={status}
      facts={[
        order.customerPo &&
          t("customerPortal:yourReference", { reference: order.customerPo }),
        order.orderDate &&
          t("customerPortal:orders.ordered", { date: day(order.orderDate) }),
        order.promisedDate &&
          (order.status === "open" || order.status === "partly_shipped") &&
          t("customerPortal:orders.promised", {
            date: day(order.promisedDate),
          }),
      ]}
    >
      <ul className="divide-y divide-border/60 border-border/60 border-t">
        {order.lines.map((line, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no id here and never change order
            key={index}
            className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="break-words text-sm">{line.description}</p>
              <p className={PART_NUMBERS}>
                {[line.customerPartNumber, line.itemNumber]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {line.promisedDate &&
                line.promisedDate !== order.promisedDate &&
                order.status !== "closed" && (
                  <p className="text-muted-foreground text-xs">
                    {t("customerPortal:orders.promised", {
                      date: day(line.promisedDate),
                    })}
                  </p>
                )}
            </div>
            <div className="flex shrink-0 items-baseline justify-between gap-4 text-sm tabular-nums sm:flex-col sm:items-end sm:gap-0.5">
              {line.kind === "item" && (
                <span className={line.amount ? "text-muted-foreground" : ""}>
                  {t("customerPortal:orders.shippedOf", {
                    shipped: quantity(line.shippedQuantity, null),
                    quantity: quantity(line.quantity, line.unitCode),
                  })}
                  {line.closedShort &&
                    ` · ${t("customerPortal:orders.noMore")}`}
                </span>
              )}
              {line.amount && (
                <span className="font-medium">
                  {amount(line.amount, order.currency)}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
      {total && (
        <p className="flex justify-between gap-4 border-border/60 border-t bg-muted/40 px-4 py-2.5 font-medium text-sm tabular-nums">
          <span>{t("customerPortal:orders.total")}</span>
          <span>{total}</span>
        </p>
      )}
      {order.shipments.length > 0 && (
        <div className="space-y-1 border-border/60 border-t px-4 py-2.5">
          <h4 className="font-medium text-xs">
            {t("customerPortal:orders.shipments")}
          </h4>
          <ul className="space-y-0.5 text-muted-foreground text-xs">
            {order.shipments.map((shipment) => (
              <li key={shipment.number} className="break-words">
                {[
                  shipment.number,
                  shipment.shippedOn && day(shipment.shippedOn),
                  shipment.carrier,
                  shipment.trackingNumber &&
                    t("customerPortal:orders.tracking", {
                      number: shipment.trackingNumber,
                    }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

function QuoteCard({ quote }: { quote: PortalQuote }) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const quantity = useFormatQuantity();
  const amount = useAmount();
  return (
    <Card
      number={
        quote.revision > 0
          ? t("customerPortal:quotes.revision", {
              number: quote.number,
              revision: quote.revision,
            })
          : quote.number
      }
      status={t("customerPortal:quotes.waiting")}
      facts={[
        quote.reference &&
          t("customerPortal:yourReference", { reference: quote.reference }),
        quote.sentAt &&
          t("customerPortal:quotes.sent", {
            date: formatDateMedium(quote.sentAt, i18n.language),
          }),
        quote.expiresOn &&
          t("customerPortal:quotes.validUntil", { date: day(quote.expiresOn) }),
      ]}
    >
      <ul className="divide-y divide-border/60 border-border/60 border-t">
        {quote.lines.map((line, index) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no id here and never change order
            key={index}
            className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="break-words text-sm">{line.description}</p>
              {line.itemNumber && (
                <p className={PART_NUMBERS}>{line.itemNumber}</p>
              )}
            </div>
            <ul className="shrink-0 text-sm tabular-nums sm:text-end">
              {line.quantities.map((entry) => (
                <li key={entry.quantity}>
                  {[
                    quantity(entry.quantity, line.unitCode),
                    amount(entry.amount, quote.currency),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
      <p className="border-border/60 border-t px-4 py-2.5 text-muted-foreground text-xs">
        {t("customerPortal:quotes.answer")}
      </p>
    </Card>
  );
}

function InvoiceCard({ invoice }: { invoice: PortalInvoice }) {
  const { t } = useTranslation();
  const day = useDay();
  const amount = useAmount();
  return (
    <Card
      number={invoice.number}
      status={
        invoice.overdue
          ? t("customerPortal:invoices.overdue")
          : t("customerPortal:invoices.open")
      }
      facts={[
        t("customerPortal:invoices.dated", { date: day(invoice.invoiceDate) }),
        t("customerPortal:invoices.due", { date: day(invoice.dueDate) }),
        invoice.customerPo &&
          t("customerPortal:yourReference", { reference: invoice.customerPo }),
        invoice.orderNumber &&
          t("customerPortal:invoices.forOrder", {
            number: invoice.orderNumber,
          }),
      ]}
    >
      <p className="flex justify-between gap-4 border-border/60 border-t bg-muted/40 px-4 py-2.5 font-medium text-sm tabular-nums">
        <span>{t("customerPortal:invoices.total")}</span>
        <span>{amount(invoice.total, invoice.currency)}</span>
      </p>
    </Card>
  );
}

function JobCard({ job }: { job: PortalJob }) {
  const { t, i18n } = useTranslation();
  const status = {
    open: t("customerPortal:jobs.status.open"),
    in_progress: t("customerPortal:jobs.status.in_progress"),
    on_hold: t("customerPortal:jobs.status.on_hold"),
    completed: t("customerPortal:jobs.status.completed"),
  }[job.status];
  const moment = (value: string) => formatDateMedium(value, i18n.language);
  return (
    <Card
      number={job.number}
      status={status}
      facts={[
        job.unitName &&
          (job.serialNumber
            ? `${job.unitName} (${job.serialNumber})`
            : job.unitName),
        job.customerReference &&
          t("customerPortal:yourReference", {
            reference: job.customerReference,
          }),
        job.completedAt
          ? t("customerPortal:jobs.completed", {
              date: moment(job.completedAt),
            })
          : t("customerPortal:jobs.opened", { date: moment(job.openedAt) }),
      ]}
    >
      {(job.message || job.estimateWaiting) && (
        <div className="space-y-1 border-border/60 border-t px-4 py-2.5 text-sm">
          {job.message && (
            <p className="whitespace-pre-wrap break-words">{job.message}</p>
          )}
          {job.estimateWaiting && (
            <p className="text-muted-foreground">
              {t("customerPortal:jobs.estimateWaiting")}
            </p>
          )}
        </div>
      )}
    </Card>
  );
}

function FileRow({ token, file }: { token: string; file: PortalFile }) {
  const { t, i18n } = useTranslation();
  const open = useMutation({
    mutationFn: () => getPortalFile(token, file.id),
    onSuccess: (blob) => saveFile(blob, file.name),
    onError: () => toast.error(t("customerPortal:files.failed")),
  });
  const Icon = file.type === "image" ? Image : FileText;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">{file.name}</p>
        <p className="break-words text-muted-foreground text-xs">
          {[file.about, formatDateMedium(file.sharedAt, i18n.language)]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        loading={open.isPending}
        aria-label={t("customerPortal:files.downloadNamed", {
          name: file.name,
        })}
        onClick={() => open.mutate()}
      >
        <Download aria-hidden />
        <span className="max-sm:sr-only">
          {t("customerPortal:files.download")}
        </span>
      </Button>
    </div>
  );
}
