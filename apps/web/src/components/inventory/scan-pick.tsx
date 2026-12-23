import { ClipboardList, MapPin, Package, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { Button } from "@/components/ui/button";
import type { FloorBin, FloorItem } from "@/fetchers/inventory/counts";
import type {
  StockDocument,
  StockDocumentLine,
} from "@/fetchers/inventory/documents";
import {
  usePickingList,
  usePickLineOrQueue,
} from "@/hooks/queries/inventory/use-floor-picking";
import { usePickingLists } from "@/hooks/queries/inventory/use-picking";
import { inventoryErrorText, useSubmissionKey } from "./count-errors";
import { useCountProblemText } from "./count-problems";
import { stockItemCode } from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";
import { QuantityPad } from "./quantity-pad";
import { type FloorLot, PickRow } from "./scan-choices";
import {
  FloorEmpty,
  FloorPending,
  FloorScanField,
  FloorSection,
  type Notice,
  NoticeBar,
  PRIMARY_BUTTON,
} from "./scan-floor";

type Who = "me" | "all";
type Result = "picked" | "short" | "no_stock";

/** Picking on the floor: an open list, then line by line, scanned or tapped. */
export function ScanPick({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const [who, setWho] = useState<Who>("me");
  const [listId, setListId] = useState<string | null>(null);
  const lists = usePickingLists(workspaceId, {
    state: "open",
    ...(who === "me" ? { assignee: "me" } : {}),
  });

  if (listId) {
    return (
      <Picking
        key={listId}
        workspaceId={workspaceId}
        documentId={listId}
        onChange={() => setListId(null)}
      />
    );
  }
  const open = lists.data?.lists ?? [];
  return (
    <div className="flex flex-col gap-4">
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="sr-only">
          {t("inventory:picking.filterAssignee")}
        </legend>
        {(["me", "all"] as const).map((option) => (
          <Button
            key={option}
            variant={who === option ? "default" : "outline"}
            aria-pressed={who === option}
            className="h-12 sm:h-12"
            onClick={() => setWho(option)}
          >
            {option === "me"
              ? t("inventory:picking.mine")
              : t("inventory:picking.everyone")}
          </Button>
        ))}
      </fieldset>
      {!lists.data ? (
        <FloorPending query={lists} />
      ) : open.length === 0 ? (
        <FloorEmpty>
          {who === "me"
            ? t("inventory:scan.pick.noneMine")
            : t("inventory:scan.pick.none")}
        </FloorEmpty>
      ) : (
        <FloorSection title={t("inventory:scan.pick.choose")}>
          <ul className="flex flex-col gap-2">
            {open.map((list) => (
              <li key={list.id}>
                <PickRow
                  floor
                  icon={<ClipboardList aria-hidden />}
                  title={list.number}
                  detail={[
                    list.site.name,
                    list.workOrder
                      ? t("inventory:picking.forOrder", {
                          number: list.workOrder.number,
                        })
                      : list.task?.title,
                    list.assignee
                      ? t("inventory:picking.pickedBy", {
                          name: list.assignee.name,
                        })
                      : t("inventory:picking.unassigned"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={t("inventory:picking.progress", {
                    done: list.lines - list.toPick,
                    count: list.lines,
                  })}
                  onClick={() => setListId(list.id)}
                />
              </li>
            ))}
          </ul>
        </FloorSection>
      )}
    </div>
  );
}

const isOpen = (document: StockDocument) =>
  document.status === "draft" || document.status === "in_transit";

/** Lines in the order a picker walks them: by location, then item. */
function walkOrder(a: StockDocumentLine, b: StockDocumentLine) {
  const place = (a.fromBin?.code ?? "").localeCompare(b.fromBin?.code ?? "");
  return place || (a.item?.number ?? "").localeCompare(b.item?.number ?? "");
}

function Picking({
  workspaceId,
  documentId,
  onChange,
}: {
  workspaceId: string;
  documentId: string;
  onChange: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const query = usePickingList(workspaceId, documentId);
  const [lineId, setLineId] = useState<string | null>(null);
  const [bin, setBin] = useState<FloorBin | null>(null);
  const [lot, setLot] = useState<FloorLot | null>(null);
  // Lines saved on this device while offline: off the list until they send.
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);

  if (!query.data) return <FloorPending query={query} />;
  const document = query.data;
  const lines = document.lines
    .filter((line) => line.pickState !== null && line.item)
    .sort(walkOrder);
  const toPick = lines.filter(
    (line) => line.pickState === "to_pick" && !waiting.has(line.id),
  );
  const line = toPick.find((known) => known.id === lineId) ?? null;
  const open = isOpen(document);
  const done = lines.length - toPick.length;

  const openLine = (next: StockDocumentLine, scanned: FloorLot | null) => {
    setNotice(null);
    setLot(scanned);
    setLineId(next.id);
  };
  const onBin = (scanned: FloorBin) => {
    if (document.site && scanned.site.id !== document.site.id) {
      setNotice({
        tone: "error",
        text: t("inventory:scan.pick.otherSite", {
          code: scanned.code,
          site: scanned.site.name,
        }),
      });
      return;
    }
    setBin(scanned);
    const here = toPick.filter((known) => known.fromBin?.id === scanned.id);
    setNotice(
      here.length || line
        ? null
        : {
            tone: "error",
            text: t("inventory:scan.pick.nothingHere", { code: scanned.code }),
          },
    );
    if (!line && here.length === 1) openLine(here[0], null);
  };
  const onItem = (item: FloorItem, scanned: FloorLot | null = null) => {
    const matches = toPick.filter((known) => known.item?.id === item.id);
    const match =
      matches.find((known) => bin && known.fromBin?.id === bin.id) ??
      matches[0];
    if (!match) {
      setNotice({
        tone: "error",
        text: t("inventory:scan.pick.notOnList", { item: item.name }),
      });
      return;
    }
    openLine(match, scanned);
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card p-4">
        <div className="min-w-0 flex-1">
          <p className="break-words font-semibold text-base leading-snug">
            {document.number}
          </p>
          <p className="text-muted-foreground text-sm tabular-nums">
            {t("inventory:picking.progress", {
              done,
              count: lines.length,
            })}
          </p>
        </div>
        <Button
          variant="outline"
          className="h-14 shrink-0 sm:h-14"
          onClick={onChange}
        >
          {t("inventory:scan.count.change")}
        </Button>
      </div>

      {open && toPick.length > 0 && (
        <FloorScanField
          workspaceId={workspaceId}
          label={
            line
              ? t("inventory:scan.pick.scanOther")
              : t("inventory:scan.pick.scan")
          }
          hint={
            bin ? t("inventory:scan.pick.at", { code: bin.code }) : undefined
          }
          onBin={onBin}
          onItem={(item) => onItem(item)}
          onLot={(scanned) => onItem(scanned.item, scanned)}
          onNotice={setNotice}
        />
      )}
      <NoticeBar notice={notice} />

      {line ? (
        <PickLine
          key={`${line.id}:${lot?.id ?? ""}:${bin?.id ?? ""}`}
          workspaceId={workspaceId}
          document={document}
          line={line}
          bin={bin}
          lot={lot}
          onClose={() => setLineId(null)}
          onSaved={(saved) => {
            setLineId(null);
            setLot(null);
            if (saved.queued) {
              setWaiting((known) => new Set(known).add(line.id));
            }
            setNotice({ tone: "success", text: saved.text });
          }}
          onError={(text) => setNotice({ tone: "error", text })}
        />
      ) : !open ? (
        <FloorEmpty>
          {document.status === "posted"
            ? t("inventory:scan.pick.finished", { number: document.number })
            : t("inventory:scan.pick.closed", { number: document.number })}
        </FloorEmpty>
      ) : toPick.length === 0 ? (
        <FloorEmpty>{t("inventory:scan.pick.allMarked")}</FloorEmpty>
      ) : (
        <FloorSection title={t("inventory:picking.columns.toPick")}>
          <ul className="flex flex-col gap-2">
            {toPick.map((known) => (
              <li key={known.id}>
                <PickRow
                  floor
                  icon={
                    known.fromBin && known.fromBin.id === bin?.id ? (
                      <MapPin aria-hidden />
                    ) : (
                      <Package aria-hidden />
                    )
                  }
                  title={known.item?.name}
                  detail={[
                    known.item ? stockItemCode(known.item) : null,
                    known.fromBin?.code ?? t("inventory:counts.noBin"),
                    ...(known.lots ?? []).map((entry) => entry.number),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={format(known.quantity, known.item?.unit ?? "")}
                  onClick={() => openLine(known, null)}
                />
              </li>
            ))}
          </ul>
        </FloorSection>
      )}
    </div>
  );
}

function PickLine({
  workspaceId,
  document,
  line,
  bin,
  lot,
  onClose,
  onSaved,
  onError,
}: {
  workspaceId: string;
  document: StockDocument;
  line: StockDocumentLine;
  /** The location scanned last; where the stock was really taken from. */
  bin: FloorBin | null;
  /** The batch or serial number scanned for this line. */
  lot: FloorLot | null;
  onClose: () => void;
  onSaved: (saved: { queued: boolean; text: string }) => void;
  onError: (text: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const problemText = useCountProblemText();
  const pick = usePickLineOrQueue(workspaceId, document.id);
  const preflight = usePreflight();
  const submission = useSubmissionKey();
  const [short, setShort] = useState(false);
  const [quantity, setQuantity] = useState("");
  const item = line.item;
  if (!item) return null;

  const elsewhere = bin && bin.id !== line.fromBin?.id ? bin : null;
  // A scanned number the line doesn't name already replaces its lots.
  const otherLot =
    lot && !(line.lots ?? []).some((entry) => entry.lot?.id === lot.id)
      ? lot
      : null;
  const shortValid = isQuantity(quantity, true);

  const send = (result: Result) => {
    const taken = result === "short" ? quantity : line.quantity;
    const what = {
      lineId: line.id,
      result,
      ...(result === "short" ? { quantity } : {}),
      ...(result !== "no_stock" && elsewhere
        ? { fromBinId: elsewhere.id }
        : {}),
      ...(result !== "no_stock" && otherLot
        ? { lots: [{ lotId: otherLot.id, quantity: taken }] }
        : {}),
    };
    const idempotencyKey = submission.keyFor(JSON.stringify(what));
    const words = {
      item: item.name,
      number: document.number,
      result: {
        picked: t("inventory:picking.state.picked"),
        short: t("inventory:picking.state.short"),
        no_stock: t("inventory:picking.state.no_stock"),
      }[result],
    };
    preflight
      .run(async (acknowledgedWarnings) => {
        const sent = await pick.mutateAsync({
          ...what,
          acknowledgedWarnings,
          idempotencyKey,
          summary: t("inventory:scan.pick.summary", words),
        });
        submission.settle();
        navigator.vibrate?.(60);
        const text = t("inventory:scan.pick.done", words);
        onSaved({
          queued: sent.queued,
          text: sent.queued
            ? `${text} ${t("inventory:savedOnDevice")}`
            : sent.data.status === "posted"
              ? `${text} ${t("inventory:scan.pick.finished", { number: document.number })}`
              : text,
        });
        return sent;
      })
      .catch((caught: unknown) => {
        submission.settle(caught);
        onError(inventoryErrorText(caught, t("inventory:picking.lineFailed")));
      });
  };

  return (
    <FloorSection
      title={item.name}
      detail={[stockItemCode(item), document.number].join(" · ")}
    >
      <div className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
        <div className="flex items-start gap-3">
          <dl className="grid min-w-0 flex-1 grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-base">
            <dt className="text-muted-foreground">
              {t("inventory:scan.pick.take")}
            </dt>
            <dd className="font-semibold tabular-nums">
              {format(line.quantity, item.unit)}
            </dd>
            <dt className="text-muted-foreground">
              {t("inventory:scan.pick.from")}
            </dt>
            <dd className="break-words">
              {line.fromBin?.code ?? t("inventory:counts.noBin")}
            </dd>
            {line.toBin && (
              <>
                <dt className="text-muted-foreground">
                  {t("inventory:scan.pick.to")}
                </dt>
                <dd className="break-words">{line.toBin.code}</dd>
              </>
            )}
            {(line.lots ?? []).length > 0 && !otherLot && (
              <>
                <dt className="text-muted-foreground">
                  {t("inventory:scan.pick.lots")}
                </dt>
                <dd className="break-words">
                  {(line.lots ?? []).map((entry) => entry.number).join(", ")}
                </dd>
              </>
            )}
          </dl>
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label={t("inventory:scan.pick.closeLine")}
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </div>
        {elsewhere && (
          <p className="text-sm">
            {t("inventory:scan.pick.takenFrom", { code: elsewhere.code })}
          </p>
        )}
        {otherLot && (
          <p className="text-sm">
            {t("inventory:scan.pick.takenLot", { number: otherLot.number })}
          </p>
        )}
        {short ? (
          <>
            <QuantityPad
              id={`${id}-found`}
              label={t("inventory:scan.pick.found")}
              value={quantity}
              onChange={setQuantity}
              decimals={item.decimals}
              unit={item.unit}
            />
            <Button
              className={PRIMARY_BUTTON}
              disabled={!shortValid}
              loading={preflight.pending}
              onClick={() => send("short")}
            >
              {t("inventory:scan.pick.saveShort")}
            </Button>
            <Button
              variant="outline"
              className={PRIMARY_BUTTON}
              onClick={() => setShort(false)}
            >
              {t("inventory:scan.pick.back")}
            </Button>
          </>
        ) : (
          <>
            <Button
              className={PRIMARY_BUTTON}
              loading={preflight.pending}
              onClick={() => send("picked")}
            >
              {t("inventory:scan.pick.pickedAll", {
                quantity: format(line.quantity, item.unit),
              })}
            </Button>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="outline"
                className="h-14 sm:h-14"
                disabled={preflight.pending}
                onClick={() => {
                  setQuantity("");
                  setShort(true);
                }}
              >
                {t("inventory:scan.pick.short")}
              </Button>
              <Button
                variant="outline"
                className="h-14 sm:h-14"
                disabled={preflight.pending}
                onClick={() => send("no_stock")}
              >
                {t("inventory:scan.pick.noneHere")}
              </Button>
            </div>
          </>
        )}
      </div>
      <PreflightDialog {...preflight.dialogProps} describe={problemText} />
    </FloorSection>
  );
}
