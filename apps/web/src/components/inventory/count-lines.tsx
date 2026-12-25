import { compareDecimal } from "@margaya/apps";
import {
  Eraser,
  MoreHorizontal,
  Plus,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { type RefObject, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  SectionEmpty,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CompactDate } from "@/components/ui/compact-date";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  type CountLinesQuery,
  type FloorScan,
  type StockCount,
  type StockCountLine,
  scanFloorCode,
} from "@/fetchers/inventory/counts";
import {
  useRemoveCountLine,
  useUpdateCountLine,
} from "@/hooks/mutations/inventory/use-count-mutations";
import { useCountLines } from "@/hooks/queries/inventory/use-counts";
import { cn } from "@/lib/cn";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { CountEntryDialog, type CountEntryTarget } from "./count-entry-dialog";
import { inventoryErrorText, readAlreadyCounted } from "./count-errors";
import { LotNumber } from "./lot-number";
import { QuantityInput, stockItemCode } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";
import { type FloorLot, onlyMatch, ScanChoices } from "./scan-choices";
import { ScanField } from "./scan-field";

const SEARCH_DEBOUNCE_MS = 250;
type View = NonNullable<CountLinesQuery["view"]>;

/** Which places the section opens on: while reviewing, the ones that differ. */
export function defaultCountView(
  count: Pick<StockCount, "status" | "expectedVisible">,
): View {
  return count.expectedVisible &&
    (count.status === "confirmed" || count.status === "in_approval")
    ? "different"
    : "all";
}

/** Consecutive lines of one bin, as the list is sorted by bin. */
function byBin(lines: readonly StockCountLine[]) {
  const groups: {
    key: string;
    code: string | null;
    lines: StockCountLine[];
  }[] = [];
  for (const line of lines) {
    const key = line.bin?.id ?? "none";
    const last = groups.at(-1);
    if (last?.key === key) last.lines.push(line);
    else groups.push({ key, code: line.bin?.code ?? null, lines: [line] });
  }
  return groups;
}

/**
 * The places of a count: where results are typed or scanned in, and where
 * they are reviewed. What the books expect shows only when the API sends it.
 */
export function CountLines({
  workspaceId,
  count,
  editable,
  selected,
  onSelectedChange,
  search,
  onSearchChange,
  actions,
}: {
  workspaceId: string;
  count: StockCount;
  /** Results can be entered: the count is open and the person may count. */
  editable: boolean;
  /** Lines to count again; null when none can be chosen. */
  selected: ReadonlySet<string> | null;
  onSelectedChange: (ids: ReadonlySet<string>) => void;
  search: ModuleSearch;
  onSearchChange: (patch: ModuleSearch) => void;
  actions?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);
  const views: { value: View; label: string }[] = [
    { value: "all", label: t("inventory:counts.lines.viewAll") },
    { value: "uncounted", label: t("inventory:counts.lines.viewUncounted") },
    { value: "counted", label: t("inventory:counts.lines.viewCounted") },
    ...(count.expectedVisible
      ? [
          {
            value: "different" as const,
            label: t("inventory:counts.lines.viewDifferent"),
          },
        ]
      : []),
    { value: "found", label: t("inventory:counts.lines.viewFound") },
  ];
  const view =
    views.find((known) => known.value === search.view)?.value ??
    defaultCountView(count);
  const lines = useCountLines(workspaceId, count.id, {
    q: search.q,
    binId: search.binId,
    view,
  });
  const rows = lines.data?.pages.flatMap((page) => page.lines) ?? [];

  const [text, setText] = useState(search.q ?? "");
  // The address follows the typing after a pause.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the text starts the timer
  useEffect(() => {
    if (text.trim() === (search.q ?? "")) return;
    const timer = setTimeout(
      () => onSearchChange({ q: text.trim() }),
      SEARCH_DEBOUNCE_MS,
    );
    return () => clearTimeout(timer);
  }, [text]);

  // --- scanning ---------------------------------------------------------------

  const [bin, setBin] = useState<{ id: string; code: string } | null>(null);
  const [target, setTarget] = useState<CountEntryTarget | null>(null);
  const [looking, setLooking] = useState(false);
  const [choices, setChoices] = useState<{
    code: string;
    found: FloorScan;
  } | null>(null);
  /** Puts back the text of the result field a scan typed into. */
  const restore = useRef<((value: string) => void) | null>(null);
  const currentBin =
    bin && bin.id === search.binId
      ? bin
      : (rows.find((line) => line.bin?.id === search.binId)?.bin ?? null);

  const openBin = (next: FloorScan["bins"][number]) => {
    setChoices(null);
    if (next.site.id !== count.site.id) {
      toast.error(
        t("inventory:counts.lines.otherSite", {
          code: next.code,
          site: next.site.name,
        }),
      );
      return;
    }
    setBin({ id: next.id, code: next.code });
    setText("");
    onSearchChange({ binId: next.id, q: "", view: "all" });
  };
  const openItem = (item: FloorScan["items"][number]) => {
    setChoices(null);
    setTarget({ item, bin: currentBin });
  };
  const openLot = ({ item, ...lot }: FloorLot) => {
    setChoices(null);
    setTarget({ item, bin: currentBin, lot });
  };
  const onCode = async (code: string) => {
    if (looking) return;
    setLooking(true);
    setChoices(null);
    try {
      const found = await scanFloorCode(workspaceId, code);
      const match = onlyMatch(found);
      if (match?.bin) openBin(match.bin);
      else if (match?.item) openItem(match.item);
      else if (match?.lot) openLot(match.lot);
      else setChoices({ code, found });
    } catch (caught) {
      toast.error(inventoryErrorText(caught, t("inventory:scan.failed")));
    } finally {
      setLooking(false);
    }
  };

  // --- rows -------------------------------------------------------------------

  const focusNext = (from: HTMLElement) => {
    const cells = [
      ...(listRef.current?.querySelectorAll<HTMLInputElement>(
        "[data-count-cell] input",
      ) ?? []),
    ];
    const next = cells[cells.indexOf(from as HTMLInputElement) + 1];
    if (next) {
      next.focus();
      next.select();
    } else {
      from.blur();
    }
  };
  const toggle = (id: string, on: boolean) => {
    const next = new Set(selected ?? []);
    if (on) next.add(id);
    else next.delete(id);
    onSelectedChange(next);
  };
  const filtered = Boolean(search.q || search.binId || view !== "all");

  return (
    <RecordSection
      id="count-places"
      title={t("inventory:counts.lines.title")}
      actions={
        <>
          {actions}
          {editable && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTarget({ item: null, bin: currentBin })}
            >
              <Plus aria-hidden />
              {t("inventory:counts.lines.add")}
            </Button>
          )}
        </>
      }
    >
      {editable && (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3">
          <ScanField
            label={t("inventory:counts.lines.scanLabel")}
            hint={t("inventory:counts.lines.scanHint")}
            pending={looking}
            listening={!target}
            onRestore={(value) => restore.current?.(value)}
            onCode={(code) => void onCode(code)}
          />
          {choices && (
            <ScanChoices
              code={choices.code}
              found={choices.found}
              onBin={openBin}
              onItem={openItem}
              onLot={openLot}
              onClose={() => setChoices(null)}
            />
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:counts.lines.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:counts.lines.view")}
          value={view}
          options={views}
          onChange={(next) => onSearchChange({ view: next ?? "" })}
        />
        {search.binId && (
          <Button
            variant="secondary"
            size="sm"
            aria-label={t("inventory:counts.lines.clearBin")}
            onClick={() => onSearchChange({ binId: "" })}
          >
            {search.binId === "none"
              ? t("inventory:counts.noBin")
              : (currentBin?.code ?? t("inventory:counts.lines.oneBin"))}
            <X aria-hidden />
          </Button>
        )}
      </div>
      {lines.isPending ? (
        <div className="space-y-2" aria-hidden>
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : lines.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void lines.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>
          {view === "uncounted" && !search.q && !search.binId
            ? t("inventory:counts.lines.allCounted")
            : view === "different" && !search.q && !search.binId
              ? t("inventory:counts.lines.noneDifferent")
              : filtered
                ? t("inventory:counts.lines.noMatch")
                : t("inventory:counts.lines.empty")}
        </SectionEmpty>
      ) : (
        <div ref={listRef} className="rounded-lg border border-border bg-card">
          <div
            aria-hidden
            className="hidden items-center gap-3 border-border border-b px-3 py-2 text-muted-foreground text-xs md:flex"
          >
            {selected && <span className="w-4 shrink-0" />}
            <span className="min-w-0 flex-1">
              {t("inventory:counts.lines.item")}
            </span>
            {count.expectedVisible && (
              <span className={NUMBER_COLUMN}>
                {t("inventory:counts.lines.expected")}
              </span>
            )}
            <span className={cn(NUMBER_COLUMN, editable && "w-36 lg:w-36")}>
              {t("inventory:counts.lines.counted")}
            </span>
            {count.expectedVisible && (
              <span className={NUMBER_COLUMN}>
                {t("inventory:counts.lines.difference")}
              </span>
            )}
            {editable && <span className="w-8 shrink-0" />}
          </div>
          {byBin(rows).map((group) => (
            <section
              key={group.key}
              aria-label={group.code ?? t("inventory:counts.noBin")}
              className="border-border border-b last:border-b-0"
            >
              <h3 className="bg-muted/40 px-3 py-1.5 font-medium text-xs">
                {group.code ?? t("inventory:counts.noBin")}
              </h3>
              <ul className="divide-y divide-border/50">
                {group.lines.map((line) => (
                  <CountLineRow
                    key={line.id}
                    workspaceId={workspaceId}
                    count={count}
                    line={line}
                    editable={editable}
                    restore={restore}
                    onEnter={focusNext}
                    selected={selected ? selected.has(line.id) : null}
                    onSelect={(on) => toggle(line.id, on)}
                  />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {lines.hasNextPage && (
        <div className="flex justify-center py-1">
          <Button
            variant="outline"
            size="sm"
            loading={lines.isFetchingNextPage}
            onClick={() => void lines.fetchNextPage()}
          >
            {t("inventory:counts.more")}
          </Button>
        </div>
      )}
      <CountEntryDialog
        workspaceId={workspaceId}
        countId={count.id}
        siteId={count.site.id}
        target={target}
        onClose={() => setTarget(null)}
        onSaved={(result) => {
          setTarget(null);
          toast.success(
            !result
              ? t("inventory:savedOnDevice")
              : result.added
                ? t("inventory:counts.lines.savedNew")
                : t("inventory:counts.lines.saved"),
          );
        }}
      />
    </RecordSection>
  );
}

const NUMBER_COLUMN = "w-24 shrink-0 text-end tabular-nums lg:w-28";

function CountLineRow({
  workspaceId,
  count,
  line,
  editable,
  restore,
  onEnter,
  selected,
  onSelect,
}: {
  workspaceId: string;
  count: StockCount;
  line: StockCountLine;
  editable: boolean;
  restore: RefObject<((value: string) => void) | null>;
  onEnter: (from: HTMLElement) => void;
  selected: boolean | null;
  onSelect: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { item } = line;
  const { expectedVisible } = count;
  // Work goes on while people count, so a place not counted yet shows what is
  // there now: that is what its number is compared with.
  const expected =
    line.expectedQuantity ??
    (count.status === "counting" ? line.onHand : null) ??
    line.systemQuantity;
  const differs =
    line.difference !== null && compareDecimal(line.difference, "0") !== 0;
  const reviewing =
    count.status === "confirmed" || count.status === "in_approval";
  // Posting corrects by the difference, so a later move is no mistake; say so.
  const moved =
    reviewing &&
    line.onHand !== null &&
    line.expectedQuantity !== null &&
    compareDecimal(line.onHand, line.expectedQuantity) !== 0;
  const difference =
    line.difference === null
      ? "—"
      : compareDecimal(line.difference, "0") > 0
        ? `+${format(line.difference, item.unit)}`
        : format(line.difference, item.unit);
  const tone = differs ? "font-medium text-warning-foreground" : undefined;
  const name = [
    stockItemCode(item),
    line.lot?.number,
    line.bin?.code ?? t("inventory:counts.noBin"),
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <li className="flex flex-col gap-1 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-3">
        {selected !== null && (
          <Checkbox
            checked={selected}
            disabled={line.countedQuantity === null}
            aria-label={t("inventory:counts.lines.recountOne", { name })}
            onCheckedChange={(on) => onSelect(on === true)}
            className="after:absolute after:-inset-3"
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="min-w-0 break-words font-medium text-[13px] leading-[18px]">
              {item.name}
            </span>
            {line.found && (
              <Badge variant="secondary" size="sm">
                {t("inventory:counts.lines.found")}
              </Badge>
            )}
          </p>
          <MetaLine
            parts={[
              <span key="code" className="font-mono">
                {stockItemCode(item)}
              </span>,
              line.lot && (
                <LotNumber key="lot" workspaceId={workspaceId} lot={line.lot} />
              ),
              line.countedBy && line.countedAt ? (
                <span key="by">
                  {line.countedBy.name} <CompactDate value={line.countedAt} />
                </span>
              ) : null,
            ]}
          />
        </div>
        {expectedVisible && (
          <span className={cn(NUMBER_COLUMN, "hidden text-sm md:block")}>
            {expected === null ? "—" : format(expected, item.unit)}
          </span>
        )}
        {editable ? (
          <ResultCell
            workspaceId={workspaceId}
            countId={count.id}
            line={line}
            name={name}
            restore={restore}
            onEnter={onEnter}
          />
        ) : (
          <span
            className={cn(
              NUMBER_COLUMN,
              "text-sm",
              line.countedQuantity === null && "text-muted-foreground",
            )}
          >
            {line.countedQuantity === null
              ? t("inventory:counts.lines.notCounted")
              : format(line.countedQuantity, item.unit)}
          </span>
        )}
        {expectedVisible && (
          <span className={cn(NUMBER_COLUMN, "hidden text-sm md:block", tone)}>
            {difference}
          </span>
        )}
        {editable && (
          <LineMenu
            workspaceId={workspaceId}
            countId={count.id}
            line={line}
            name={name}
          />
        )}
      </div>
      {expectedVisible && (
        <p
          className={cn(
            "flex flex-wrap gap-x-3 text-muted-foreground text-xs tabular-nums md:hidden",
            selected !== null && "ps-7",
          )}
        >
          <span>
            {t("inventory:counts.lines.expected")}:{" "}
            {expected === null ? "—" : format(expected, item.unit)}
          </span>
          <span className={tone}>
            {t("inventory:counts.lines.difference")}: {difference}
          </span>
        </p>
      )}
      {moved && line.onHand !== null && (
        <p
          className={cn(
            "text-muted-foreground text-xs",
            selected !== null && "ps-7",
          )}
        >
          {t("inventory:counts.lines.movedSince", {
            quantity: format(line.onHand, item.unit),
          })}
        </p>
      )}
      {line.note && (
        <p className="flex items-start gap-1.5 whitespace-pre-line break-words text-muted-foreground text-xs">
          <StickyNote aria-hidden className="mt-0.5 size-3 shrink-0" />
          {line.note}
        </p>
      )}
    </li>
  );
}

/** One result, saved on Enter or on leaving the field. */
function ResultCell({
  workspaceId,
  countId,
  line,
  name,
  restore,
  onEnter,
}: {
  workspaceId: string;
  countId: string;
  line: StockCountLine;
  name: string;
  restore: RefObject<((value: string) => void) | null>;
  onEnter: (from: HTMLElement) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const update = useUpdateCountLine(workspaceId, countId);
  const saved = line.countedQuantity ?? "";
  const [text, setText] = useState(saved);
  const [invalid, setInvalid] = useState(false);
  const cellRef = useRef<HTMLSpanElement>(null);
  // The result the typing started from, to notice someone else's in between.
  const start = useRef(line.countedQuantity);
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) setText(saved);
  }, [saved]);

  const save = async () => {
    editing.current = false;
    if (text === (start.current ?? "")) {
      setText(saved);
      setInvalid(false);
      return;
    }
    if (text !== "" && !isQuantity(text, true)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    try {
      const result = await update.mutateAsync({
        lineId: line.id,
        quantity: text === "" ? null : text,
        previous: start.current,
      });
      if (!editing.current) setText(result.countedQuantity ?? "");
    } catch (caught) {
      const other = readAlreadyCounted(caught);
      if (!editing.current)
        setText(other ? (other.countedQuantity ?? "") : saved);
      toast.error(
        other
          ? other.countedQuantity !== null && other.countedBy
            ? t("inventory:counts.lines.changedBy", {
                name: other.countedBy.name,
                quantity: format(other.countedQuantity, line.item.unit),
              })
            : t("inventory:counts.lines.changed")
          : inventoryErrorText(caught, t("inventory:counts.entry.failed")),
      );
    }
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: focus and blur of the field inside, which bubble
    <span
      ref={cellRef}
      data-count-cell=""
      className="w-28 shrink-0 sm:w-36"
      onFocus={() => {
        if (!editing.current) start.current = line.countedQuantity;
        editing.current = true;
        restore.current = setText;
      }}
      onBlur={() => {
        if (restore.current === setText) restore.current = null;
        void save();
      }}
    >
      <QuantityInput
        value={text}
        onChange={setText}
        decimals={line.item.decimals}
        unitCode={line.item.unit}
        invalid={invalid}
        label={t("inventory:counts.lines.resultFor", { name })}
        onEnter={() => {
          const input = cellRef.current?.querySelector("input");
          if (input) onEnter(input);
        }}
      />
    </span>
  );
}

function LineMenu({
  workspaceId,
  countId,
  line,
  name,
}: {
  workspaceId: string;
  countId: string;
  line: StockCountLine;
  name: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const update = useUpdateCountLine(workspaceId, countId);
  const remove = useRemoveCountLine(workspaceId, countId);
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const onError = (caught: unknown) =>
    toast.error(inventoryErrorText(caught, t("inventory:counts.entry.failed")));
  const label = t("inventory:counts.lines.actionsFor", { name });
  return (
    <>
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
          <MenuItem
            onClick={() => {
              setNote(line.note ?? "");
              setNoting(true);
            }}
          >
            <StickyNote aria-hidden />
            {line.note
              ? t("inventory:counts.lines.editNote")
              : t("inventory:counts.lines.addNote")}
          </MenuItem>
          {line.countedQuantity !== null && (
            <MenuItem
              onClick={() =>
                update.mutate(
                  {
                    lineId: line.id,
                    quantity: null,
                    previous: line.countedQuantity,
                  },
                  { onError },
                )
              }
            >
              <Eraser aria-hidden />
              {t("inventory:counts.lines.clear")}
            </MenuItem>
          )}
          {line.found && (
            <>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                onClick={() => remove.mutate(line.id, { onError })}
              >
                <Trash2 aria-hidden />
                {t("inventory:counts.lines.remove")}
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      <Dialog open={noting} onOpenChange={setNoting}>
        <DialogContent className="sm:max-w-md">
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              update.mutate(
                { lineId: line.id, note: note.trim() || null },
                { onSuccess: () => setNoting(false), onError },
              );
            }}
          >
            <DialogHeader>
              <DialogTitle>{line.item.name}</DialogTitle>
            </DialogHeader>
            <DialogPanel className="space-y-1.5">
              <Label htmlFor={`${id}-note`}>
                {t("inventory:counts.lines.note")}
              </Label>
              <Textarea
                id={`${id}-note`}
                rows={3}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNoting(false)}
              >
                {t("inventory:counts.form.cancel")}
              </Button>
              <Button type="submit" loading={update.isPending}>
                {t("inventory:counts.form.save")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
