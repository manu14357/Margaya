import { Link } from "@tanstack/react-router";
import { Gavel, RotateCcw, Truck } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { CustomerLink } from "@/components/customers/customer-parts";
import { useDocumentLabels } from "@/components/inventory/document-labels";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  MetaLine,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ReturnDetail, ReturnLine } from "@/fetchers/service/returns";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { useDispositionLabels } from "./return-ui";
import { ServiceJobStatusBadge } from "./status";
import { WarrantyBadge } from "./unit-picker";
import { jobLink, joined, unitLink } from "./unit-ui";

type ReturnProps = { workspaceId: string; row: ReturnDetail };

/** What comes back, how much of it is here, and what was decided. */
export function ReturnLines({
  workspaceId,
  row,
  undoing,
  onDecide,
  onSendBack,
  onUndo,
}: ReturnProps & {
  /** The line whose decision is being taken back. */
  undoing: string | null;
  onDecide: (line: ReturnLine) => void;
  onSendBack: (line: ReturnLine) => void;
  onUndo: (line: ReturnLine) => void;
}) {
  const { t } = useTranslation();
  return (
    <RecordSection id="return-lines" title={t("service:returns.form.lines")}>
      {row.lines.length === 0 ? (
        <SectionEmpty>{t("service:returns.page.noLines")}</SectionEmpty>
      ) : (
        <SectionList>
          {row.lines.map((line) => (
            <li
              key={line.id}
              className="flex min-w-0 flex-wrap items-start justify-between gap-x-4 gap-y-2 px-3 py-3"
            >
              <LineFacts workspaceId={workspaceId} line={line} />
              {line.allowedActions.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {line.allowedActions.includes("decide") && (
                    <Button size="sm" onClick={() => onDecide(line)}>
                      <Gavel aria-hidden />
                      {t("service:returns.actions.decide")}
                    </Button>
                  )}
                  {line.allowedActions.includes("send_back") && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onSendBack(line)}
                    >
                      <Truck aria-hidden />
                      {t("service:returns.actions.sendBack")}
                    </Button>
                  )}
                  {line.allowedActions.includes("undo_decision") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={undoing === line.id}
                      onClick={() => onUndo(line)}
                    >
                      <RotateCcw aria-hidden />
                      {t("service:returns.actions.undo")}
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

function LineFacts({
  workspaceId,
  line,
}: {
  workspaceId: string;
  line: ReturnLine;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const dispositions = useDispositionLabels();
  const unitCode = line.item?.unit ?? null;
  const zero = (value: string) => /^[0.]+$/.test(value);
  return (
    <div className="min-w-0 flex-1 basis-64 space-y-1">
      <p className="break-words font-medium text-sm">
        {line.unit
          ? unitLink(workspaceId, line.unit.id, line.description, TEXT_LINK)
          : line.description}
      </p>
      <MetaLine
        className="flex"
        parts={[
          line.item && (
            <span key="item" className="font-mono">
              {line.item.number}
            </span>
          ),
          line.serialNumber && (
            <span key="serial" className="break-all font-mono">
              {line.serialNumber}
            </span>
          ),
          zero(line.receivedQuantity)
            ? format(line.quantity, unitCode)
            : t("service:returns.page.received", {
                received: format(line.receivedQuantity, unitCode),
                quantity: format(line.quantity, unitCode),
              }),
          !zero(line.onHold) &&
            t("service:returns.page.onHold", {
              quantity: format(line.onHold, unitCode),
            }),
        ]}
      />
      {line.reason && (
        <p className="break-words text-muted-foreground text-sm">
          {line.reason}
        </p>
      )}
      <div className="flex min-w-0 flex-wrap items-center gap-1.5 empty:hidden">
        {line.unit && <WarrantyBadge unit={line.unit} />}
        {line.disposition && (
          <Badge variant="secondary">{dispositions[line.disposition]}</Badge>
        )}
        {line.job && (
          <span className="inline-flex items-center gap-1.5 text-sm">
            {jobLink(workspaceId, line.job.id, line.job.number, TEXT_LINK)}
            <ServiceJobStatusBadge status={line.job.status} />
          </span>
        )}
        {line.creditNote && (
          <Link
            to="/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId"
            params={{ workspaceId, invoiceId: line.creditNote.id }}
            className={cn(TEXT_LINK, "text-sm")}
          >
            {t("service:returns.page.creditNote", {
              number: line.creditNote.number,
            })}
          </Link>
        )}
        {line.replacementOrder && (
          <Link
            to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
            params={{ workspaceId, orderId: line.replacementOrder.id }}
            className={cn(TEXT_LINK, "text-sm")}
          >
            {t("service:returns.page.replacementOrder", {
              number: line.replacementOrder.number,
            })}
          </Link>
        )}
        {line.dispositionNote && (
          <span className="min-w-0 break-words text-muted-foreground text-sm">
            {line.dispositionNote}
          </span>
        )}
      </div>
    </div>
  );
}

/** The stock documents the return made; voiding one takes its step back. */
export function ReturnDocuments({ workspaceId, row }: ReturnProps) {
  const { t } = useTranslation();
  const day = useDay();
  const labels = useDocumentLabels();
  if (row.documents.length === 0) return null;
  return (
    <RecordSection
      id="return-documents"
      title={t("service:returns.page.documents")}
    >
      <SectionList>
        {row.documents.map((document) => (
          <li
            key={document.id}
            className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-2"
          >
            <div className="min-w-0 flex-1 basis-48">
              <Link
                to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                params={{ workspaceId, documentId: document.id }}
                className={TEXT_LINK}
              >
                {document.number}
              </Link>
              <MetaLine
                className="flex"
                parts={[
                  labels.kind[document.kind as keyof typeof labels.kind],
                  document.postingDate && day(document.postingDate),
                  joined(document.carrier, document.trackingNumber),
                ]}
              />
            </div>
            {document.voided && (
              <Badge variant="outline">{labels.status.voided}</Badge>
            )}
          </li>
        ))}
      </SectionList>
      {row.status === "received" && (
        <p className="text-muted-foreground text-xs">
          {t("service:returns.page.documentsHint")}
        </p>
      )}
    </RecordSection>
  );
}

export function ReturnNotes({ row }: { row: ReturnDetail }) {
  const { t } = useTranslation();
  const note = (id: string, title: string, text: string | null) =>
    text && (
      <RecordSection id={id} title={title}>
        <p className="whitespace-pre-line break-words text-sm">{text}</p>
      </RecordSection>
    );
  return (
    <>
      {note(
        "return-customer-notes",
        t("service:returns.fields.customerNotes"),
        row.customerNotes,
      )}
      {note(
        "return-internal-notes",
        t("service:returns.fields.internalNotes"),
        row.internalNotes,
      )}
    </>
  );
}

/** Who and when, beside the lines. Empty fields stay out of the way. */
export function ReturnProperties({ workspaceId, row }: ReturnProps) {
  const { t, i18n } = useTranslation();
  const line = (label: string, value: ReactNode) =>
    value ? <PropertyRow label={label}>{value}</PropertyRow> : null;
  const step = (
    label: string,
    at: ReturnDetail["authorizedAt"],
    by: ReturnDetail["authorizedBy"],
  ) =>
    line(
      label,
      at && (
        <span className="min-w-0">
          {formatDateMedium(at, i18n.language)}
          {by && (
            <span className="block break-words text-muted-foreground text-xs">
              {by.name}
            </span>
          )}
        </span>
      ),
    );
  return (
    <PropertyPanel title={t("service:returns.page.details")}>
      {line(
        t("service:returns.fields.customer"),
        <CustomerLink
          workspaceId={workspaceId}
          customerId={row.customer.id}
          name={row.customer.name}
          app="service"
        />,
      )}
      {line(t("service:returns.fields.contact"), row.contact?.name)}
      {line(t("service:returns.fields.reference"), row.reference)}
      {line(
        t("service:returns.fields.order"),
        row.order && (
          <Link
            to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
            params={{ workspaceId, orderId: row.order.id }}
            className={TEXT_LINK}
          >
            {row.order.number}
          </Link>
        ),
      )}
      {line(t("service:returns.fields.site"), row.site?.name)}
      {Number(row.restockFeePercent) > 0 &&
        line(
          t("service:returns.fields.restockFee"),
          t("service:returns.page.restockFeeValue", {
            percent: row.restockFeePercent,
          }),
        )}
      {line(t("service:returns.page.cancelReason"), row.cancelReason)}
      {step(t("service:returns.page.created"), row.createdAt, row.createdBy)}
      {step(
        t("service:returns.status.authorized"),
        row.authorizedAt,
        row.authorizedBy,
      )}
      {step(
        t("service:returns.status.received"),
        row.receivedAt,
        row.receivedBy,
      )}
      {step(t("service:returns.status.closed"), row.closedAt, row.closedBy)}
    </PropertyPanel>
  );
}
