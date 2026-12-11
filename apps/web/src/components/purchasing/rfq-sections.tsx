import { Link2, Plus, X } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { Rfq, RfqLine, RfqSupplier } from "@/fetchers/purchasing/rfqs";
import { useRfqMutations } from "@/hooks/queries/purchasing/use-rfqs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { RfqLineDialog } from "./quote-line-dialog";
import { LineMenu, LineWhat, NoteBlock } from "./quote-parts";
import {
  orderLink,
  QUOTE_RECORD,
  QuoteStatusBadge,
  quoteLink,
  useDay,
  useQuoteError,
} from "./quote-ui";
import { ShareLinkDialog } from "./share-link-dialog";
import { SupplierPicker } from "./supplier-picker";
import { TEXT_LINK } from "./supplier-ui";

type SectionProps = { workspaceId: string; rfq: Rfq };

export function RfqProperties({ workspaceId, rfq }: SectionProps) {
  const { t, i18n } = useTranslation();
  const day = useDay();
  const orders = rfq.suppliers.flatMap(({ order }) => (order ? [order] : []));
  const none = (
    <span className="text-muted-foreground">
      {t("purchasing:quotes.properties.none")}
    </span>
  );
  return (
    <div className="flex flex-col gap-3">
      <PropertyPanel title={t("purchasing:quotes.properties.title")}>
        <PropertyRow label={t("purchasing:quotes.form.dueDate")}>
          {rfq.dueDate ? day(rfq.dueDate) : none}
        </PropertyRow>
        <PropertyRow label={t("purchasing:quotes.form.requiredDate")}>
          {rfq.requiredDate ? day(rfq.requiredDate) : none}
        </PropertyRow>
        {rfq.sentAt && (
          <PropertyRow label={t("purchasing:quotes.properties.sent")}>
            {formatDateMedium(rfq.sentAt, i18n.language)}
          </PropertyRow>
        )}
        {rfq.closedAt && (
          <PropertyRow label={t("purchasing:quotes.properties.closed")}>
            {formatDateMedium(rfq.closedAt, i18n.language)}
          </PropertyRow>
        )}
        {orders.length > 0 && (
          <PropertyRow label={t("purchasing:quotes.properties.order")}>
            {orders.map((order) => (
              <span key={order.id}>
                {orderLink(
                  workspaceId,
                  order.id,
                  <span className={TEXT_LINK}>{order.number}</span>,
                )}
              </span>
            ))}
          </PropertyRow>
        )}
        {rfq.createdByName && (
          <PropertyRow label={t("purchasing:quotes.properties.createdBy")}>
            {rfq.createdByName}
          </PropertyRow>
        )}
      </PropertyPanel>
      <NoteBlock
        title={t("purchasing:quotes.form.supplierNotes")}
        text={rfq.supplierNotes}
      />
      <NoteBlock
        title={t("purchasing:quotes.form.internalNotes")}
        text={rfq.internalNotes}
      />
    </div>
  );
}

/** What is needed, with the quantities every supplier prices. */
export function RfqLines({ workspaceId, rfq }: SectionProps) {
  const { t } = useTranslation();
  const explain = useQuoteError();
  const formatQuantity = useFormatQuantity();
  const { deleteLine } = useRfqMutations(workspaceId, rfq.id);
  const editable = rfq.allowedActions.includes("edit");
  // Which line the dialog shows; it keeps it while it closes.
  const [line, setLine] = useState<RfqLine | null>(null);
  const [open, setOpen] = useState(false);
  const edit = (row: RfqLine | null) => {
    setLine(row);
    setOpen(true);
  };
  return (
    <RecordSection
      id="rfq-lines"
      title={t("purchasing:quotes.lines.title")}
      actions={
        editable && (
          <Button variant="ghost" size="xs" onClick={() => edit(null)}>
            <Plus aria-hidden />
            {t("purchasing:quotes.lines.add")}
          </Button>
        )
      }
    >
      {rfq.lines.length === 0 ? (
        <SectionEmpty>{t("purchasing:quotes.lines.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {rfq.lines.map((row) => (
            <li
              key={row.id}
              className="flex min-w-0 items-start gap-2 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <LineWhat workspaceId={workspaceId} line={row} />
                <MetaLine
                  parts={row.quantities.map((quantity) => (
                    <span key={quantity} className="tabular-nums">
                      {formatQuantity(quantity, row.unitCode)}
                    </span>
                  ))}
                />
                {row.note && (
                  <p className="whitespace-pre-wrap break-words text-muted-foreground text-xs">
                    {row.note}
                  </p>
                )}
              </div>
              {editable && (
                <LineMenu
                  name={row.description}
                  onEdit={() => edit(row)}
                  onRemove={() =>
                    deleteLine.mutate(row.id, {
                      onError: (caught) => toast.error(explain(caught)),
                    })
                  }
                />
              )}
            </li>
          ))}
        </SectionList>
      )}
      {editable && (
        <RfqLineDialog
          workspaceId={workspaceId}
          rfq={rfq}
          line={line}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </RecordSection>
  );
}

const CAN_HAVE_LINK = new Set(["requested", "submitted", "declined"]);

/** Who was asked, how far each is, and its links. */
export function RfqSuppliers({ workspaceId, rfq }: SectionProps) {
  const { t } = useTranslation();
  const explain = useQuoteError();
  const { canReadSuppliers, canSendRfqs } = useWorkspacePermission();
  const { addSupplier, removeSupplier } = useRfqMutations(workspaceId, rfq.id);
  const editable = rfq.allowedActions.includes("edit");
  const canLink = rfq.status === "sent" && canSendRfqs();
  const [links, setLinks] = useState<RfqSupplier | null>(null);
  const fail = (caught: unknown) => toast.error(explain(caught));
  return (
    <RecordSection
      id="rfq-suppliers"
      title={t("purchasing:quotes.suppliers.title")}
    >
      {rfq.suppliers.length === 0 ? (
        <SectionEmpty>{t("purchasing:quotes.suppliers.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {rfq.suppliers.map((supplier) => (
            <SupplierRow
              key={supplier.quoteId}
              workspaceId={workspaceId}
              supplier={supplier}
              sent={rfq.status !== "draft"}
            >
              {canLink && CAN_HAVE_LINK.has(supplier.status) && (
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label={t("purchasing:quotes.actions.linksFor", {
                    name: supplier.supplier.name,
                  })}
                  onClick={() => setLinks(supplier)}
                >
                  <Link2 aria-hidden />
                  {t("purchasing:quotes.actions.linksShort")}
                </Button>
              )}
              {editable && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("purchasing:quotes.suppliers.remove", {
                    name: supplier.supplier.name,
                  })}
                  onClick={() =>
                    removeSupplier.mutate(supplier.supplier.id, {
                      onError: fail,
                    })
                  }
                >
                  <X aria-hidden />
                </Button>
              )}
            </SupplierRow>
          ))}
        </SectionList>
      )}
      {editable && canReadSuppliers() && (
        <SupplierPicker
          workspaceId={workspaceId}
          value={null}
          label={t("purchasing:quotes.suppliers.add")}
          noneLabel={t("purchasing:quotes.suppliers.add")}
          disabled={addSupplier.isPending}
          className="sm:max-w-sm"
          onChange={(supplierId) => {
            if (supplierId) addSupplier.mutate(supplierId, { onError: fail });
          }}
        />
      )}
      {links && (
        <ShareLinkDialog
          workspaceId={workspaceId}
          recordType={QUOTE_RECORD}
          recordId={links.quoteId}
          kind="supplier_quote"
          open
          onOpenChange={(open) => !open && setLinks(null)}
        />
      )}
    </RecordSection>
  );
}

function SupplierRow({
  workspaceId,
  supplier,
  sent,
  children,
}: {
  workspaceId: string;
  supplier: RfqSupplier;
  sent: boolean;
  children: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const date = (value: string) => formatDateMedium(value, i18n.language);
  const progress = supplier.submittedAt
    ? t("purchasing:quotes.suppliers.answered", {
        date: date(supplier.submittedAt),
      })
    : !sent || supplier.status !== "requested"
      ? null
      : supplier.lastOpenedAt
        ? t("purchasing:quotes.suppliers.opened", {
            date: date(supplier.lastOpenedAt),
          })
        : t("purchasing:quotes.suppliers.notOpened");
  return (
    <li className="flex min-w-0 items-center gap-2 px-3 py-2">
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {quoteLink(
            workspaceId,
            supplier.quoteId,
            <span className={cn(TEXT_LINK, "break-words font-medium text-sm")}>
              {supplier.supplier.name}
            </span>,
          )}
          {sent && <QuoteStatusBadge status={supplier.status} />}
        </div>
        <MetaLine
          parts={[
            supplier.contactName,
            supplier.email ?? t("purchasing:quotes.suppliers.noEmail"),
            progress,
            supplier.order &&
              orderLink(
                workspaceId,
                supplier.order.id,
                <span className={TEXT_LINK}>{supplier.order.number}</span>,
              ),
          ]}
        />
        {supplier.status === "declined" && supplier.declineReason && (
          <p className="break-words text-muted-foreground text-xs">
            {t("purchasing:quotes.suppliers.reason", {
              reason: supplier.declineReason,
            })}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">{children}</div>
    </li>
  );
}
