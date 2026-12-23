import { useNavigate } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Skeleton } from "@/components/ui/skeleton";
import type { StockItemOption } from "@/fetchers/inventory/stock";
import { useCreateDocument } from "@/hooks/mutations/inventory/use-document-mutations";
import { useLocationContents } from "@/hooks/queries/inventory/use-stock";
import { useStockBinOptions } from "@/hooks/queries/inventory/use-stock-options";
import { useSites } from "@/hooks/queries/site/use-sites";
import { cn } from "@/lib/cn";
import { inventoryErrorText, useSubmissionKey } from "./count-errors";
import { FormField } from "./document-fields";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
  StockItemPicker,
} from "./pickers";
import { isQuantity, useFormatQuantity } from "./quantity";

// A transfer put together by browsing: what one location holds, or where
// one item is, added to a list that all goes to one location.

type Pick = {
  key: string;
  itemId: string;
  itemLabel: string;
  unitCode: string;
  fromBinId: string;
  fromBinCode: string;
  lot: { id: string; number: string } | null;
  onHand: string;
  quantity: string;
};

const MAX_LINES = 200;

const keyOf = (fromBinId: string, itemId: string, lotId: string | null) =>
  `${fromBinId}:${itemId}:${lotId ?? ""}`;

export function TransferBuilderDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const navigate = useNavigate();
  const create = useCreateDocument(workspaceId);
  const submission = useSubmissionKey();
  const sites = useSites(workspaceId);
  const [chosenSite, setSiteId] = useState<string | null>(null);
  const [toBinId, setToBinId] = useState<string | null>(null);
  const [mode, setMode] = useState<"bin" | "item">("bin");
  const [picks, setPicks] = useState<Pick[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSiteId(null);
      setToBinId(null);
      setMode("bin");
      setPicks([]);
      setError(null);
      submission.settle();
    }
  }

  // With one site there is nothing to choose.
  const siteId =
    chosenSite ??
    (sites.data?.length === 1 ? (sites.data[0]?.id ?? null) : null);
  const add = (pick: Omit<Pick, "key" | "quantity">) =>
    setPicks((current) => {
      const key = keyOf(pick.fromBinId, pick.itemId, pick.lot?.id ?? null);
      if (current.some((row) => row.key === key) || current.length >= MAX_LINES)
        return current;
      return [...current, { ...pick, key, quantity: pick.onHand }];
    });
  const picked = new Set(picks.map((row) => row.key));
  const sending = picks.filter((row) => row.fromBinId !== toBinId);
  const wrong = picks.some((row) => !isQuantity(row.quantity));
  const ready = Boolean(siteId && toBinId) && sending.length > 0 && !wrong;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || !siteId || !toBinId) return;
    setError(null);
    const lines = sending.map((row) => ({
      itemId: row.itemId,
      quantity: row.quantity,
      fromBinId: row.fromBinId,
      toBinId,
      ...(row.lot
        ? { lots: [{ lotId: row.lot.id, quantity: row.quantity }] }
        : {}),
    }));
    try {
      const document = await create.mutateAsync({
        kind: "transfer",
        siteId,
        lines,
        idempotencyKey: submission.keyFor(JSON.stringify(lines)),
      });
      onOpenChange(false);
      void navigate({
        to: "/dashboard/workspace/$workspaceId/inventory/documents/$documentId",
        params: { workspaceId, documentId: document.id },
      });
    } catch (caught) {
      submission.settle(caught);
      setError(
        inventoryErrorText(caught, t("inventory:documents.toast.failed")),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("inventory:builder.title")}</DialogTitle>
            <DialogDescription>
              {t("inventory:builder.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={`${base}-site`}
                label={t("inventory:builder.site")}
              >
                <SitePicker
                  id={`${base}-site`}
                  workspaceId={workspaceId}
                  value={siteId}
                  onChange={(next) => {
                    // Locations belong to one site.
                    setSiteId(next);
                    setToBinId(null);
                    setPicks([]);
                  }}
                />
              </FormField>
              <FormField
                id={`${base}-to`}
                label={t("inventory:builder.sendAllTo")}
              >
                <BinPicker
                  id={`${base}-to`}
                  workspaceId={workspaceId}
                  siteId={siteId}
                  value={toBinId}
                  onChange={(binId) => setToBinId(binId)}
                />
              </FormField>
            </div>

            {siteId && (
              <section className="space-y-3 rounded-lg border border-border p-3">
                <div
                  role="radiogroup"
                  aria-label={t("inventory:builder.browse")}
                  className="flex flex-wrap gap-1.5"
                >
                  {(["bin", "item"] as const).map((value) => (
                    <Button
                      key={value}
                      type="button"
                      size="sm"
                      role="radio"
                      aria-checked={mode === value}
                      variant={mode === value ? "secondary" : "ghost"}
                      onClick={() => setMode(value)}
                    >
                      {value === "bin"
                        ? t("inventory:builder.byLocation")
                        : t("inventory:builder.byItem")}
                    </Button>
                  ))}
                </div>
                {mode === "bin" ? (
                  <BrowseBin
                    workspaceId={workspaceId}
                    siteId={siteId}
                    picked={picked}
                    onAdd={add}
                  />
                ) : (
                  <BrowseItem
                    workspaceId={workspaceId}
                    siteId={siteId}
                    picked={picked}
                    onAdd={add}
                  />
                )}
              </section>
            )}

            <section aria-labelledby={`${base}-list`} className="space-y-2">
              <h3 id={`${base}-list`} className="font-medium text-sm">
                {t("inventory:builder.list", { count: picks.length })}
              </h3>
              {picks.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("inventory:builder.empty")}
                </p>
              ) : (
                <ul className="divide-y divide-border/60 rounded-md border border-border">
                  {picks.map((row) => (
                    <li
                      key={row.key}
                      className="grid gap-2 px-3 py-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto] sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-medium text-sm">
                          {row.itemLabel}
                        </p>
                        <p
                          className={cn(
                            "text-xs",
                            row.fromBinId === toBinId
                              ? "text-destructive-foreground"
                              : "text-muted-foreground",
                          )}
                        >
                          {row.fromBinId === toBinId
                            ? t("inventory:builder.sameBin")
                            : t("inventory:builder.from", {
                                bin: row.fromBinCode,
                              })}
                          {row.lot ? ` · ${row.lot.number}` : ""}
                        </p>
                      </div>
                      <QuantityInput
                        label={t("inventory:builder.quantityOf", {
                          item: row.itemLabel,
                        })}
                        value={row.quantity}
                        unitCode={row.unitCode}
                        invalid={!isQuantity(row.quantity)}
                        onChange={(quantity) =>
                          setPicks((current) =>
                            current.map((other) =>
                              other.key === row.key
                                ? { ...other, quantity }
                                : other,
                            ),
                          )
                        }
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="justify-self-end"
                        aria-label={t("inventory:builder.remove", {
                          item: row.itemLabel,
                        })}
                        onClick={() =>
                          setPicks((current) =>
                            current.filter((other) => other.key !== row.key),
                          )
                        }
                      >
                        <X aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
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
              {t("inventory:documents.cancel")}
            </Button>
            <Button type="submit" disabled={!ready} loading={create.isPending}>
              {t("inventory:builder.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type BrowseProps = {
  workspaceId: string;
  siteId: string;
  picked: ReadonlySet<string>;
  onAdd: (pick: Omit<Pick, "key" | "quantity">) => void;
};

const label = (item: { number: string; revision: string; name: string }) =>
  `${item.number}${item.revision ? ` ${item.revision}` : ""} · ${item.name}`;

/** What one location holds; each row adds itself to the list. */
function BrowseBin({ workspaceId, siteId, picked, onAdd }: BrowseProps) {
  const { t } = useTranslation();
  const base = useId();
  const formatQuantity = useFormatQuantity();
  const [binId, setBinId] = useState<string | null>(null);
  const contents = useLocationContents(
    workspaceId,
    binId ?? "",
    Boolean(binId),
  );
  const rows = (
    contents.data?.pages.flatMap((page) => page.stock) ?? []
  ).filter((row) => Number(row.onHand) > 0);
  return (
    <div className="space-y-3">
      <FormField id={`${base}-bin`} label={t("inventory:builder.location")}>
        <BinPicker
          id={`${base}-bin`}
          workspaceId={workspaceId}
          siteId={siteId}
          value={binId}
          onChange={(next) => setBinId(next)}
        />
      </FormField>
      {binId &&
        (contents.isPending ? (
          <Skeleton className="h-16 w-full rounded-md" />
        ) : contents.isError ? (
          <p role="alert" className="text-destructive-foreground text-sm">
            {t("inventory:builder.loadFailed")}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("inventory:builder.binEmpty")}
          </p>
        ) : (
          <>
            {rows.length > 1 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  for (const row of rows) {
                    onAdd({
                      itemId: row.item.id,
                      itemLabel: label(row.item),
                      unitCode: row.item.unitCode,
                      fromBinId: row.bin.id,
                      fromBinCode: row.bin.code,
                      lot: row.lot && {
                        id: row.lot.id,
                        number: row.lot.number,
                      },
                      onHand: row.onHand,
                    });
                  }
                }}
              >
                <Plus aria-hidden />
                {t("inventory:builder.addAll")}
              </Button>
            )}
            <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
              {rows.map((row) => {
                const key = keyOf(row.bin.id, row.item.id, row.lot?.id ?? null);
                return (
                  <BrowseRow
                    key={key}
                    title={label(row.item)}
                    detail={[
                      formatQuantity(row.onHand, row.item.unitCode),
                      row.lot?.number,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    added={picked.has(key)}
                    onAdd={() =>
                      onAdd({
                        itemId: row.item.id,
                        itemLabel: label(row.item),
                        unitCode: row.item.unitCode,
                        fromBinId: row.bin.id,
                        fromBinCode: row.bin.code,
                        lot: row.lot && {
                          id: row.lot.id,
                          number: row.lot.number,
                        },
                        onHand: row.onHand,
                      })
                    }
                  />
                );
              })}
            </ul>
            {contents.hasNextPage && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                loading={contents.isFetchingNextPage}
                onClick={() => void contents.fetchNextPage()}
              >
                {t("inventory:builder.more")}
              </Button>
            )}
          </>
        ))}
    </div>
  );
}

/** Where one item is at the site; each location adds itself to the list. */
function BrowseItem({ workspaceId, siteId, picked, onAdd }: BrowseProps) {
  const { t } = useTranslation();
  const base = useId();
  const formatQuantity = useFormatQuantity();
  const [item, setItem] = useState<StockItemOption | null>(null);
  const bins = useStockBinOptions(
    workspaceId,
    { siteId, itemId: item?.id },
    Boolean(item),
  );
  const rows = (bins.data?.bins ?? []).filter(
    (bin) => bin.onHand !== null && Number(bin.onHand) > 0,
  );
  // A batch or serial item moves by lot: browse its locations instead.
  const tracked = item?.tracking === "batch" || item?.tracking === "serial";
  return (
    <div className="space-y-3">
      <FormField id={`${base}-item`} label={t("inventory:builder.item")}>
        <StockItemPicker
          id={`${base}-item`}
          workspaceId={workspaceId}
          siteId={siteId}
          value={item?.id ?? null}
          onChange={(_, next) => setItem(next)}
        />
      </FormField>
      {item &&
        (tracked ? (
          <p className="text-muted-foreground text-sm">
            {t("inventory:builder.trackedHint")}
          </p>
        ) : bins.isPending ? (
          <Skeleton className="h-16 w-full rounded-md" />
        ) : bins.isError ? (
          <p role="alert" className="text-destructive-foreground text-sm">
            {t("inventory:builder.loadFailed")}
          </p>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {t("inventory:builder.itemNowhere")}
          </p>
        ) : (
          <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
            {rows.map((bin) => {
              const key = keyOf(bin.id, item.id, null);
              return (
                <BrowseRow
                  key={key}
                  title={bin.path ? `${bin.path} / ${bin.code}` : bin.code}
                  detail={formatQuantity(bin.onHand ?? "0", item.unit.code)}
                  added={picked.has(key)}
                  onAdd={() =>
                    onAdd({
                      itemId: item.id,
                      itemLabel: label(item),
                      unitCode: item.unit.code,
                      fromBinId: bin.id,
                      fromBinCode: bin.code,
                      lot: null,
                      onHand: bin.onHand ?? "0",
                    })
                  }
                />
              );
            })}
          </ul>
        ))}
    </div>
  );
}

function BrowseRow({
  title,
  detail,
  added,
  onAdd,
}: {
  title: string;
  detail: string;
  added: boolean;
  onAdd: () => void;
}) {
  const { t } = useTranslation();
  return (
    <li className="flex min-h-11 items-center gap-3 px-3 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm">{title}</p>
        <p className="text-muted-foreground text-xs">{detail}</p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={added}
        aria-label={t("inventory:builder.addNamed", { name: title })}
        onClick={onAdd}
      >
        {added ? t("inventory:builder.added") : t("inventory:builder.add")}
      </Button>
    </li>
  );
}
