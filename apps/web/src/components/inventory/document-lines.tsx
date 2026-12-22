import { Link, useNavigate } from "@tanstack/react-router";
import {
  Check,
  ClipboardCheck,
  Ellipsis,
  MoveRight,
  Pencil,
  Plus,
  SquarePen,
  Trash2,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type {
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import { useDocumentActions } from "@/hooks/mutations/inventory/use-document-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { InspectionBadge } from "./document-labels";
import { DocumentLineDialog } from "./document-line-dialog";
import {
  CorrectLineDialog,
  InspectLineDialog,
  OpenIssueDialog,
  PickLineDialog,
} from "./line-dialogs";
import { LotNumber } from "./lot-number";
import { stockItemCode } from "./pickers";
import { PickLineMarks } from "./picking-parts";
import { isQuantity, useFormatQuantity } from "./quantity";
import { useStockPosting } from "./use-stock-posting";

const LOTS_SHOWN = 6;

type LineDialog = "edit" | "correct" | "pick" | "inspect" | "issue";

/** A document's lines, with what each one still needs. */
export function DocumentLines({
  workspaceId,
  document,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  document: StockDocument;
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<{
    kind: LineDialog;
    lineId: string;
  } | null>(null);
  const canEdit = document.allowedActions.includes("edit");
  // The document's own copy: a refresh while a dialog is open shows there.
  const lineFor = (kind: LineDialog) =>
    dialog?.kind === kind
      ? (document.lines.find((line) => line.id === dialog.lineId) ?? null)
      : null;
  const close = () => setDialog(null);
  const shared = {
    workspaceId,
    document,
    onOpenChange: (open: boolean) => !open && close(),
  };
  const editing = lineFor("edit");

  return (
    <div className="flex flex-col gap-3">
      {document.lines.length === 0 ? (
        <SectionEmpty>
          {canEdit
            ? t("inventory:documents.lines.emptyDraft")
            : t("inventory:documents.lines.empty")}
        </SectionEmpty>
      ) : (
        <SectionList>
          {document.lines.map((line) => (
            <LineRow
              key={line.id}
              workspaceId={workspaceId}
              document={document}
              line={line}
              onDialog={(kind) => setDialog({ kind, lineId: line.id })}
            />
          ))}
        </SectionList>
      )}
      {canEdit && (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onAddingChange(true)}
          >
            <Plus aria-hidden />
            {t("inventory:documents.line.addTitle")}
          </Button>
        </div>
      )}
      <DocumentLineDialog
        workspaceId={workspaceId}
        document={document}
        line={editing}
        open={adding || Boolean(editing)}
        onOpenChange={(open) => {
          if (open) return;
          onAddingChange(false);
          close();
        }}
      />
      <CorrectLineDialog {...shared} line={lineFor("correct")} />
      <PickLineDialog {...shared} line={lineFor("pick")} />
      <InspectLineDialog {...shared} line={lineFor("inspect")} />
      <OpenIssueDialog
        {...shared}
        line={lineFor("issue")}
        onOpened={(issueId) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/quality/issues/$issueId",
            params: { workspaceId, issueId },
          })
        }
      />
    </div>
  );
}

function LineRow({
  workspaceId,
  document,
  line,
  onDialog,
}: {
  workspaceId: string;
  document: StockDocument;
  line: StockDocumentLine;
  onDialog: (kind: LineDialog) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { canReadItems } = useWorkspacePermission();
  const { removeLine, undo } = useDocumentActions(workspaceId, document.id);
  const posting = useStockPosting(workspaceId);
  const can = (action: string) => document.allowedActions.includes(action);
  const { item } = line;
  const unit = item?.unit;
  const name = item?.name ?? line.description ?? "";
  const started = document.status === "in_transit";
  const inSite = document.kind === "transfer" && !document.toSite;
  // Closed with a part that came back or was lost: say how much arrived.
  const closedShort =
    document.status === "posted" &&
    line.arrived !== null &&
    Number(line.arrived) !== Number(line.quantity);
  const open = document.status === "draft" || (started && inSite);

  const bin = (place: StockDocumentLine["fromBin"], site: string | undefined) =>
    place?.code ?? site ?? t("inventory:documents.line.noBin");
  const from =
    document.kind === "shipment" ||
    document.kind === "transfer" ||
    (document.kind === "issue" && line.direction !== "in") ||
    line.direction === "out"
      ? bin(line.fromBin, document.site?.code)
      : null;
  const to =
    document.kind === "receipt" ||
    document.kind === "transfer" ||
    line.direction === "in"
      ? bin(line.toBin, document.toSite?.code ?? document.site?.code)
      : null;

  const short =
    open &&
    from !== null &&
    !line.moved &&
    item !== null &&
    Number(line.onHand ?? "0") < Number(line.quantity);
  const signed = (quantity: string) =>
    `${line.direction === "out" ? "−" : line.direction === "in" ? "+" : ""}${format(quantity, unit)}`;

  const menu = [
    ...(can("edit")
      ? [
          {
            id: "edit",
            label: t("inventory:documents.line.edit"),
            icon: Pencil,
            run: () => onDialog("edit"),
            destructive: false,
          },
          {
            id: "remove",
            label: t("inventory:documents.line.remove"),
            icon: Trash2,
            run: () => void posting.run(() => removeLine.mutateAsync(line.id)),
            destructive: true,
          },
        ]
      : []),
    ...(line.canUndo && can("undo_line")
      ? [
          {
            id: "undo",
            label: t("inventory:documents.line.undo"),
            icon: Undo2,
            run: () => void posting.run(() => undo.mutateAsync(line.id)),
            destructive: false,
          },
        ]
      : []),
    ...(can("correct")
      ? [
          {
            id: "correct",
            label: t("inventory:documents.correct.title"),
            icon: SquarePen,
            run: () => onDialog("correct"),
            destructive: false,
          },
        ]
      : []),
  ];
  const menuLabel = t("inventory:documents.line.actions", { name });

  return (
    <li className="flex min-w-0 flex-col gap-2 px-3 py-2.5">
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex min-w-0 flex-col gap-x-2 sm:flex-row sm:items-baseline">
            {item && (
              <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                {stockItemCode(item)}
              </span>
            )}
            {item && canReadItems() ? (
              <Link
                to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                params={{ workspaceId, itemId: item.id }}
                className="min-w-0 break-words font-medium text-sm underline-offset-2 hover:underline"
              >
                {name}
              </Link>
            ) : (
              <span className="min-w-0 break-words font-medium text-sm">
                {name}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-x-1 gap-y-1 text-muted-foreground text-xs">
            {item && (
              <span className="inline-flex min-w-0 items-center gap-1.5">
                {from !== null && <span className="break-all">{from}</span>}
                {from !== null && to !== null && (
                  <MoveRight aria-hidden className="size-3 shrink-0" />
                )}
                {from !== null && to !== null && (
                  <span className="sr-only">
                    {t("inventory:documents.line.to")}
                  </span>
                )}
                {to !== null && <span className="break-all">{to}</span>}
              </span>
            )}
            {line.reason && <span>· {line.reason.name}</span>}
            {line.note && <span className="break-words">· {line.note}</span>}
          </div>
        </div>
        <div className="flex shrink-0 items-start gap-1">
          <span className="flex flex-col items-end text-right">
            <span className="font-medium text-sm tabular-nums">
              {signed(line.correctedQuantity ?? line.quantity)}
            </span>
            {line.correctedQuantity !== null && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("inventory:documents.line.was", {
                  quantity: format(line.quantity, unit),
                })}
              </span>
            )}
            {line.entered && line.correctedQuantity === null && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {format(line.entered.quantity, line.entered.unit)}
              </span>
            )}
          </span>
          {menu.length > 0 && (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={menuLabel}
                    title={menuLabel}
                  />
                }
              >
                <Ellipsis aria-hidden />
              </MenuTrigger>
              <MenuPopup align="end">
                {menu.map((entry) => (
                  <MenuItem
                    key={entry.id}
                    variant={entry.destructive ? "destructive" : "default"}
                    onClick={entry.run}
                  >
                    <entry.icon aria-hidden />
                    {entry.label}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          )}
        </div>
      </div>
      <LineLots
        workspaceId={workspaceId}
        line={line}
        missing={
          (open || document.status === "in_approval") &&
          !line.moved &&
          (item?.tracking === "batch" || item?.tracking === "serial") &&
          line.lots.length === 0
        }
        onChoose={can("edit") ? () => onDialog("edit") : undefined}
      />
      {short && (
        <p className="inline-flex items-center gap-1.5 text-warning-foreground text-xs">
          <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
          {t("inventory:documents.line.short", {
            quantity: format(line.onHand ?? "0", unit),
          })}
        </p>
      )}
      {started && inSite && line.moved && (
        <div>
          <Badge variant="success">
            <Check aria-hidden />
            {t("inventory:documents.line.moved")}
          </Badge>
        </div>
      )}
      {can("pick") && !line.moved && (
        <div>
          <Button size="xs" variant="outline" onClick={() => onDialog("pick")}>
            {t("inventory:documents.pick.title")}
          </Button>
        </div>
      )}
      <PickLineMarks
        workspaceId={workspaceId}
        document={document}
        line={line}
      />
      {line.arrived !== null && (started || closedShort) && (
        <p className="text-muted-foreground text-xs tabular-nums">
          {t("inventory:documents.line.arrived", {
            arrived: format(line.arrived),
            quantity: format(line.quantity, unit),
          })}
        </p>
      )}
      {line.inspection && document.status === "posted" && (
        <LineInspection
          workspaceId={workspaceId}
          document={document}
          line={line}
          inspection={line.inspection}
          onDialog={onDialog}
        />
      )}
      {posting.dialog}
    </li>
  );
}

/** The batches or serial numbers of a line, with how much of each. */
function LineLots({
  workspaceId,
  line,
  missing,
  onChoose,
}: {
  workspaceId: string;
  line: StockDocumentLine;
  /** Named before it can be posted. */
  missing: boolean;
  onChoose?: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const [all, setAll] = useState(false);
  const serial = line.item?.tracking === "serial";
  if (missing) {
    const text = serial
      ? t("inventory:documents.line.serialsMissing")
      : t("inventory:documents.line.batchesMissing");
    const icon = <TriangleAlert aria-hidden className="size-3.5 shrink-0" />;
    return onChoose ? (
      <div>
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="text-warning-foreground"
          onClick={onChoose}
        >
          {icon}
          {text}
        </Button>
      </div>
    ) : (
      <p className="inline-flex items-center gap-1.5 text-warning-foreground text-xs">
        {icon}
        {text}
      </p>
    );
  }
  if (line.lots.length === 0) return null;
  const shown = all ? line.lots : line.lots.slice(0, LOTS_SHOWN);
  return (
    <ul
      aria-label={serial ? t("lots:fields.serials") : t("lots:fields.batches")}
      className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
    >
      {shown.map((entry) => (
        <li key={entry.id} className="inline-flex min-w-0 items-baseline gap-1">
          <LotNumber
            workspaceId={workspaceId}
            lot={
              entry.lot ?? {
                number:
                  entry.number ?? t("inventory:documents.line.nextNumber"),
              }
            }
          />
          {!serial && (
            <span className="text-muted-foreground tabular-nums">
              {format(
                entry.correctedQuantity ?? entry.quantity,
                line.item?.unit,
              )}
            </span>
          )}
        </li>
      ))}
      {line.lots.length > LOTS_SHOWN && (
        <li>
          <Button
            type="button"
            variant="link"
            size="xs"
            className="h-auto px-0"
            onClick={() => setAll(!all)}
          >
            {all
              ? t("inventory:documents.line.fewerLots")
              : t("inventory:documents.line.moreLots", {
                  count: line.lots.length - LOTS_SHOWN,
                })}
          </Button>
        </li>
      )}
    </ul>
  );
}

/** Where an inspected line stands, and the one next step. */
function LineInspection({
  workspaceId,
  document,
  line,
  inspection,
  onDialog,
}: {
  workspaceId: string;
  document: StockDocument;
  line: StockDocumentLine;
  inspection: NonNullable<StockDocumentLine["inspection"]>;
  onDialog: (kind: LineDialog) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { canMoveStock, canCreateQualityIssues } = useWorkspacePermission();
  const { startInspection } = useDocumentActions(workspaceId, document.id);
  const posting = useStockPosting(workspaceId);
  const { run, issue, state } = inspection;
  const mayMove = canMoveStock();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <InspectionBadge inspection={inspection} />
      {run?.id && run.projectId && (
        <Button
          size="xs"
          variant="outline"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId"
              params={{ workspaceId, projectId: run.projectId, runId: run.id }}
            />
          }
        >
          <ClipboardCheck aria-hidden />
          {t("inventory:documents.inspection.open")}
        </Button>
      )}
      {state === "pending" && mayMove && !run && (
        <Button
          size="xs"
          variant="outline"
          loading={startInspection.isPending}
          onClick={() =>
            inspection.needsChecklist
              ? void posting.run(() => startInspection.mutateAsync(line.id))
              : onDialog("inspect")
          }
        >
          <ClipboardCheck aria-hidden />
          {inspection.needsChecklist
            ? t("inventory:documents.inspection.start")
            : t("inventory:documents.inspection.title")}
        </Button>
      )}
      {state === "passed" && (
        <span className="text-muted-foreground text-xs tabular-nums">
          {isQuantity(inspection.leftToPutAway)
            ? t("inventory:documents.putAway.left", {
                quantity: format(inspection.leftToPutAway, line.item?.unit),
              })
            : t("inventory:documents.putAway.complete")}
        </span>
      )}
      {state === "failed" &&
        (issue?.id ? (
          <Button
            size="xs"
            variant="outline"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/quality/issues/$issueId"
                params={{ workspaceId, issueId: issue.id }}
              />
            }
          >
            {issue.number}
          </Button>
        ) : issue ? (
          <span className="text-muted-foreground text-xs">
            {t("inventory:documents.issue.hidden")}
          </span>
        ) : (
          mayMove &&
          canCreateQualityIssues() &&
          document.qualityOn && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => onDialog("issue")}
            >
              {t("inventory:documents.issue.title")}
            </Button>
          )
        ))}
      {posting.dialog}
    </div>
  );
}
