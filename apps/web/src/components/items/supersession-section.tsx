import { Link } from "@tanstack/react-router";
import { CornerLeftDown, Pencil, Replace, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
  PropertyRow,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type {
  ItemDetail,
  ItemSummary,
  SupersessionMode,
} from "@/fetchers/item/item";
import {
  useAddPredecessor,
  useClearSupersession,
  useSetSupersession,
} from "@/hooks/mutations/item/use-item-mutations";
import { useItemSupersession } from "@/hooks/queries/item/use-items";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { SUPERSESSION_MODES, useItemLabels } from "./item-labels";
import { ItemSearchList } from "./item-search-list";
import {
  ItemsConfirmDelete,
  ItemsLoadError,
  useRevisionLabel,
} from "./item-ui";

/**
 * What replaces this item (or that it is discontinued), and which items it
 * replaces. New use of a superseded item asks to acknowledge a warning.
 */
export function SupersessionSection({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string;
  item: ItemDetail;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useItemLabels();
  const revLabel = useRevisionLabel();
  const answer = useItemSupersession(workspaceId, item.id);
  const clear = useClearSupersession(workspaceId, item.id);
  const [editing, setEditing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [adding, setAdding] = useState(false);
  const record = answer.data?.supersession ?? null;
  const supersedes = answer.data?.supersedes ?? [];
  const day = (value: string | null) =>
    value ? formatDateMedium(value, i18n.language) : null;

  return (
    <RecordSection
      id={`item-supersession-${item.id}`}
      title={t("items:supersession.title")}
      actions={
        canEdit ? (
          <>
            <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
              {record ? <Pencil aria-hidden /> : <Replace aria-hidden />}
              {record
                ? t("items:supersession.change")
                : t("items:supersession.set")}
            </Button>
            {record && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setClearing(true)}
              >
                <Trash2 aria-hidden />
                {t("items:supersession.clear")}
              </Button>
            )}
            <Button variant="ghost" size="xs" onClick={() => setAdding(true)}>
              <CornerLeftDown aria-hidden />
              {t("items:supersession.predecessor.action")}
            </Button>
          </>
        ) : undefined
      }
    >
      {answer.isPending ? (
        <Skeleton className="h-12 w-full" />
      ) : answer.isError ? (
        <ItemsLoadError onRetry={() => void answer.refetch()} />
      ) : !record ? (
        <SectionEmpty>{t("items:supersession.none")}</SectionEmpty>
      ) : (
        <dl className="rounded-md border bg-card px-3 py-1.5">
          <PropertyRow label={t("items:supersession.mode")}>
            {labels.mode[record.mode]}
          </PropertyRow>
          <PropertyRow label={t("items:supersession.successor")}>
            {record.successor ? (
              <Link
                to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                params={{ workspaceId, itemId: record.successor.id }}
                className="min-w-0 truncate underline-offset-2 hover:underline"
              >
                <span className="font-mono text-xs">
                  {record.successor.number}
                  {record.successor.revision
                    ? ` · ${revLabel(record.successor.revision)}`
                    : ""}
                </span>{" "}
                {record.successor.name}
              </Link>
            ) : (
              <span className="text-muted-foreground">
                {t("items:supersession.noSuccessor")}
              </span>
            )}
          </PropertyRow>
          {record.discontinuedOn && (
            <PropertyRow label={t("items:supersession.discontinuedOn")}>
              {day(record.discontinuedOn)}
            </PropertyRow>
          )}
          {record.effectiveFrom && (
            <PropertyRow label={t("items:supersession.effectiveFrom")}>
              {day(record.effectiveFrom)}
            </PropertyRow>
          )}
          {record.successor && record.factor !== "1" && (
            <PropertyRow label={t("items:supersession.factor")}>
              <span className="tabular-nums">{record.factor}</span>
            </PropertyRow>
          )}
          {record.note && (
            <PropertyRow label={t("items:supersession.note")}>
              {record.note}
            </PropertyRow>
          )}
        </dl>
      )}
      {supersedes.length > 0 && (
        <div className="space-y-1.5">
          <p className="text-muted-foreground text-xs">
            {t("items:supersession.replaces")}
          </p>
          <SectionList>
            {supersedes.map((entry) => (
              <li key={entry.id}>
                <Link
                  to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                  params={{ workspaceId, itemId: entry.id }}
                  className="flex min-h-10 min-w-0 items-center gap-2 px-3 py-2 text-sm hover:bg-accent/40"
                >
                  <span className="shrink-0 font-mono text-muted-foreground text-xs">
                    {entry.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                  <span className="shrink-0 text-muted-foreground text-xs">
                    {labels.mode[entry.mode]}
                  </span>
                </Link>
              </li>
            ))}
          </SectionList>
        </div>
      )}
      {canEdit && (
        <SupersessionDialog
          workspaceId={workspaceId}
          item={item}
          current={record}
          open={editing}
          onOpenChange={setEditing}
        />
      )}
      {canEdit && (
        <PredecessorDialog
          workspaceId={workspaceId}
          item={item}
          excludeIds={[item.id, ...supersedes.map((entry) => entry.id)]}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      <ItemsConfirmDelete
        name={t("items:supersession.title")}
        description={t("items:supersession.clearDescription")}
        open={clearing}
        onOpenChange={setClearing}
        pending={clear.isPending}
        onConfirm={() =>
          clear.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("items:supersession.cleared"));
              setClearing(false);
            },
            onError: (caught) =>
              toast.error(errorText(caught, t("items:toast.saveError"))),
          })
        }
      />
    </RecordSection>
  );
}

type Current = NonNullable<
  ReturnType<typeof useItemSupersession>["data"]
>["supersession"];

function SupersessionDialog({
  workspaceId,
  item,
  current,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  item: ItemDetail;
  current: Current;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const revLabel = useRevisionLabel();
  const ids = {
    mode: useId(),
    discontinued: useId(),
    effective: useId(),
    factor: useId(),
    note: useId(),
    successor: useId(),
  };
  const save = useSetSupersession(workspaceId, item.id);
  const [mode, setMode] = useState<SupersessionMode>("consume_first");
  const [successor, setSuccessor] = useState<{
    id: string;
    number: string;
    revision: string;
    name: string;
  } | null>(null);
  const [discontinuedOn, setDiscontinuedOn] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [factor, setFactor] = useState("1");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode(current?.mode ?? "consume_first");
    setSuccessor(current?.successor ?? null);
    setDiscontinuedOn(current?.discontinuedOn ?? "");
    setEffectiveFrom(current?.effectiveFrom ?? "");
    setFactor(current?.factor ?? "1");
    setNote(current?.note ?? "");
    setError(null);
  }, [open, current]);

  const needsSuccessor = mode !== "no_stock";

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      await save.mutateAsync({
        mode,
        successorItemId: needsSuccessor ? (successor?.id ?? null) : null,
        discontinuedOn: discontinuedOn || null,
        effectiveFrom: needsSuccessor ? effectiveFrom || null : null,
        ...(needsSuccessor && factor.trim()
          ? { factor: typedDecimal(factor) }
          : {}),
        note: note.trim() || null,
      });
      toast.success(t("items:supersession.saved"));
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t("items:toast.saveError")));
    }
  };

  const pick = (picked: ItemSummary) =>
    setSuccessor({
      id: picked.id,
      number: picked.number,
      revision: picked.revision,
      name: picked.name,
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("items:supersession.dialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("items:supersession.dialogDescription", {
                number: item.number,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.mode}>{t("items:supersession.mode")}</Label>
              <OptionSelect
                id={ids.mode}
                value={mode}
                onChange={(value) =>
                  setMode((value ?? "consume_first") as SupersessionMode)
                }
                options={SUPERSESSION_MODES.map((value) => ({
                  value,
                  label: labels.mode[value],
                }))}
              />
            </div>
            {needsSuccessor && (
              <div className="space-y-1.5">
                <p id={ids.successor} className="font-medium text-sm">
                  {t("items:supersession.successor")}
                </p>
                {successor && (
                  <p className="text-sm">
                    <span className="font-mono text-muted-foreground text-xs">
                      {successor.number}
                      {successor.revision
                        ? ` · ${revLabel(successor.revision)}`
                        : ""}
                    </span>{" "}
                    {successor.name}
                  </p>
                )}
                <fieldset
                  className="m-0 min-w-0 overflow-hidden rounded-md border p-0"
                  aria-labelledby={ids.successor}
                >
                  <ItemSearchList
                    workspaceId={workspaceId}
                    label={t("items:picker.search")}
                    chosenIds={successor ? [successor.id] : []}
                    excludeIds={[item.id]}
                    autoFocus={false}
                    onPick={pick}
                  />
                </fieldset>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.discontinued}>
                  {t("items:supersession.discontinuedOn")}
                </Label>
                <Input
                  id={ids.discontinued}
                  type="date"
                  value={discontinuedOn}
                  onChange={(event) => setDiscontinuedOn(event.target.value)}
                />
              </div>
              {needsSuccessor && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.effective}>
                    {t("items:supersession.effectiveFrom")}
                  </Label>
                  <Input
                    id={ids.effective}
                    type="date"
                    value={effectiveFrom}
                    onChange={(event) => setEffectiveFrom(event.target.value)}
                  />
                </div>
              )}
              {needsSuccessor && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.factor}>
                    {t("items:supersession.factor")}
                  </Label>
                  <Input
                    id={ids.factor}
                    inputMode="decimal"
                    value={factor}
                    maxLength={32}
                    onChange={(event) => setFactor(event.target.value)}
                  />
                  <p className="text-muted-foreground text-xs">
                    {t("items:supersession.factorHint")}
                  </p>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.note}>{t("items:supersession.note")}</Label>
              <Textarea
                id={ids.note}
                rows={2}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("items:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={save.isPending}
              disabled={needsSuccessor && !successor}
            >
              {t("items:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const REPLACING_MODES = SUPERSESSION_MODES.filter(
  (mode) => mode !== "no_stock",
);

/**
 * From the successor's own page: picks the item it replaces and saves that
 * item's supersession, as its own page would.
 */
export function PredecessorDialog({
  workspaceId,
  item,
  excludeIds,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  item: ItemDetail;
  excludeIds: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const revLabel = useRevisionLabel();
  const ids = {
    mode: useId(),
    discontinued: useId(),
    effective: useId(),
    note: useId(),
    item: useId(),
  };
  const add = useAddPredecessor(workspaceId);
  const [picked, setPicked] = useState<ItemSummary | null>(null);
  const [mode, setMode] = useState<SupersessionMode>("consume_first");
  const [discontinuedOn, setDiscontinuedOn] = useState("");
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPicked(null);
    setMode("consume_first");
    setDiscontinuedOn("");
    setEffectiveFrom("");
    setNote("");
    setError(null);
  }, [open]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!picked) return;
    setError(null);
    try {
      await add.mutateAsync({
        predecessorId: picked.id,
        body: {
          mode,
          successorItemId: item.id,
          discontinuedOn: discontinuedOn || null,
          effectiveFrom: effectiveFrom || null,
          note: note.trim() || null,
        },
      });
      toast.success(
        t("items:supersession.predecessor.saved", { number: picked.number }),
      );
      onOpenChange(false);
    } catch (caught) {
      setError(errorText(caught, t("items:toast.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("items:supersession.predecessor.title")}
            </DialogTitle>
            <DialogDescription>
              {t("items:supersession.predecessor.description", {
                number: item.number,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <p id={ids.item} className="font-medium text-sm">
                {t("items:supersession.predecessor.item")}
              </p>
              {picked && (
                <p className="text-sm">
                  <span className="font-mono text-muted-foreground text-xs">
                    {picked.number}
                    {picked.revision ? ` · ${revLabel(picked.revision)}` : ""}
                  </span>{" "}
                  {picked.name}
                </p>
              )}
              <fieldset
                className="m-0 min-w-0 overflow-hidden rounded-md border p-0"
                aria-labelledby={ids.item}
              >
                <ItemSearchList
                  workspaceId={workspaceId}
                  label={t("items:picker.search")}
                  chosenIds={picked ? [picked.id] : []}
                  excludeIds={excludeIds}
                  autoFocus={false}
                  onPick={setPicked}
                />
              </fieldset>
              <p className="text-muted-foreground text-xs">
                {t("items:supersession.predecessor.replacesHint")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.mode}>{t("items:supersession.mode")}</Label>
              <OptionSelect
                id={ids.mode}
                value={mode}
                onChange={(value) =>
                  setMode((value ?? "consume_first") as SupersessionMode)
                }
                options={REPLACING_MODES.map((value) => ({
                  value,
                  label: labels.mode[value],
                }))}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.discontinued}>
                  {t("items:supersession.discontinuedOn")}
                </Label>
                <Input
                  id={ids.discontinued}
                  type="date"
                  value={discontinuedOn}
                  onChange={(event) => setDiscontinuedOn(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.effective}>
                  {t("items:supersession.effectiveFrom")}
                </Label>
                <Input
                  id={ids.effective}
                  type="date"
                  value={effectiveFrom}
                  onChange={(event) => setEffectiveFrom(event.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.note}>{t("items:supersession.note")}</Label>
              <Textarea
                id={ids.note}
                rows={2}
                maxLength={2000}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("items:actions.cancel")}
            </Button>
            <Button type="submit" loading={add.isPending} disabled={!picked}>
              {t("items:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
