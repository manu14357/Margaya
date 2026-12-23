import { Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { ItemPicker } from "@/components/item-method/item-picker";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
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
import { Textarea } from "@/components/ui/textarea";
import {
  addEbomLine,
  buildMbom,
  deleteEbomLine,
  type EngineeringBomCompareRow,
  type EngineeringBomLine,
  markMbomReviewed,
  startEbomFromMethod,
  updateEbomLine,
} from "@/fetchers/configurator/configurator";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import { useEbom } from "@/hooks/queries/configurator/use-configurator";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

type Action = EngineeringBomLine["mbomAction"];
const ACTIONS: readonly Action[] = ["keep", "phantom", "leave_out"];
const LINE_TYPES = ["sub_assembly", "kit", "bought", "stock"] as const;
type LineType = (typeof LINE_TYPES)[number];
const COMPONENT_KINDS = ["part", "material", "consumable"] as const;

function useEbomLabels() {
  const { t } = useTranslation();
  return {
    action: (action: Action) =>
      ({
        keep: t("configurator:ebom.actions.keep"),
        phantom: t("configurator:ebom.actions.phantom"),
        leave_out: t("configurator:ebom.actions.leave_out"),
      })[action],
    lineType: (type: LineType) =>
      ({
        sub_assembly: t("configurator:ebom.lineTypes.sub_assembly"),
        kit: t("configurator:ebom.lineTypes.kit"),
        bought: t("configurator:ebom.lineTypes.bought"),
        stock: t("configurator:ebom.lineTypes.stock"),
      })[type],
    status: (status: EngineeringBomCompareRow["status"]) =>
      ({
        same: t("configurator:ebom.compare.same"),
        quantity: t("configurator:ebom.compare.quantity"),
        only_ebom: t("configurator:ebom.compare.onlyEbom"),
        only_mbom: t("configurator:ebom.compare.onlyMbom"),
      })[status],
  };
}

const STATUS_VARIANT = {
  same: "success",
  quantity: "warning",
  only_ebom: "info",
  only_mbom: "secondary",
} as const;

/**
 * The engineering BOM: the design's own parts list, kept apart from the
 * manufacturing BOM it builds. Shown side by side once a manufacturing BOM
 * was built; a change after that asks for a review.
 */
export function ItemEbomSection({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string;
  item: { id: string; supply: string };
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useEbomLabels();
  const ebom = useEbom(workspaceId, item.id);
  const write = useEngineeringWrite(workspaceId);
  const preflight = usePreflight();
  const [editing, setEditing] = useState<EngineeringBomLine | "new" | null>(
    null,
  );
  const [removing, setRemoving] = useState<EngineeringBomLine | null>(null);
  const title = t("configurator:ebom.title");
  const fail = (caught: unknown) =>
    toast.error(errorText(caught, t("configurator:errors.generic")));

  if (ebom.isPending) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <RowsSkeleton rows={3} />
      </RecordSection>
    );
  }
  if (ebom.isError) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <LoadError onRetry={() => void ebom.refetch()} />
      </RecordSection>
    );
  }
  const data = ebom.data;
  const made = item.supply === "make";
  const build = () =>
    void preflight
      .run((acknowledgedWarnings) =>
        write.mutateAsync(() => buildMbom(item.id, acknowledgedWarnings), {
          onSuccess: () => toast.success(t("configurator:ebom.built")),
          onError: (caught) => {
            // The preflight dialog answers its own refusals.
            if (readPreflight(caught)) return;
            fail(caught);
          },
        }),
      )
      .catch(() => undefined);

  return (
    <RecordSection
      id={`${id}-title`}
      title={title}
      actions={
        canEdit && (
          <>
            {data.lines.length === 0 && made && (
              <Button
                size="xs"
                variant="outline"
                loading={write.isPending}
                onClick={() =>
                  write.mutate(() => startEbomFromMethod(item.id), {
                    onSuccess: () =>
                      toast.success(t("configurator:ebom.started")),
                    onError: fail,
                  })
                }
              >
                {t("configurator:ebom.startFromMethod")}
              </Button>
            )}
            {data.lines.length > 0 && made && (
              <Button
                size="xs"
                variant="outline"
                loading={preflight.pending}
                onClick={build}
              >
                {t("configurator:ebom.build")}
              </Button>
            )}
            <Button size="xs" onClick={() => setEditing("new")}>
              <Plus aria-hidden />
              {t("configurator:ebom.add")}
            </Button>
          </>
        )
      }
    >
      {data.reviewNeeded && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
        >
          <span>{t("configurator:ebom.reviewNeeded")}</span>
          {canEdit && (
            <Button
              size="xs"
              variant="outline"
              loading={write.isPending}
              onClick={() =>
                write.mutate(() => markMbomReviewed(item.id), {
                  onSuccess: () =>
                    toast.success(t("configurator:ebom.reviewedDone")),
                  onError: fail,
                })
              }
            >
              {t("configurator:ebom.markReviewed")}
            </Button>
          )}
        </div>
      )}
      {data.lines.length === 0 ? (
        <SectionEmpty>{t("configurator:ebom.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {data.lines.map((line) => (
            <li
              key={line.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium tabular-nums">{line.number}</span>{" "}
                <span className="text-muted-foreground">{line.name}</span>
              </span>
              <span className="tabular-nums">
                {line.quantity} {line.unitCode}
              </span>
              {line.mbomAction !== "keep" && (
                <Badge
                  variant={line.mbomAction === "phantom" ? "info" : "secondary"}
                >
                  {labels.action(line.mbomAction)}
                </Badge>
              )}
              {line.lineType && (
                <Badge variant="outline">
                  {labels.lineType(line.lineType as LineType)}
                </Badge>
              )}
              {canEdit && (
                <span className="flex items-center gap-0.5">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("configurator:actions.editNamed", {
                      name: line.number,
                    })}
                    onClick={() => setEditing(line)}
                  >
                    <Pencil aria-hidden />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t("configurator:actions.deleteNamed", {
                      name: line.number,
                    })}
                    onClick={() => setRemoving(line)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </span>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {data.warnings.length > 0 && (
        <ul className="list-disc ps-5 text-warning-foreground text-xs">
          {data.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      )}
      {data.mbomMethod && data.compare.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <h3 className="font-medium text-muted-foreground text-xs">
            {t("configurator:ebom.compare.title", {
              version: data.mbomMethod.version,
            })}
          </h3>
          <div className="overflow-x-auto rounded-md border border-border bg-card">
            <table className="w-full min-w-[28rem] text-sm">
              <thead className="text-muted-foreground text-xs">
                <tr className="border-border border-b">
                  <th className="px-3 py-1.5 text-start font-medium">
                    {t("configurator:ebom.compare.component")}
                  </th>
                  <th className="px-3 py-1.5 text-end font-medium">
                    {t("configurator:ebom.compare.ebom")}
                  </th>
                  <th className="px-3 py-1.5 text-end font-medium">
                    {t("configurator:ebom.compare.mbom")}
                  </th>
                  <th className="px-3 py-1.5 text-start font-medium">
                    {t("configurator:ebom.compare.status")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.compare.map((row) => (
                  <tr
                    key={row.componentItemId}
                    className="border-border/60 border-b last:border-0"
                  >
                    <td className="px-3 py-1.5">
                      <span className="font-medium tabular-nums">
                        {row.number}
                      </span>{" "}
                      <span className="text-muted-foreground">{row.name}</span>
                    </td>
                    <td className="px-3 py-1.5 text-end tabular-nums">
                      {row.ebomQuantity ?? "–"}
                    </td>
                    <td className="px-3 py-1.5 text-end tabular-nums">
                      {row.mbomQuantity ?? "–"}
                    </td>
                    <td className="px-3 py-1.5">
                      <Badge variant={STATUS_VARIANT[row.status]}>
                        {labels.status(row.status)}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {editing && (
        <EbomLineDialog
          workspaceId={workspaceId}
          itemId={item.id}
          line={editing === "new" ? null : editing}
          onOpenChange={(open) => !open && setEditing(null)}
        />
      )}
      <ConfirmDelete
        name={removing?.number ?? ""}
        description={t("configurator:ebom.deleteDescription")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={write.isPending}
        onConfirm={() =>
          removing &&
          write.mutate(() => deleteEbomLine(item.id, removing.id), {
            onSuccess: () => setRemoving(null),
            onError: fail,
          })
        }
      />
      <PreflightDialog {...preflight.dialogProps} />
    </RecordSection>
  );
}

function EbomLineDialog({
  workspaceId,
  itemId,
  line,
  onOpenChange,
}: {
  workspaceId: string;
  itemId: string;
  line: EngineeringBomLine | null;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const labels = useEbomLabels();
  const write = useEngineeringWrite(workspaceId);
  const [component, setComponent] = useState<ItemPickerItem | null>(null);
  const [quantity, setQuantity] = useState(line?.quantity ?? "1");
  const [reference, setReference] = useState(line?.reference ?? "");
  const [note, setNote] = useState(line?.note ?? "");
  const [action, setAction] = useState<Action>(line?.mbomAction ?? "keep");
  const [lineType, setLineType] = useState<LineType | null>(
    (line?.lineType as LineType) ?? null,
  );
  const [error, setError] = useState<string | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const fields = {
      quantity: typedDecimal(quantity),
      reference: reference.trim() || null,
      note: note.trim() || null,
      mbomAction: action,
      lineType,
    };
    write.mutate(
      () =>
        line
          ? updateEbomLine(itemId, line.id, fields)
          : addEbomLine(itemId, {
              componentItemId: component?.id ?? "",
              ...fields,
            }),
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) =>
          setError(errorText(caught, t("configurator:errors.generic"))),
      },
    );
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {line
                ? t("configurator:ebom.editTitle", { name: line.number })
                : t("configurator:ebom.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:ebom.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-3">
            {!line && (
              <ItemPicker
                workspaceId={workspaceId}
                kinds={COMPONENT_KINDS}
                excludeIds={[itemId]}
                value={component}
                onChange={setComponent}
                label={t("configurator:ebom.component")}
              />
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-quantity`}>
                  {t("configurator:ebom.quantity")}
                </Label>
                <Input
                  id={`${id}-quantity`}
                  inputMode="decimal"
                  required
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-reference`}>
                  {t("configurator:ebom.reference")}
                </Label>
                <Input
                  id={`${id}-reference`}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-action`}>
                  {t("configurator:ebom.action")}
                </Label>
                <OptionSelect
                  id={`${id}-action`}
                  value={action}
                  onChange={(value) => setAction((value as Action) ?? "keep")}
                  options={ACTIONS.map((value) => ({
                    value,
                    label: labels.action(value),
                  }))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-type`}>
                  {t("configurator:ebom.lineType")}
                </Label>
                <OptionSelect
                  id={`${id}-type`}
                  value={lineType}
                  noneLabel={t("configurator:ebom.lineTypes.none")}
                  onChange={(value) => setLineType(value as LineType | null)}
                  options={LINE_TYPES.map((value) => ({
                    value,
                    label: labels.lineType(value),
                  }))}
                />
              </div>
            </div>
            <p className="text-muted-foreground text-xs">
              {t("configurator:ebom.actionHelp")}
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-note`}>
                {t("configurator:ebom.note")}
              </Label>
              <Textarea
                id={`${id}-note`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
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
              {t("configurator:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={write.isPending}
              disabled={!line && !component}
            >
              {t("configurator:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
