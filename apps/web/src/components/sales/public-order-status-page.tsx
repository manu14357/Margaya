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
import { trimZeros, useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  getPublicOrderFile,
  getPublicSalesOrder,
  type PublicOrderFile,
  type PublicSalesOrder,
} from "@/fetchers/sales/public-order";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { saveFile } from "@/lib/save-file";
import { toast } from "@/lib/toast";

/**
 * The page where a customer sees how far an order is, from a link: what left
 * and what is still to come. Read-only; prices only when the link has them.
 */
export function PublicOrderStatusPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const order = useQuery({
    // No token in the key: a key can end up in a saved cache or an error
    // report. One page shows one link, and leaves nothing cached behind.
    queryKey: ["public-order"],
    queryFn: () => getPublicSalesOrder(token),
    gcTime: 0,
    retry: (count, error) =>
      count < 2 && !(error instanceof HttpError && error.status < 500),
    meta: { persist: false },
  });
  return (
    <SupplierFrame
      title={
        order.data
          ? t("publicOrder:title", { number: order.data.number })
          : undefined
      }
      query={{
        isPending: order.isPending,
        error: order.error,
        hasData: Boolean(order.data),
        refetch: () => void order.refetch(),
      }}
    >
      {order.data && <OrderStatus token={token} order={order.data} />}
    </SupplierFrame>
  );
}

function OrderStatus({
  token,
  order,
}: {
  token: string;
  order: PublicSalesOrder;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const status = {
    open: t("publicOrder:status.open"),
    partly_shipped: t("publicOrder:status.partly_shipped"),
    shipped: t("publicOrder:status.shipped"),
    closed: t("publicOrder:status.closed"),
  }[order.status];
  const going = order.status === "open" || order.status === "partly_shipped";
  return (
    <>
      <SupplierHeader
        company={order.company}
        eyebrow={t("publicOrder:eyebrow")}
        title={order.number}
        to={t("publicOrder:for", { customer: order.customerName })}
      >
        <Badge variant={going ? "outline" : "success"}>{status}</Badge>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pt-2 sm:grid-cols-3">
          {order.customerPo && (
            <Fact label={t("publicOrder:yourNumber")}>{order.customerPo}</Fact>
          )}
          {order.orderDate && (
            <Fact label={t("publicOrder:orderDate")}>
              {day(order.orderDate)}
            </Fact>
          )}
          {order.promisedDate && going && (
            <Fact label={t("publicOrder:promisedDate")}>
              {day(order.promisedDate)}
            </Fact>
          )}
          {order.shipTo.length > 0 && (
            <Fact label={t("publicOrder:shipTo")}>
              {order.shipTo.join("\n")}
            </Fact>
          )}
        </dl>
        {order.customerNotes && (
          <p className="whitespace-pre-wrap break-words pt-2 text-sm">
            {order.customerNotes}
          </p>
        )}
      </SupplierHeader>
      <Lines order={order} />
      {order.shipments.length > 0 && (
        <Section title={t("publicOrder:shipments")}>
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {order.shipments.map((shipment) => (
              <li
                key={shipment.number}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-4 py-2.5"
              >
                <span className="font-medium font-mono text-sm">
                  {shipment.number}
                </span>
                <span className="break-words text-muted-foreground text-xs">
                  {[
                    shipment.shippedOn &&
                      t("publicOrder:shippedOn", {
                        date: day(shipment.shippedOn),
                      }),
                    shipment.carrier,
                    shipment.trackingNumber &&
                      t("publicOrder:tracking", {
                        number: shipment.trackingNumber,
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
      {order.files.length > 0 && (
        <Section title={t("publicOrder:files")}>
          <div className="flex flex-col gap-2">
            {order.files.map((file) => (
              <FileRow key={file.id} token={token} file={file} />
            ))}
          </div>
        </Section>
      )}
    </>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="whitespace-pre-wrap break-words text-sm">{children}</dd>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="font-semibold text-base">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Lines({ order }: { order: PublicSalesOrder }) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const quantity = useFormatQuantity();
  const { currency } = order;
  const money = (value: string | null) =>
    value !== null && currency
      ? formatAmount(value, currency, i18n.resolvedLanguage)
      : null;
  const total = money(order.total);
  const taxed = order.tax !== null && Number(order.tax) > 0;
  const going = order.status !== "closed";
  return (
    <Section title={t("publicOrder:lines")}>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <ul className="divide-y divide-border">
          {order.lines.map((line, index) => {
            const left = Number(line.quantity) - Number(line.shippedQuantity);
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: the lines have no id here and never change order
                key={index}
                className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
              >
                <div className="min-w-0 space-y-0.5">
                  <h3 className="break-words font-medium text-sm">
                    {line.description}
                  </h3>
                  <p className="break-words font-mono text-muted-foreground text-xs">
                    {[line.customerPartNumber, line.itemNumber]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {line.promisedDate &&
                    line.promisedDate !== order.promisedDate &&
                    going &&
                    left > 0 &&
                    !line.closedShort && (
                      <p className="text-muted-foreground text-xs">
                        {t("publicOrder:linePromised", {
                          date: day(line.promisedDate),
                        })}
                      </p>
                    )}
                </div>
                <div className="flex shrink-0 items-baseline justify-between gap-4 text-sm tabular-nums sm:flex-col sm:items-end sm:gap-0.5">
                  {line.kind === "item" && (
                    <span
                      className={
                        line.amount === null ? "" : "text-muted-foreground"
                      }
                    >
                      {t("publicOrder:shippedOf", {
                        shipped: quantity(line.shippedQuantity, null),
                        quantity: quantity(
                          trimZeros(line.quantity),
                          line.unitCode,
                        ),
                      })}
                      {line.closedShort && ` · ${t("publicOrder:noMore")}`}
                    </span>
                  )}
                  {line.amount !== null && (
                    <span className="font-medium">{money(line.amount)}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {total && (
          <dl className="space-y-1 border-border border-t bg-muted/40 px-4 py-3 text-sm tabular-nums">
            {taxed && (
              <>
                <Amount
                  label={t("publicOrder:subtotal")}
                  value={money(order.subtotal)}
                />
                <Amount label={t("publicOrder:tax")} value={money(order.tax)} />
              </>
            )}
            <Amount label={t("publicOrder:total")} value={total} strong />
          </dl>
        )}
      </div>
    </Section>
  );
}

function Amount({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string | null;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-4 ${strong ? "font-semibold" : "text-muted-foreground"}`}
    >
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function FileRow({ token, file }: { token: string; file: PublicOrderFile }) {
  const { t, i18n } = useTranslation();
  const open = useMutation({
    mutationFn: () => getPublicOrderFile(token, file.id),
    onSuccess: (blob) => saveFile(blob, file.name),
    onError: () => toast.error(t("publicOrder:fileFailed")),
  });
  const Icon = file.type === "image" ? Image : FileText;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-4 py-2.5">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">{file.name}</p>
        <p className="text-muted-foreground text-xs">
          {formatDateMedium(file.sharedAt, i18n.language)}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        loading={open.isPending}
        aria-label={t("publicOrder:downloadNamed", { name: file.name })}
        onClick={() => open.mutate()}
      >
        <Download aria-hidden />
        <span className="max-sm:sr-only">{t("publicOrder:download")}</span>
      </Button>
    </div>
  );
}
