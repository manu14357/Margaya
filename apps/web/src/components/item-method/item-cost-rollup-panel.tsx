import { Calculator, TriangleAlert } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMoney } from "@/components/costing/use-money";
import {
  EmptyState,
  OptionSelect,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { ItemCostRollup } from "@/fetchers/item-method/item-method";
import { useRunItemCostRollup } from "@/hooks/mutations/item-method/use-item-method-mutations";
import {
  useItemCostRollup,
  useItemCostRollups,
} from "@/hooks/queries/item-method/use-item-methods";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { moneyInputValue, parseMoneyInput } from "@/lib/costing/money";
import { formatDateTime } from "@/lib/format";
import { formatCalendarDate } from "@/lib/recurrence";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import {
  MethodLoadError,
  MethodRowsSkeleton,
  useMethodErrorText,
} from "./item-method-ui";

// The detail a snapshot keeps (rollup-math.ts in the API).
type RollupNode = {
  key: string;
  level: number;
  itemId: string;
  number: string;
  revision: string;
  name: string;
  extendedQuantity: number;
  source: "rolled" | "assumed" | "item_cost" | "missing" | "cycle";
  unitCostMinor: number | null;
  extendedCostMinor: number | null;
};
type Missing = { itemId: string; number: string };
type MissingRate = { operationId: string; name: string };
type Assumed = { itemId: string; unitCostMinor: number };

/** The parts of a snapshot's detail the panel shows, read defensively. */
export function readRollupDetail(detail: ItemCostRollup["detail"]) {
  return {
    nodes: (detail?.nodes ?? []) as RollupNode[],
    missingCosts: (detail?.missingCosts ?? []) as Missing[],
    missingRates: (detail?.missingRates ?? []) as MissingRate[],
    assumedCosts: (detail?.assumedCosts ?? []) as Assumed[],
    truncated: detail?.truncated === true,
  };
}

/**
 * The item page's Cost tab (2+): BOM cost roll-ups. Report only: a run saves
 * a snapshot and never changes an item's cost. Amounts show only with
 * cost:read; running needs item_cost:update.
 */
export function ItemCostRollupPanel({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const { canReadCosts, canRunItemCostRollups, isCheckingPermissions } =
    useWorkspacePermission();
  const canRead = !isCheckingPermissions && canReadCosts();
  const canRun = !isCheckingPermissions && canRunItemCostRollups();
  const list = useItemCostRollups(workspaceId, itemId, canRead);
  const [chosenId, setChosenId] = useState<string | null>(null);
  const latestId = list.data?.rollups[0]?.id ?? null;
  const shownId = chosenId ?? latestId;
  const shown = useItemCostRollup(workspaceId, canRead ? shownId : null);
  const [runOpen, setRunOpen] = useState(false);
  const money = useMoney(shown.data?.currency);

  if (isCheckingPermissions) return <MethodRowsSkeleton rows={3} />;
  if (!canRead && !canRun) return null;

  const runButton = canRun && (
    <Button size="xs" variant="outline" onClick={() => setRunOpen(true)}>
      <Calculator aria-hidden className="size-3" />
      {t("itemMethods:rollup.run")}
    </Button>
  );

  const body = () => {
    if (!canRead) {
      return <SectionEmpty>{t("itemMethods:rollup.noCostRead")}</SectionEmpty>;
    }
    if (list.isPending) return <MethodRowsSkeleton rows={3} />;
    if (list.isError) {
      return <MethodLoadError onRetry={() => void list.refetch()} />;
    }
    if (list.data.rollups.length === 0) {
      return (
        <EmptyState
          className="py-8"
          icon={<Calculator aria-hidden />}
          title={t("itemMethods:rollup.emptyTitle")}
          description={t("itemMethods:rollup.emptyDescription")}
        />
      );
    }
    if (shown.isPending) return <MethodRowsSkeleton rows={3} />;
    if (shown.isError || !shown.data) {
      return <MethodLoadError onRetry={() => void shown.refetch()} />;
    }
    const rollup = shown.data;
    const detail = readRollupDetail(rollup.detail);
    const amount = (minor: number | null) =>
      minor === null ? "—" : money.money(minor);
    return (
      <div className="flex min-w-0 flex-col gap-3">
        {list.data.rollups.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <Label
              htmlFor={`${id}-run`}
              className="text-muted-foreground text-xs"
            >
              {t("itemMethods:rollup.history")}
            </Label>
            <OptionSelect
              id={`${id}-run`}
              size="sm"
              value={rollup.id}
              onChange={(value) => value && setChosenId(value)}
              options={list.data.rollups.map((run) => ({
                value: run.id,
                label: formatDateTime(run.ranAt, i18n.resolvedLanguage),
              }))}
            />
          </div>
        )}
        <PropertyPanel title={t("itemMethods:rollup.perUnit")}>
          <PropertyRow label={t("itemMethods:rollup.total")}>
            <span className="font-semibold tabular-nums">
              {amount(rollup.totalMinor)}
            </span>
          </PropertyRow>
          <PropertyRow label={t("itemMethods:rollup.material")}>
            <span className="tabular-nums">{amount(rollup.materialMinor)}</span>
          </PropertyRow>
          <PropertyRow label={t("itemMethods:rollup.labour")}>
            <span className="tabular-nums">{amount(rollup.labourMinor)}</span>
          </PropertyRow>
          <PropertyRow label={t("itemMethods:rollup.machine")}>
            <span className="tabular-nums">{amount(rollup.machineMinor)}</span>
          </PropertyRow>
          <PropertyRow label={t("itemMethods:rollup.overhead")}>
            <span className="tabular-nums">{amount(rollup.overheadMinor)}</span>
          </PropertyRow>
          <PropertyRow label={t("itemMethods:rollup.lotSize")}>
            {rollup.lotSize}
          </PropertyRow>
          <PropertyRow label={t("itemMethods:rollup.rateDate")}>
            {formatCalendarDate(rollup.rateDate, i18n.language)}
          </PropertyRow>
          {rollup.methodVersion !== null && (
            <PropertyRow label={t("itemMethods:rollup.version")}>
              {rollup.methodVersion}
            </PropertyRow>
          )}
        </PropertyPanel>
        {(detail.missingCosts.length > 0 || detail.missingRates.length > 0) && (
          <div
            role="note"
            className="flex items-start gap-2 rounded-md border border-border px-3 py-2 text-sm"
          >
            <TriangleAlert
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-warning"
            />
            <div className="min-w-0 space-y-1">
              {detail.missingCosts.length > 0 && (
                <p>
                  {t("itemMethods:rollup.missingCosts", {
                    list: detail.missingCosts
                      .map((entry) => entry.number)
                      .join(", "),
                  })}
                </p>
              )}
              {detail.missingRates.length > 0 && (
                <p>
                  {t("itemMethods:rollup.missingRates", {
                    list: detail.missingRates
                      .map((entry) => entry.name)
                      .join(", "),
                  })}
                </p>
              )}
            </div>
          </div>
        )}
        {detail.nodes.length > 0 && (
          <ul
            aria-label={t("itemMethods:rollup.breakdown")}
            className="flex flex-col divide-y divide-border/60 overflow-hidden rounded-md border border-border bg-card"
          >
            {detail.nodes.map((node) => (
              <li
                key={node.key}
                className="flex min-h-9 items-center gap-2 py-1.5 pe-3 text-sm"
                style={{
                  paddingInlineStart: `${0.75 + Math.min(node.level - 1, 8) * 0.875}rem`,
                }}
              >
                <span className="min-w-0 flex-1 break-words">
                  <span className="me-2 font-mono text-muted-foreground text-xs">
                    {node.revision
                      ? `${node.number} ${node.revision}`
                      : node.number}
                  </span>
                  {node.name}
                </span>
                {node.source !== "rolled" && (
                  <Badge
                    size="sm"
                    variant={
                      node.source === "assumed" || node.source === "item_cost"
                        ? "outline"
                        : "warning"
                    }
                  >
                    {node.source === "assumed"
                      ? t("itemMethods:rollup.sourceAssumed")
                      : node.source === "item_cost"
                        ? t("itemCost:title")
                        : node.source === "cycle"
                          ? t("itemMethods:rollup.sourceCycle")
                          : t("itemMethods:rollup.sourceMissing")}
                  </Badge>
                )}
                <span className="shrink-0 tabular-nums">
                  {node.extendedCostMinor === null
                    ? "—"
                    : money.money(node.extendedCostMinor)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="text-muted-foreground text-xs">
          {t("itemMethods:rollup.reportOnly")}
        </p>
      </div>
    );
  };

  return (
    <RecordSection
      id={`item-cost-rollup-${itemId}`}
      title={t("itemMethods:rollup.title")}
      actions={runButton}
    >
      {body()}
      <RunRollupDialog
        workspaceId={workspaceId}
        itemId={itemId}
        open={runOpen}
        onOpenChange={setRunOpen}
        previous={canRead ? (shown.data ?? null) : null}
        onRan={(rollupId) => setChosenId(rollupId)}
      />
    </RecordSection>
  );
}

function RunRollupDialog({
  workspaceId,
  itemId,
  open,
  onOpenChange,
  previous,
  onRan,
}: {
  workspaceId: string;
  itemId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  previous: ItemCostRollup | null;
  onRan: (rollupId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const errorText = useMethodErrorText();
  const run = useRunItemCostRollup(workspaceId, itemId);
  const currency = previous?.currency ?? "USD";
  const [lotSize, setLotSize] = useState("1");
  const [costs, setCosts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  const detail = readRollupDetail(previous?.detail ?? null);
  // Bought and stocked components: what was typed for the last run, what the
  // item costs (shown in the empty field; typing replaces it) or nothing yet.
  const rows = new Map<string, string>();
  const itemCosts = new Map<string, string>();
  for (const node of detail.nodes) {
    if (node.source === "rolled" || node.source === "cycle") continue;
    rows.set(node.itemId, node.number);
    if (node.source === "item_cost" && node.unitCostMinor !== null) {
      itemCosts.set(
        node.itemId,
        moneyInputValue(Math.round(node.unitCostMinor), currency),
      );
    }
  }
  for (const entry of detail.missingCosts) rows.set(entry.itemId, entry.number);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setLotSize(previous ? String(previous.lotSize) : "1");
      setCosts(
        Object.fromEntries(
          detail.assumedCosts.map((entry) => [
            entry.itemId,
            moneyInputValue(entry.unitCostMinor, currency),
          ]),
        ),
      );
      setError(null);
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const lot = Number(typedDecimal(lotSize));
    if (!Number.isFinite(lot) || lot <= 0) {
      setError(t("itemMethods:rollup.lotInvalid"));
      return;
    }
    const assumedCosts: { itemId: string; unitCostMinor: number }[] = [];
    for (const [itemId, raw] of Object.entries(costs)) {
      if (!raw.trim()) continue;
      const minor = parseMoneyInput(raw, currency);
      if (minor === null) {
        setError(t("itemMethods:rollup.costInvalid"));
        return;
      }
      assumedCosts.push({ itemId, unitCostMinor: minor });
    }
    try {
      const rollup = await run.mutateAsync({
        lotSize: lot,
        assumedCosts: rows.size > 0 ? assumedCosts : undefined,
      });
      toast.success(
        rollup.amountsHidden
          ? t("itemMethods:rollup.savedHidden")
          : t("itemMethods:rollup.saved"),
      );
      onRan(rollup.id);
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("itemMethods:rollup.runTitle")}</DialogTitle>
            <DialogDescription>
              {t("itemMethods:rollup.runDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-lot`}>
                {t("itemMethods:rollup.lotSize")}
              </Label>
              <Input
                id={`${id}-lot`}
                inputMode="decimal"
                value={lotSize}
                onChange={(event) => setLotSize(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {t("itemMethods:rollup.lotHint")}
              </p>
            </div>
            {rows.size > 0 && (
              <fieldset className="space-y-2">
                <legend className="mb-1 font-medium text-sm">
                  {t("itemMethods:rollup.assumedTitle", { currency })}
                </legend>
                <p className="text-muted-foreground text-xs">
                  {t("itemMethods:rollup.assumedHint")}
                </p>
                {[...rows].map(([itemId, number]) => (
                  <div
                    key={itemId}
                    className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-2"
                  >
                    <Label
                      htmlFor={`${id}-${itemId}`}
                      className="truncate font-mono text-xs"
                    >
                      {number}
                    </Label>
                    <Input
                      id={`${id}-${itemId}`}
                      inputMode="decimal"
                      placeholder={itemCosts.get(itemId)}
                      value={costs[itemId] ?? ""}
                      onChange={(event) =>
                        setCosts((current) => ({
                          ...current,
                          [itemId]: event.target.value,
                        }))
                      }
                    />
                  </div>
                ))}
              </fieldset>
            )}
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" loading={run.isPending}>
              {t("itemMethods:rollup.run")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
