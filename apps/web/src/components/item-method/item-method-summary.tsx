import { Link } from "@tanstack/react-router";
import { ChevronRight, Workflow } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type {
  ItemMethodLine,
  ItemMethodOperation,
} from "@/fetchers/item-method/item-method";
import {
  useItemMethod,
  useItemMethods,
} from "@/hooks/queries/item-method/use-item-methods";
import { defaultVersion } from "./item-method-tab";
import {
  itemCode,
  MethodLoadError,
  MethodRowsSkeleton,
  MethodStatusBadge,
  OutdatedBadge,
} from "./item-method-ui";

/** Rows of each list on the Overview; the Method tab has them all. */
const SHOWN = 6;

/**
 * How the item is made, at a glance, for the item's Overview: the materials
 * and operations of the version the Method tab opens on. Nothing for an item
 * that is bought or stocked and has no method.
 */
export function ItemMethodSummary({
  workspaceId,
  itemId,
  supply,
  onOpenMethod,
}: {
  workspaceId: string;
  itemId: string;
  supply: string;
  onOpenMethod: () => void;
}) {
  const { t } = useTranslation();
  const list = useItemMethods(workspaceId, itemId);
  const version = list.data ? defaultVersion(list.data.methods) : null;
  const detail = useItemMethod(workspaceId, version?.id);

  if (!version && list.data && supply !== "make") return null;

  let body: ReactNode;
  if (list.isError || detail.isError) {
    body = (
      <MethodLoadError
        onRetry={() => void (list.isError ? list : detail).refetch()}
      />
    );
  } else if (list.isPending || (version && detail.isPending)) {
    body = <MethodRowsSkeleton rows={3} />;
  } else if (!version || !detail.data) {
    body = (
      <SectionEmpty>{t("itemMethods:versions.emptyReadOnly")}</SectionEmpty>
    );
  } else {
    const { lines, operations } = detail.data;
    body = (
      <div className="grid min-w-0 gap-4 @2xl/summary:grid-cols-2">
        <SummaryList
          title={t("itemMethods:summary.materials", { count: lines.length })}
          empty={t("itemMethods:bom.empty")}
          hidden={lines.length - SHOWN}
          onOpenMethod={onOpenMethod}
          rows={lines
            .slice(0, SHOWN)
            .map((line) => (
              <MaterialRow
                key={line.id}
                workspaceId={workspaceId}
                line={line}
              />
            ))}
        />
        <SummaryList
          title={t("itemMethods:summary.operations", {
            count: operations.length,
          })}
          empty={t("itemMethods:operations.empty")}
          hidden={operations.length - SHOWN}
          onOpenMethod={onOpenMethod}
          rows={operations
            .slice(0, SHOWN)
            .map((operation, index) => (
              <OperationRow
                key={operation.id}
                operation={operation}
                number={(index + 1) * 10}
              />
            ))}
        />
      </div>
    );
  }

  return (
    <RecordSection
      id={`item-method-summary-${itemId}`}
      title={
        <span className="inline-flex flex-wrap items-center gap-2">
          {t("itemMethods:summary.title")}
          {version && (
            <>
              <span className="font-normal text-muted-foreground text-xs">
                {t("itemMethods:editor.version", { version: version.version })}
              </span>
              <MethodStatusBadge status={version.status} />
            </>
          )}
        </span>
      }
      actions={
        <Button size="xs" variant="ghost" onClick={onOpenMethod}>
          <Workflow aria-hidden className="size-3" />
          {t("itemMethods:summary.open")}
        </Button>
      }
    >
      <div className="@container/summary min-w-0">{body}</div>
    </RecordSection>
  );
}

function SummaryList({
  title,
  empty,
  rows,
  hidden,
  onOpenMethod,
}: {
  title: string;
  empty: string;
  rows: ReactNode[];
  hidden: number;
  onOpenMethod: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h3 className="font-medium text-muted-foreground text-xs">{title}</h3>
      {rows.length === 0 ? (
        <SectionEmpty>{empty}</SectionEmpty>
      ) : (
        <SectionList>
          {rows}
          {hidden > 0 && (
            <li>
              <button
                type="button"
                className="flex min-h-9 w-full items-center gap-1 px-3 py-1.5 text-start text-muted-foreground text-xs hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
                onClick={onOpenMethod}
              >
                {t("itemMethods:summary.more", { count: hidden })}
                <ChevronRight aria-hidden className="size-3" />
              </button>
            </li>
          )}
        </SectionList>
      )}
    </div>
  );
}

function MaterialRow({
  workspaceId,
  line,
}: {
  workspaceId: string;
  line: ItemMethodLine;
}) {
  return (
    <li>
      <Link
        to="/dashboard/workspace/$workspaceId/items/item/$itemId"
        params={{ workspaceId, itemId: line.component.id }}
        className="flex min-h-9 min-w-0 items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent/40 focus-visible:outline-2 focus-visible:outline-ring pointer-coarse:min-h-11"
      >
        <span className="shrink-0 font-mono text-muted-foreground text-xs">
          {itemCode(line.component)}
        </span>
        <span className="min-w-0 flex-1 truncate">{line.component.name}</span>
        {line.component.outdated && <OutdatedBadge />}
        <span className="shrink-0 tabular-nums">
          {line.quantity}{" "}
          <span className="text-muted-foreground text-xs">
            {line.unitCode ?? line.component.unitCode ?? ""}
          </span>
        </span>
      </Link>
    </li>
  );
}

function OperationRow({
  operation,
  number,
}: {
  operation: ItemMethodOperation;
  number: number;
}) {
  const { t } = useTranslation();
  const place = operation.workCenter?.name ?? operation.workCenterText;
  return (
    <li className="flex min-h-9 min-w-0 items-center gap-2 px-3 py-1.5 text-sm">
      <span className="shrink-0 font-mono text-muted-foreground text-xs tabular-nums">
        {number}
      </span>
      <span className="min-w-0 flex-1 truncate">
        {operation.name}
        {place && <span className="text-muted-foreground"> · {place}</span>}
      </span>
      <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
        {t("itemMethods:operations.runShort", {
          minutes: operation.runMinutes,
        })}
      </span>
    </li>
  );
}
