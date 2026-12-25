import { CircleCheck } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { PublicOrder } from "@/fetchers/purchasing/public-supplier";
import {
  useConfirmOrder,
  usePublicOrder,
} from "@/hooks/queries/purchasing/use-public-supplier";
import { formatDateTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { formatAmount } from "./price";
import {
  StateNote,
  SupplierField,
  SupplierFrame,
  SupplierHeader,
} from "./public-supplier-frame";
import { useDay } from "./quote-ui";
import { FormError } from "./supplier-ui";

const isSome = (amount: string) => /[1-9]/.test(amount);

/**
 * The page a supplier confirms an order on, from a link: the order as it
 * was sent, and "we have it, it arrives on this day".
 */
export function PublicOrderPage({ token }: { token: string }) {
  const { t } = useTranslation();
  const order = usePublicOrder(token);
  return (
    <SupplierFrame
      title={
        order.data &&
        `${t("purchasing:public.order.eyebrow")} ${order.data.number}`
      }
      query={{
        isPending: order.isPending,
        error: order.error,
        hasData: Boolean(order.data),
        refetch: () => void order.refetch(),
      }}
    >
      {order.data && (
        <OrderDocument
          token={token}
          order={order.data}
          reload={() => order.refetch()}
        />
      )}
    </SupplierFrame>
  );
}

export function OrderDocument({
  token,
  order,
  reload,
}: {
  token: string;
  order: PublicOrder;
  reload: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const [changing, setChanging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const confirmed = order.confirmedAt !== null;
  const editing = order.canConfirm && (!confirmed || changing);

  const stale = async () => {
    await reload();
    setChanging(false);
    setNotice(t("purchasing:public.order.changed"));
  };

  return (
    <>
      <SupplierHeader
        company={order.company}
        eyebrow={t("purchasing:public.order.eyebrow")}
        title={order.number}
        to={[
          t("purchasing:public.order.to", { supplier: order.supplierName }),
          order.revision > 0 &&
            t("purchasing:public.order.revision", {
              revision: order.revision,
            }),
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <OrderFacts order={order} />
        {order.supplierNotes && (
          <p className="whitespace-pre-wrap break-words pt-2 text-sm">
            {order.supplierNotes}
          </p>
        )}
      </SupplierHeader>

      {notice && (
        <p
          role="alert"
          className="rounded-lg border border-border bg-muted px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}
      {confirmed && !changing && (
        <StateNote
          tone="success"
          icon={<CircleCheck />}
          title={t("purchasing:public.order.confirmedTitle")}
          action={
            order.canConfirm && (
              <Button variant="outline" onClick={() => setChanging(true)}>
                {t("purchasing:public.order.change")}
              </Button>
            )
          }
        >
          {order.confirmedAt && (
            <p>
              {t("purchasing:public.order.confirmedBy", {
                name: order.confirmedBy ?? "",
                date: formatDateTime(order.confirmedAt, i18n.language),
              })}
            </p>
          )}
          {order.promisedDate && (
            <p>
              {t("purchasing:public.order.confirmedPromise", {
                date: day(order.promisedDate),
              })}
            </p>
          )}
          {order.confirmationNote && <p>{order.confirmationNote}</p>}
        </StateNote>
      )}
      {!confirmed && !order.canConfirm && (
        <p className="text-muted-foreground text-sm">
          {t("purchasing:public.order.closedNote")}
        </p>
      )}

      <OrderLines order={order} />

      {editing && (
        <ConfirmForm
          token={token}
          order={order}
          again={confirmed}
          onSettled={() => {
            setChanging(false);
            setNotice(null);
          }}
          onStale={() => void stale()}
          onCancel={confirmed ? () => setChanging(false) : undefined}
        />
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

function OrderFacts({ order }: { order: PublicOrder }) {
  const { t } = useTranslation();
  const day = useDay();
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 pt-2 sm:grid-cols-3">
      {order.orderDate && (
        <Fact label={t("purchasing:public.order.orderDate")}>
          {day(order.orderDate)}
        </Fact>
      )}
      {order.requiredDate && (
        <Fact label={t("purchasing:public.order.requiredDate")}>
          {day(order.requiredDate)}
        </Fact>
      )}
      {order.buyerName && (
        <Fact label={t("purchasing:public.order.buyer")}>
          {order.buyerName}
        </Fact>
      )}
      {order.paymentTerms && (
        <Fact label={t("purchasing:public.order.paymentTerms")}>
          {order.paymentTerms}
        </Fact>
      )}
      {order.supplierReference && (
        <Fact label={t("purchasing:public.order.reference")}>
          {order.supplierReference}
        </Fact>
      )}
      {order.shipTo && (
        <Fact label={t("purchasing:public.order.shipTo")}>{order.shipTo}</Fact>
      )}
    </dl>
  );
}

function OrderLines({ order }: { order: PublicOrder }) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const formatQuantity = useFormatQuantity();
  const money = (value: string, decimals?: number) =>
    formatAmount(value, order.currency, i18n.resolvedLanguage, decimals);
  const totals = [
    { label: t("purchasing:public.order.subtotal"), value: order.subtotal },
    ...[
      {
        label: t("purchasing:public.order.shipping"),
        value: order.shippingCost,
      },
      { label: t("purchasing:public.order.tax"), value: order.taxAmount },
    ].filter((row) => isSome(row.value)),
  ];
  return (
    <section aria-labelledby="order-lines" className="space-y-3">
      <h2 id="order-lines" className="font-semibold text-base">
        {t("purchasing:public.order.lines")}
      </h2>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <ul className="divide-y divide-border">
          {order.lines.map((line) => (
            <li
              key={line.id}
              className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
            >
              <div className="min-w-0 space-y-0.5">
                <h3 className="break-words font-medium text-sm">
                  {line.description}
                </h3>
                <p className="break-words font-mono text-muted-foreground text-xs">
                  {[line.itemNumber, line.supplierPartNumber]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {line.note && (
                  <p className="whitespace-pre-wrap break-words text-muted-foreground text-sm">
                    {line.note}
                  </p>
                )}
                <p className="text-muted-foreground text-xs">
                  {[
                    line.requiredDate &&
                      t("purchasing:public.order.lineRequired", {
                        date: day(line.requiredDate),
                      }),
                    line.promisedDate &&
                      t("purchasing:public.order.arrives", {
                        date: day(line.promisedDate),
                      }),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <div className="flex shrink-0 items-baseline justify-between gap-4 text-sm tabular-nums sm:flex-col sm:items-end sm:gap-0.5">
                <span className="font-medium">{money(line.amount)}</span>
                <span className="text-muted-foreground text-xs">
                  {formatQuantity(line.quantity, line.unitCode)} ×{" "}
                  {money(line.unitPrice, 6)}
                  {isSome(line.setupPrice) &&
                    ` + ${t("purchasing:public.order.setupPrice", {
                      price: money(line.setupPrice),
                    })}`}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <dl className="space-y-1 border-border border-t bg-muted/40 px-4 py-3 text-sm tabular-nums">
          {/* Without shipping or tax the subtotal is the total. */}
          {totals.length > 1 &&
            totals.map((row) => (
              <div
                key={row.label}
                className="flex justify-between gap-4 text-muted-foreground"
              >
                <dt>{row.label}</dt>
                <dd>{money(row.value)}</dd>
              </div>
            ))}
          <div className="flex justify-between gap-4 font-semibold">
            <dt>{t("purchasing:public.order.total")}</dt>
            <dd>{money(order.total)}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

function ConfirmForm({
  token,
  order,
  again,
  onSettled,
  onStale,
  onCancel,
}: {
  token: string;
  order: PublicOrder;
  again: boolean;
  onSettled: () => void;
  onStale: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const day = useDay();
  const confirm = useConfirmOrder(token);
  const [name, setName] = useState(order.confirmedBy ?? "");
  const [note, setNote] = useState(order.confirmationNote ?? "");
  const [promised, setPromised] = useState(
    order.promisedDate ?? order.requiredDate ?? "",
  );
  // Days already promised per line start the page on the per-line view.
  const [perLine, setPerLine] = useState(
    order.lines.some((line) => line.promisedDate !== null),
  );
  const [dates, setDates] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      order.lines.map((line) => [line.id, line.promisedDate ?? ""]),
    ),
  );
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (confirm.isPending) return;
    if (!name.trim()) {
      setError(t("purchasing:public.nameRequired"));
      document.getElementById(`${id}-name`)?.focus();
      return;
    }
    const known = [order.promisedDate, order.requiredDate];
    const early = [
      promised,
      ...(perLine ? order.lines.map((line) => dates[line.id] ?? "") : []),
    ].some(
      (value) =>
        value &&
        order.orderDate &&
        value < order.orderDate &&
        !known.includes(value) &&
        !order.lines.some((line) => line.promisedDate === value),
    );
    if (early && order.orderDate) {
      setError(
        t("purchasing:public.order.tooEarly", { date: day(order.orderDate) }),
      );
      return;
    }
    setError(null);
    confirm.mutate(
      {
        name: name.trim(),
        note: note.trim() || null,
        revision: order.revision,
        promisedDate: promised || null,
        // Every line, so a day taken back is cleared too.
        lines: order.lines.map((line) => ({
          lineId: line.id,
          promisedDate: (perLine && dates[line.id]) || null,
        })),
      },
      {
        onSuccess: onSettled,
        onError: (caught) => {
          if (
            caught instanceof HttpError &&
            (caught.status === 409 || caught.status === 404)
          ) {
            onStale();
          } else if (caught instanceof HttpError && caught.status === 429) {
            setError(t("purchasing:public.tooMany"));
          } else {
            setError(t("purchasing:public.order.failed"));
          }
        },
      },
    );
  };

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="rounded-lg border border-border bg-card px-4 py-4"
    >
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="space-y-1">
          <h2 id={`${id}-title`} className="font-semibold text-base">
            {t("purchasing:public.order.confirmTitle")}
          </h2>
          <p className="text-muted-foreground text-sm">
            {t("purchasing:public.order.confirmDescription")}
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <SupplierField id={`${id}-name`} label={t("purchasing:public.name")}>
            <Input
              id={`${id}-name`}
              value={name}
              maxLength={200}
              autoComplete="name"
              onChange={(event) => setName(event.target.value)}
            />
          </SupplierField>
          <SupplierField
            id={`${id}-date`}
            label={t("purchasing:public.order.promisedDate")}
          >
            <Input
              id={`${id}-date`}
              type="date"
              value={promised}
              onChange={(event) => setPromised(event.target.value)}
            />
          </SupplierField>
        </div>
        {order.lines.length > 1 && (
          <label
            htmlFor={`${id}-per-line`}
            className="flex w-fit items-center gap-2 text-sm pointer-coarse:min-h-11"
          >
            <Checkbox
              id={`${id}-per-line`}
              checked={perLine}
              onCheckedChange={(checked) => setPerLine(checked === true)}
            />
            {t("purchasing:public.order.perLine")}
          </label>
        )}
        {perLine && order.lines.length > 1 && (
          <ul className="flex flex-col gap-2">
            {order.lines.map((line) => (
              <li
                key={line.id}
                className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4"
              >
                <span className="min-w-0 break-words text-sm">
                  {line.description}
                </span>
                <Input
                  type="date"
                  className="shrink-0 sm:w-44"
                  aria-label={t("purchasing:public.order.linePromised", {
                    line: line.description,
                  })}
                  value={dates[line.id] ?? ""}
                  onChange={(event) =>
                    setDates((current) => ({
                      ...current,
                      [line.id]: event.target.value,
                    }))
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <SupplierField
          id={`${id}-note`}
          label={t("purchasing:public.order.confirmNote")}
        >
          <Textarea
            id={`${id}-note`}
            rows={2}
            maxLength={2_000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </SupplierField>
        <FormError>{error}</FormError>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" size="lg" loading={confirm.isPending}>
            {again
              ? t("purchasing:public.order.confirmAgain")
              : t("purchasing:public.order.confirm")}
          </Button>
          {onCancel && (
            <Button type="button" size="lg" variant="ghost" onClick={onCancel}>
              {t("purchasing:public.quote.back")}
            </Button>
          )}
        </div>
      </form>
    </section>
  );
}
