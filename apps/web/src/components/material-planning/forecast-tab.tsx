import {
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  TrendingUp,
  Upload,
} from "lucide-react";
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DemandSuggestionDialog } from "@/components/ai-commercial/demand-suggestion-dialog";
import { ImportMatch } from "@/components/ai-people/import-match";
import { PageActions } from "@/components/common/page-actions";
import { SitePicker } from "@/components/inventory/pickers";
import { ItemPicker } from "@/components/item-method/item-picker";
import {
  EmptyState,
  errorText,
  ListToolbar,
  LoadError,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { SiteFilter, useSearchText } from "@/components/scheduling/schedule-ui";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import type {
  DemandForecast,
  ForecastImport,
} from "@/fetchers/planning/planning";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import { useDemandForecast } from "@/hooks/queries/planning/use-planning";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { FieldProblem } from "./planning-ui";
import { readQuantity, useDay, useQuantity } from "./planning-words";

type Row = DemandForecast["rows"][number];
type Added = { item: Row["item"]; site: Row["site"] };

/** The Monday `weeks` weeks after the week of `day`. */
export function shiftWeek(day: string, weeks: number) {
  const date = new Date(`${day}T00:00:00Z`);
  const monday = date.getUTCDate() - ((date.getUTCDay() + 6) % 7);
  date.setUTCDate(monday + weeks * 7);
  return date.toISOString().slice(0, 10);
}

/** Expected demand: a weekly grid per item and site, typed in or imported. */
export function ForecastTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const [q, setQ] = useSearchText(search.q, (value) =>
    onSearchChange({ q: value }),
  );
  const forecast = useDemandForecast(workspaceId, {
    siteId: search.siteId,
    from: search.from,
    weeks: "12",
    q: search.q,
  });
  const mayEdit = useWorkspacePermission().canUpdatePlanning();
  const { saveForecast, clearForecast } = usePlanningMutations(workspaceId);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [clearing, setClearing] = useState<Added | null>(null);
  const [suggesting, setSuggesting] = useState<Added | null>(null);
  const [added, setAdded] = useState<Added[]>([]);
  const day = useDay();
  const first = forecast.data?.weeks[0]?.week;

  const rows: Row[] = forecast.data
    ? [
        ...forecast.data.rows,
        ...added
          .filter(
            (one) =>
              !forecast.data.rows.some(
                (row) =>
                  row.item.id === one.item.id && row.site.id === one.site.id,
              ),
          )
          .map((one) => ({
            ...one,
            cells: forecast.data.weeks.map(({ week }) => ({
              week,
              quantity: null,
              consumed: null,
            })),
          })),
      ]
    : [];

  const save = (row: Row, week: string, quantity: string) =>
    saveForecast.mutate(
      {
        itemId: row.item.id,
        siteId: row.site.id,
        cells: [{ week, quantity: quantity || "0" }],
      },
      {
        onError: (error) =>
          toast.error(errorText(error, t("planning:forecast.saveFailed"))),
      },
    );

  const unlist = (row: Added) =>
    setAdded((list) =>
      list.filter(
        (one) => !(one.item.id === row.item.id && one.site.id === row.site.id),
      ),
    );
  const clear = (row: Added) =>
    clearForecast.mutate(
      { itemId: row.item.id, siteId: row.site.id },
      {
        onSuccess: () => {
          unlist(row);
          setClearing(null);
        },
        onError: (error) =>
          toast.error(errorText(error, t("planning:forecast.saveFailed"))),
      },
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {mayEdit && (
        <PageActions>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setImporting(true)}
          >
            <Upload aria-hidden />
            {t("planning:forecast.import")}
          </Button>
          <Button
            size="sm"
            data-tip="page.primary"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden />
            {t("planning:forecast.add")}
          </Button>
        </PageActions>
      )}
      <ListToolbar
        trailing={
          first ? (
            <div className="flex items-center gap-1">
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("planning:forecast.earlier")}
                onClick={() => onSearchChange({ from: shiftWeek(first, -4) })}
              >
                <ChevronLeft aria-hidden />
              </Button>
              <Button
                size="xs"
                variant="ghost"
                onClick={() => onSearchChange({ from: "" })}
              >
                {t("planning:forecast.thisWeek")}
              </Button>
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label={t("planning:forecast.later")}
                onClick={() => onSearchChange({ from: shiftWeek(first, 4) })}
              >
                <ChevronRight aria-hidden />
              </Button>
            </div>
          ) : undefined
        }
      >
        <ToolbarSearch
          value={q}
          onChange={setQ}
          label={t("planning:worklist.search")}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      {forecast.isPending ? (
        <RowsSkeleton />
      ) : forecast.isError ? (
        <LoadError onRetry={() => void forecast.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<CalendarClock aria-hidden />}
          title={t("planning:forecast.emptyTitle")}
          description={t("planning:forecast.emptyDescription")}
          action={
            mayEdit ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                {t("planning:forecast.add")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
            <caption className="sr-only">{t("planning:tabs.forecast")}</caption>
            <thead className="sticky top-0 z-20 bg-background">
              <tr>
                <th
                  scope="col"
                  className="sticky left-0 z-30 min-w-44 max-w-56 border-border/60 border-b bg-background px-3 py-2 text-left font-medium sm:px-4"
                >
                  {t("planning:grids.item")}
                </th>
                {forecast.data.weeks.map((week) => (
                  <th
                    key={week.week}
                    scope="col"
                    className="min-w-20 border-border/60 border-b px-2 py-2 text-right font-medium"
                  >
                    <span className="block">
                      {t("planning:grids.week", { number: week.number })}
                    </span>
                    <span className="block font-normal text-muted-foreground">
                      {day(week.week)}
                    </span>
                  </th>
                ))}
                {mayEdit && <th className="w-8 border-border/60 border-b" />}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={`${row.item.id}|${row.site.id}`}>
                  <th
                    scope="row"
                    className="sticky left-0 z-10 min-w-44 max-w-56 border-border/40 border-b bg-background px-3 py-1.5 text-left align-top font-normal sm:px-4"
                  >
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {row.item.number}
                    </span>
                    <span className="block truncate font-medium text-[13px]">
                      {row.item.name}
                    </span>
                    <span className="block text-muted-foreground">
                      {row.site.name} · {row.item.unit}
                    </span>
                  </th>
                  {row.cells.map((cell) => (
                    <td
                      key={cell.week}
                      className="border-border/40 border-b px-1 py-1 align-top"
                    >
                      <ForecastCell
                        label={t("planning:forecast.cellLabel", {
                          item: row.item.number,
                          week: cell.week,
                        })}
                        value={cell.quantity}
                        consumed={cell.consumed}
                        disabled={!mayEdit}
                        onSave={(next) => save(row, cell.week, next)}
                      />
                    </td>
                  ))}
                  {mayEdit && (
                    <td className="whitespace-nowrap border-border/40 border-b px-1 align-middle">
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t("ai:commercial.demand.suggest", {
                          item: row.item.number,
                        })}
                        title={t("ai:commercial.demand.suggest", {
                          item: row.item.number,
                        })}
                        onClick={() =>
                          setSuggesting({ item: row.item, site: row.site })
                        }
                      >
                        <TrendingUp aria-hidden />
                      </Button>
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={t("planning:forecast.clear", {
                          item: row.item.number,
                        })}
                        title={t("planning:forecast.clear", {
                          item: row.item.number,
                        })}
                        onClick={() =>
                          // A row just added has nothing saved to lose.
                          forecast.data?.rows.includes(row)
                            ? setClearing({ item: row.item, site: row.site })
                            : unlist(row)
                        }
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-3 py-2 text-muted-foreground text-xs sm:px-4">
            {t("planning:forecast.consumedHint")}
          </p>
        </div>
      )}
      {adding && (
        <AddForecastDialog
          workspaceId={workspaceId}
          onClose={() => setAdding(false)}
          onAdd={(one) => {
            setAdded((list) => [...list, one]);
            setAdding(false);
          }}
        />
      )}
      {suggesting && (
        <DemandSuggestionDialog
          workspaceId={workspaceId}
          item={suggesting.item}
          site={suggesting.site}
          from={first}
          weeks={12}
          onClose={() => setSuggesting(null)}
        />
      )}
      {importing && (
        <ImportDialog
          workspaceId={workspaceId}
          onClose={() => setImporting(false)}
        />
      )}
      <AlertDialog
        open={clearing !== null}
        onOpenChange={(next) => {
          if (!next) setClearing(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("planning:forecast.clearTitle", {
                item: clearing?.item.number ?? "",
              })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("planning:forecast.clearDescription", {
                site: clearing?.site.name ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <Button
              variant="destructive"
              loading={clearForecast.isPending}
              onClick={() => clearing && clear(clearing)}
            >
              {t("planning:forecast.clearConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** One week: saved when it loses focus; what sales orders used up shows under it. */
export function ForecastCell({
  label,
  value,
  consumed,
  disabled,
  onSave,
}: {
  label: string;
  value: string | null;
  consumed: string | null;
  disabled: boolean;
  onSave: (value: string) => void;
}) {
  const { t } = useTranslation();
  const quantity = useQuantity();
  const [text, setText] = useState(value ?? "");
  const [shown, setShown] = useState(value);
  const [left, setLeft] = useState(false);
  if (shown !== value) {
    setShown(value);
    setText(value ?? "");
  }
  const next = text === "" ? "" : readQuantity(text);
  return (
    <div className="flex flex-col items-end gap-0.5">
      <input
        aria-label={label}
        aria-invalid={next === null || undefined}
        inputMode="decimal"
        disabled={disabled}
        value={text}
        onChange={(event) => {
          setLeft(false);
          setText(event.target.value.trim());
        }}
        onBlur={() => {
          setLeft(true);
          if (next === null || next === (value ?? "")) return;
          onSave(next);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        className="h-7 w-20 rounded-md border border-input bg-background px-1.5 text-right text-xs tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:border-transparent disabled:bg-transparent aria-invalid:border-destructive"
      />
      {left && next === null && (
        <div className="max-w-24 text-right">
          <FieldProblem>{t("planning:common.quantityProblem")}</FieldProblem>
        </div>
      )}
      {consumed !== null && Number(consumed) > 0 && (
        <span className="text-[11px] text-muted-foreground tabular-nums">
          {t("planning:forecast.consumed", { quantity: quantity(consumed) })}
        </span>
      )}
    </div>
  );
}

function AddForecastDialog({
  workspaceId,
  onClose,
  onAdd,
}: {
  workspaceId: string;
  onClose: () => void;
  onAdd: (row: Added) => void;
}) {
  const { t } = useTranslation();
  const [item, setItem] = useState<ItemPickerItem | null>(null);
  const [siteId, setSiteId] = useState<string | null>(null);
  const { data: sites } = useSites(workspaceId);
  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("planning:forecast.addTitle")}
      description={t("planning:forecast.addDescription")}
      submitLabel={t("planning:forecast.addSubmit")}
      pending={false}
      submitDisabled={!item || !siteId}
      error={null}
      className="sm:max-w-md"
      onSubmit={() => {
        if (!item || !siteId) return;
        onAdd({
          item: {
            id: item.id,
            number: item.number,
            revision: item.revision,
            name: item.name,
            unit: item.unit.code,
          },
          site: {
            id: siteId,
            name: sites?.find((one) => one.id === siteId)?.name ?? "",
          },
        });
      }}
    >
      <FormField id="forecast-item" label={t("planning:forecast.item")}>
        <ItemPicker
          workspaceId={workspaceId}
          kinds={["part", "material", "consumable", "tool"]}
          value={item}
          onChange={setItem}
          label={t("planning:forecast.item")}
        />
      </FormField>
      <FormField id="forecast-site" label={t("planning:forecast.site")}>
        <SitePicker
          id="forecast-site"
          workspaceId={workspaceId}
          value={siteId}
          onChange={setSiteId}
        />
      </FormField>
    </FormDialog>
  );
}

export function ImportDialog({
  workspaceId,
  onClose,
}: {
  workspaceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { importForecast } = usePlanningMutations(workspaceId);
  const [csv, setCsv] = useState<string | null>(null);
  const [fileName, setFileName] = useState("");
  const [result, setResult] = useState<ForecastImport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const problem = ({ code, value }: ForecastImport["problems"][number]) =>
    ({
      item_unknown: t("planning:forecast.problemItem"),
      site_unknown: t("planning:forecast.problemSite"),
      week_invalid: t("planning:forecast.problemWeek"),
      // "1,000" could mean thousands or decimals: say how to write it.
      quantity_invalid: /,\d{3}$/.test(value)
        ? t("planning:forecast.problemThousands")
        : t("planning:forecast.problemQuantity"),
    })[code];
  return (
    <FormDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("planning:forecast.importTitle")}
      description={t("planning:forecast.importDescription")}
      submitLabel={t("planning:forecast.importSubmit")}
      pending={importForecast.isPending}
      submitDisabled={!csv}
      error={error}
      className="sm:max-w-lg"
      onSubmit={() => {
        if (!csv) return;
        setError(null);
        importForecast.mutate(csv, {
          onSuccess: (answer) => {
            setResult(answer);
            if (answer.problems.length === 0) {
              toast.success(
                t("planning:forecast.imported", { count: answer.imported }),
              );
              onClose();
            }
          },
          onError: (caught) =>
            setError(errorText(caught, t("planning:forecast.importFailed"))),
        });
      }}
    >
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        className="sr-only"
        aria-label={t("planning:forecast.chooseFile")}
        onChange={async (event) => {
          const file = event.target.files?.[0];
          // So that the same name, corrected, counts as a new choice.
          event.target.value = "";
          setResult(null);
          if (!file) return;
          setFileName(file.name);
          setCsv(await file.text());
        }}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => input.current?.click()}
        >
          <Upload aria-hidden />
          {t("planning:forecast.chooseFile")}
        </Button>
        {fileName && (
          <span className="truncate text-muted-foreground text-xs">
            {fileName}
          </span>
        )}
      </div>
      <ImportMatch
        kind="demand_forecast"
        csv={csv ?? ""}
        onApply={(next) => {
          setCsv(next);
          setResult(null);
          setError(null);
        }}
      />
      {result && result.problems.length > 0 && (
        <div role="alert" className="space-y-1">
          <p className="text-destructive-foreground text-sm">
            {t("planning:forecast.problems", { count: result.problems.length })}
          </p>
          <ul className="max-h-40 overflow-auto text-xs">
            {result.problems.map((one) => (
              <li key={`${one.line}-${one.code}`}>
                {t("planning:forecast.problemLine", {
                  line: one.line,
                  problem: problem(one),
                  value: one.value,
                })}
              </li>
            ))}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}
