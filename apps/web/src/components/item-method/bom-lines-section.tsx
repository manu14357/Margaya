import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemThumb } from "@/components/items/item-thumb";
import {
  OptionSelect,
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
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import {
  addItemMethodLine,
  deleteItemMethodLine,
  type ItemMethodDetail,
  type ItemMethodLine,
  type ItemPickerItem,
  reorderItemMethodLines,
  updateItemMethodLine,
} from "@/fetchers/item-method/item-method";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { typedDecimal } from "@/lib/typed-decimal";
import { unitDisplayName } from "@/lib/workspace-apps";
import {
  ConfirmMethodDelete,
  itemCode,
  LINE_TYPES,
  type LineType,
  OutdatedBadge,
  useItemMethodLabels,
  type useMethodWriter,
} from "./item-method-ui";
import { ItemPicker } from "./item-picker";
import { MethodImportButton } from "./method-import";

const COMPONENT_KINDS = ["part", "material", "consumable"] as const;
const AUTO = "auto";

type Writer = ReturnType<typeof useMethodWriter>;

/** Moves one id up or down in a list: the order a reorder route expects. */
export function moveId(ids: readonly string[], id: string, step: -1 | 1) {
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

/**
 * The BOM grid: one row per line. With room (the section's own width, not
 * the window's: the page has side columns) a grid with column headings;
 * narrower, each line stacks its component over a meta line, so nothing
 * scrolls sideways.
 */
export function BomLinesSection({
  workspaceId,
  detail,
  editable,
  writer,
}: {
  workspaceId: string;
  detail: ItemMethodDetail;
  editable: boolean;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  const [dialog, setDialog] = useState<
    { mode: "add" } | { mode: "edit"; line: ItemMethodLine } | null
  >(null);
  const [deleting, setDeleting] = useState<ItemMethodLine | null>(null);
  const operationName = new Map(
    detail.operations.map((operation) => [operation.id, operation.name]),
  );
  const ids = detail.lines.map((line) => line.id);

  const move = (line: ItemMethodLine, step: -1 | 1) => {
    const next = moveId(ids, line.id, step);
    if (!next) return;
    void writer.run((ack) =>
      reorderItemMethodLines(detail.method.id, next, ack),
    );
  };

  return (
    <RecordSection
      id="item-method-bom"
      title={t("itemMethods:bom.title")}
      actions={
        editable && (
          <>
            <MethodImportButton
              workspaceId={workspaceId}
              methodId={detail.method.id}
              kind="lines"
            />
            <Button
              size="xs"
              variant="outline"
              onClick={() => setDialog({ mode: "add" })}
            >
              <Plus aria-hidden className="size-3" />
              {t("itemMethods:bom.add")}
            </Button>
          </>
        )
      }
    >
      {detail.lines.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("itemMethods:bom.emptyEditable")
            : t("itemMethods:bom.empty")}
        </SectionEmpty>
      ) : (
        <div className="@container overflow-hidden rounded-md border border-border bg-card">
          <div
            aria-hidden
            className="hidden grid-cols-[1.5rem_minmax(0,2fr)_5.5rem_3.5rem_6.5rem_minmax(0,1fr)_2rem] items-center gap-3 border-border border-b bg-muted/40 px-3 py-1.5 font-medium text-muted-foreground text-xs @2xl:grid"
          >
            <span>{t("itemMethods:bom.position")}</span>
            <span>{t("itemMethods:bom.component")}</span>
            <span className="text-end">{t("itemMethods:bom.quantity")}</span>
            <span className="text-end">{t("itemMethods:bom.scrap")}</span>
            <span>{t("itemMethods:bom.type")}</span>
            <span>{t("itemMethods:bom.operation")}</span>
            <span />
          </div>
          <ul
            aria-label={t("itemMethods:bom.title")}
            className="divide-y divide-border/60"
          >
            {detail.lines.map((line, index) => {
              const unit = line.unitCode ?? line.component.unitCode ?? "";
              const operation = line.operationId
                ? operationName.get(line.operationId)
                : null;
              return (
                <li
                  key={line.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2 @2xl:grid-cols-[1.5rem_minmax(0,2fr)_5.5rem_3.5rem_6.5rem_minmax(0,1fr)_2rem] @2xl:items-center"
                >
                  <span className="hidden text-muted-foreground text-xs tabular-nums @2xl:block">
                    {index + 1}
                  </span>
                  <div className="flex min-w-0 items-start gap-2">
                    <ItemThumb
                      workspaceId={workspaceId}
                      picture={line.component.picture}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                        <Link
                          to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                          params={{ workspaceId, itemId: line.component.id }}
                          className="flex min-w-0 flex-wrap items-center gap-x-2 rounded-sm underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="font-mono text-muted-foreground text-xs">
                            {itemCode(line.component)}
                          </span>
                          <span className="min-w-0 break-words text-sm">
                            {line.component.name}
                          </span>
                        </Link>
                        {line.component.outdated && <OutdatedBadge />}
                        {!line.component.active && (
                          <Badge variant="warning" size="sm">
                            {t("itemMethods:bom.inactive")}
                          </Badge>
                        )}
                        {line.consume === "backflush" && (
                          <Badge variant="secondary" size="sm">
                            {t("itemMethods:bom.backflushBadge")}
                          </Badge>
                        )}
                        {line.componentMethod && (
                          <Badge variant="outline" size="sm">
                            {t("itemMethods:bom.version", {
                              version: line.componentMethod.version,
                            })}
                          </Badge>
                        )}
                      </div>
                      {line.note && (
                        <p className="mt-0.5 break-words text-muted-foreground text-xs">
                          {line.note}
                        </p>
                      )}
                      {/* Narrow: the numbers under the component. */}
                      <p className="mt-0.5 flex flex-wrap gap-x-2 text-muted-foreground text-xs @2xl:hidden">
                        <span className="text-foreground tabular-nums">
                          {line.quantity} {unit}
                        </span>
                        {line.scrapPercent !== "0" && (
                          <span>
                            {t("itemMethods:bom.scrapShort", {
                              value: line.scrapPercent,
                            })}
                          </span>
                        )}
                        <span>{labels.lineType[line.lineType]}</span>
                        {operation && <span>{operation}</span>}
                      </p>
                    </div>
                  </div>
                  <span className="hidden text-end text-sm tabular-nums @2xl:block">
                    {line.quantity}{" "}
                    <span className="text-muted-foreground text-xs">
                      {unit}
                    </span>
                    {line.conversionFactor && (
                      <span className="block text-muted-foreground text-xs">
                        {t("itemMethods:bom.factorShort", {
                          factor: line.conversionFactor,
                          unit: line.component.unitCode ?? "",
                        })}
                      </span>
                    )}
                  </span>
                  <span className="hidden text-end text-muted-foreground text-sm tabular-nums @2xl:block">
                    {line.scrapPercent === "0" ? "—" : `${line.scrapPercent}%`}
                  </span>
                  <span className="hidden text-sm @2xl:block">
                    {labels.lineType[line.lineType]}
                  </span>
                  <span className="hidden break-words text-muted-foreground text-sm @2xl:block">
                    {operation ?? "—"}
                  </span>
                  <div className="row-span-2 flex justify-end @2xl:row-span-1">
                    {editable && (
                      <Menu>
                        <MenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("itemMethods:bom.actionsFor", {
                                name: line.component.name,
                              })}
                            />
                          }
                        >
                          <MoreHorizontal aria-hidden />
                        </MenuTrigger>
                        <MenuPopup align="end">
                          <MenuItem
                            onClick={() => setDialog({ mode: "edit", line })}
                          >
                            <Pencil aria-hidden />
                            {t("itemMethods:common.edit")}
                          </MenuItem>
                          <MenuItem
                            disabled={index === 0}
                            onClick={() => move(line, -1)}
                          >
                            <ArrowUp aria-hidden />
                            {t("itemMethods:common.moveUp")}
                          </MenuItem>
                          <MenuItem
                            disabled={index === detail.lines.length - 1}
                            onClick={() => move(line, 1)}
                          >
                            <ArrowDown aria-hidden />
                            {t("itemMethods:common.moveDown")}
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem
                            variant="destructive"
                            onClick={() => setDeleting(line)}
                          >
                            <Trash2 aria-hidden />
                            {t("itemMethods:common.delete")}
                          </MenuItem>
                        </MenuPopup>
                      </Menu>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <LineDialog
        workspaceId={workspaceId}
        detail={detail}
        state={dialog}
        onClose={() => setDialog(null)}
        writer={writer}
      />
      <ConfirmMethodDelete
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t("itemMethods:bom.deleteTitle", {
          name: deleting?.component.name ?? "",
        })}
        description={t("itemMethods:bom.deleteDescription")}
        pending={writer.pending}
        onConfirm={async () => {
          if (!deleting) return;
          const done = await writer.run(
            (ack) => deleteItemMethodLine(deleting.id, ack),
            t("itemMethods:bom.deleted"),
          );
          if (done) setDeleting(null);
        }}
      />
    </RecordSection>
  );
}

type LineForm = {
  component: ItemPickerItem | null;
  quantity: string;
  unitId: string | null;
  conversionFactor: string;
  scrapPercent: string;
  lineType: LineType | typeof AUTO;
  operationId: string | null;
  backflush: boolean;
  note: string;
};

function initialLine(line: ItemMethodLine | null): LineForm {
  return {
    component: null,
    quantity: line?.quantity ?? "1",
    unitId: line?.unitId ?? null,
    conversionFactor: line?.conversionFactor ?? "",
    scrapPercent: line?.scrapPercent ?? "0",
    lineType: line?.lineType ?? AUTO,
    operationId: line?.operationId ?? null,
    backflush: line?.consume === "backflush",
    note: line?.note ?? "",
  };
}

function LineDialog({
  workspaceId,
  detail,
  state,
  onClose,
  writer,
}: {
  workspaceId: string;
  detail: ItemMethodDetail;
  state: { mode: "add" } | { mode: "edit"; line: ItemMethodLine } | null;
  onClose: () => void;
  writer: Writer;
}) {
  const { t } = useTranslation();
  const labels = useItemMethodLabels();
  const id = useId();
  const open = state !== null;
  const editing = state?.mode === "edit" ? state.line : null;
  const units = useUnits(open ? workspaceId : undefined);
  // Only a work order takes material.
  const production = useWorkspaceApps(workspaceId).isEnabled("production");
  const [form, setForm] = useState<LineForm>(() => initialLine(editing));
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState<typeof state>(null);
  if (state !== wasOpen) {
    setWasOpen(state);
    if (state) {
      setForm(initialLine(editing));
      setError(null);
    }
  }
  const set = <K extends keyof LineForm>(key: K, value: LineForm[K]) =>
    setForm((current) => ({ ...current, [key]: value }));

  const componentUnitId = editing
    ? editing.component.unitId
    : (form.component?.unit.id ?? null);
  const unitId = form.unitId ?? componentUnitId;
  const otherUnit = unitId !== null && unitId !== componentUnitId;
  const unitOptions = (units.data?.units ?? [])
    .filter((unit) => unit.active || unit.id === unitId)
    .map((unit) => ({
      value: unit.id,
      label: `${unit.code} · ${unitDisplayName(unit, t)}`,
    }));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!editing && !form.component) {
      setError(t("itemMethods:bom.pickComponent"));
      return;
    }
    if (otherUnit && !form.conversionFactor.trim()) {
      setError(t("itemMethods:bom.factorRequired"));
      return;
    }
    const fields = {
      quantity: typedDecimal(form.quantity),
      unitId: unitId,
      conversionFactor: otherUnit ? typedDecimal(form.conversionFactor) : null,
      scrapPercent: typedDecimal(form.scrapPercent) || "0",
      operationId: form.operationId,
      ...(production
        ? {
            consume: form.backflush
              ? ("backflush" as const)
              : ("manual" as const),
          }
        : {}),
      note: form.note.trim() || null,
    };
    const done = editing
      ? await writer.run(
          (ack) =>
            updateItemMethodLine(editing.id, {
              ...fields,
              ...(form.lineType === AUTO ? {} : { lineType: form.lineType }),
              acknowledgedWarnings: ack,
            }),
          t("itemMethods:bom.saved"),
        )
      : await writer.run(
          (ack) =>
            addItemMethodLine(detail.method.id, {
              ...fields,
              componentItemId: form.component?.id ?? "",
              lineType: form.lineType === AUTO ? null : form.lineType,
              acknowledgedWarnings: ack,
            }),
          t("itemMethods:bom.added"),
        );
    if (done) onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t("itemMethods:bom.editTitle")
                : t("itemMethods:bom.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? `${itemCode(editing.component)} · ${editing.component.name}`
                : t("itemMethods:bom.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {!editing && (
              <div className="space-y-1.5">
                <Label>{t("itemMethods:bom.component")}</Label>
                <ItemPicker
                  workspaceId={workspaceId}
                  kinds={COMPONENT_KINDS}
                  excludeIds={[detail.item.id]}
                  changeId={detail.changeRequest?.id}
                  value={form.component}
                  label={t("itemMethods:bom.component")}
                  onChange={(component) =>
                    setForm((current) => ({
                      ...current,
                      component,
                      unitId: component.unit.id,
                    }))
                  }
                />
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-quantity`}>
                  {t("itemMethods:bom.quantityPer")}
                </Label>
                <Input
                  id={`${id}-quantity`}
                  inputMode="decimal"
                  required
                  value={form.quantity}
                  onChange={(event) => set("quantity", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-unit`}>
                  {t("itemMethods:bom.unit")}
                </Label>
                <OptionSelect
                  id={`${id}-unit`}
                  value={unitId}
                  onChange={(value) => set("unitId", value)}
                  options={unitOptions}
                />
              </div>
              {otherUnit && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor={`${id}-factor`}>
                    {t("itemMethods:bom.factor")}
                  </Label>
                  <Input
                    id={`${id}-factor`}
                    inputMode="decimal"
                    required
                    value={form.conversionFactor}
                    onChange={(event) =>
                      set("conversionFactor", event.target.value)
                    }
                  />
                  <p className="text-muted-foreground text-xs">
                    {t("itemMethods:bom.factorHint")}
                  </p>
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-scrap`}>
                  {t("itemMethods:bom.scrapPercent")}
                </Label>
                <Input
                  id={`${id}-scrap`}
                  inputMode="decimal"
                  value={form.scrapPercent}
                  onChange={(event) => set("scrapPercent", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-type`}>
                  {t("itemMethods:bom.type")}
                </Label>
                <OptionSelect
                  id={`${id}-type`}
                  value={form.lineType}
                  onChange={(value) =>
                    set("lineType", (value ?? AUTO) as LineForm["lineType"])
                  }
                  options={[
                    { value: AUTO, label: t("itemMethods:bom.typeAuto") },
                    ...LINE_TYPES.map((type) => ({
                      value: type,
                      label: labels.lineType[type],
                    })),
                  ]}
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor={`${id}-operation`}>
                  {t("itemMethods:bom.operation")}
                </Label>
                <OptionSelect
                  id={`${id}-operation`}
                  value={form.operationId}
                  onChange={(value) => set("operationId", value)}
                  noneLabel={t("itemMethods:bom.noOperation")}
                  options={detail.operations.map((operation, index) => ({
                    value: operation.id,
                    label: `${(index + 1) * 10} · ${operation.name}`,
                  }))}
                />
              </div>
            </div>
            {production && (
              <div className="space-y-1">
                <label
                  className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
                  htmlFor={`${id}-backflush`}
                >
                  <Switch
                    id={`${id}-backflush`}
                    checked={form.backflush}
                    onCheckedChange={(checked) =>
                      set("backflush", checked === true)
                    }
                  />
                  {t("itemMethods:bom.backflush")}
                </label>
                <p className="text-muted-foreground text-xs">
                  {t("itemMethods:bom.backflushHint")}
                </p>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-note`}>
                {t("itemMethods:common.note")}
              </Label>
              <Textarea
                id={`${id}-note`}
                maxLength={2000}
                value={form.note}
                onChange={(event) => set("note", event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("itemMethods:common.cancel")}
            </Button>
            <Button type="submit" loading={writer.pending}>
              {t("itemMethods:common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
