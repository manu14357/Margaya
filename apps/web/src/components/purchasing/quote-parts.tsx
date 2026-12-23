import { Link } from "@tanstack/react-router";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import RecordHistory from "@/components/app-record/record-history";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  QuoteStatus,
  RfqLine,
  RfqStatus,
} from "@/fetchers/purchasing/rfqs";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import {
  type QUOTE_RECORD,
  RFQ_RECORD,
  useQuoteStatusLabels,
  useRfqStatusLabels,
} from "./quote-ui";
import { TEXT_LINK } from "./supplier-ui";

// Blocks the request page and the quote page share.

/** A longer text under the properties; nothing when it is empty. */
export function NoteBlock({
  title,
  text,
}: {
  title: string;
  text: string | null;
}) {
  if (!text) return null;
  return (
    <section className="rounded-lg border border-border bg-card px-3 py-2.5">
      <h2 className="text-muted-foreground text-xs">{title}</h2>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{text}</p>
    </section>
  );
}

/** A line's item as a link, and its text. */
export function LineWhat({
  workspaceId,
  line,
}: {
  workspaceId: string;
  line: Pick<RfqLine, "item" | "description">;
}) {
  const { canReadItems } = useWorkspacePermission();
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      {line.item && (
        <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
          {canReadItems() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/items/item/$itemId"
              params={{ workspaceId, itemId: line.item.id }}
              className={TEXT_LINK}
            >
              {line.item.number}
            </Link>
          ) : (
            line.item.number
          )}
        </span>
      )}
      <span className="min-w-0 break-words font-medium text-sm">
        {line.description}
      </span>
    </span>
  );
}

/** A line's "…" menu: change it, or take it off. */
export function LineMenu({
  name,
  onEdit,
  onRemove,
}: {
  name: string;
  onEdit: () => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const label = t("purchasing:quotes.actions.actionsFor", { name });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={onEdit}>
          <Pencil aria-hidden />
          {t("purchasing:quotes.lines.editTitle")}
        </MenuItem>
        {onRemove && (
          <>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onRemove}>
              <Trash2 aria-hidden />
              {t("purchasing:quotes.lines.remove")}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

/** The history of a request or a quote, with this app's own sentences. */
export function QuoteHistory({
  workspaceId,
  recordType,
  recordId,
}: {
  workspaceId: string;
  recordType: typeof RFQ_RECORD | typeof QUOTE_RECORD;
  recordId: string;
}) {
  const { t } = useTranslation();
  const rfqLabels = useRfqStatusLabels();
  const quoteLabels = useQuoteStatusLabels();
  return (
    <RecordHistory
      workspaceId={workspaceId}
      recordType={recordType}
      recordId={recordId}
      describeAction={(action, changes) => {
        const line = String(changes.line ?? "");
        const supplier = String(changes.supplier ?? "");
        const name = String(changes.by ?? "");
        switch (action) {
          case "line_added":
            return t("purchasing:quotes.history.lineAdded", { line });
          case "line_updated":
            return t("purchasing:quotes.history.lineUpdated", { line });
          case "line_removed":
            return t("purchasing:quotes.history.lineRemoved", { line });
          case "supplier_added":
            return t("purchasing:quotes.history.supplierAdded", { supplier });
          case "supplier_removed":
            return t("purchasing:quotes.history.supplierRemoved", { supplier });
          case "link_created":
            return t("purchasing:quotes.history.linkCreated");
          case "link_revoked":
            return t("purchasing:quotes.history.linkRevoked");
          case "submitted":
            return t("purchasing:quotes.history.submitted", { name });
          case "declined":
            return t("purchasing:quotes.history.declined", { name });
          case "quote_submitted":
            return t("purchasing:quotes.history.quoteSubmitted", { supplier });
          case "quote_declined":
            return t("purchasing:quotes.history.quoteDeclined", { supplier });
          default:
            return null;
        }
      }}
      describeWarning={(code) => {
        switch (code) {
          case "quote_expired":
            return t("purchasing:quotes.history.warnExpired");
          case "lines_without_price":
            return t("purchasing:quotes.history.warnLines");
          default:
            return null;
        }
      }}
      describeField={(field) => {
        switch (field) {
          case "title":
            return t("purchasing:quotes.form.title");
          case "dueDate":
            return t("purchasing:quotes.form.dueDate");
          case "requiredDate":
            return t("purchasing:quotes.form.requiredDate");
          case "supplierNotes":
            return t("purchasing:quotes.form.supplierNotes");
          case "internalNotes":
            return t("purchasing:quotes.form.internalNotes");
          case "supplierReference":
            return t("purchasing:quotes.form.supplierReference");
          case "validUntil":
            return t("purchasing:quotes.form.validUntil");
          case "supplierNote":
            return t("purchasing:quotes.form.supplierNote");
          case "currency":
            return t("purchasing:quotes.form.currency");
          case "supplier":
            return t("purchasing:quotes.form.supplier");
          case "status":
            return t("purchasing:quotes.filter.status");
          case "number":
            return t("purchasing:quotes.history.number");
          default:
            return null;
        }
      }}
      describeValue={(field, value) =>
        field === "status"
          ? ((recordType === RFQ_RECORD
              ? rfqLabels[value as RfqStatus]
              : quoteLabels[value as QuoteStatus]) ?? null)
          : null
      }
    />
  );
}
