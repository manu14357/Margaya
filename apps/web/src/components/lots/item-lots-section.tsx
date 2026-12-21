import { Link } from "@tanstack/react-router";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { SequenceDialog } from "@/components/numbering/numbering-settings";
import { SettingsGroup, SettingsRow } from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  ItemLotSettings,
  SaveLotPropertiesInput,
  UpdateItemLotSettingsInput,
} from "@/fetchers/lot/settings";
import { useItemLotSettingsActions } from "@/hooks/mutations/lot/use-lot-settings-mutations";
import {
  useItemLotSettings,
  useItemLots,
} from "@/hooks/queries/lot/use-lot-settings";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDay } from "@/lib/maintenance/datetime";
import { type PostingProblem, readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "../inventory/count-errors";
import { LotNumber } from "../inventory/lot-number";
import { useFormatQuantity } from "../inventory/quantity";
import { DaysInput, useExpiredPolicyLabels } from "./lot-setting-fields";
import { LotStatusBadge } from "./lot-status";

/**
 * The batches or serial numbers of an item on its Stock tab: what is in
 * stock, and what is asked for each new one. Shows nothing for an item
 * without them, or while the Lots app is off.
 */
export function ItemLotsSection({
  workspaceId,
  itemId,
  tracking,
}: {
  workspaceId: string;
  itemId: string;
  tracking: string;
}) {
  const on = useWorkspaceApps(workspaceId).isEnabled("lots");
  const { canReadLots } = useWorkspacePermission();
  if (!on || (tracking !== "batch" && tracking !== "serial")) return null;
  const serial = tracking === "serial";
  return (
    <>
      {canReadLots() && (
        <LotsInStock
          workspaceId={workspaceId}
          itemId={itemId}
          serial={serial}
        />
      )}
      <LotRules workspaceId={workspaceId} itemId={itemId} serial={serial} />
    </>
  );
}

/** The places of each lot, first expiry first. */
function LotsInStock({
  workspaceId,
  itemId,
  serial,
}: {
  workspaceId: string;
  itemId: string;
  serial: boolean;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const lots = useItemLots(workspaceId, itemId, {
    scope: "in_stock",
    limit: "50",
  });
  return (
    <RecordSection
      id={id}
      title={serial ? t("lots:item.inStockSerial") : t("lots:item.inStock")}
      actions={
        <Button
          size="xs"
          variant="ghost"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/lots"
              params={{ workspaceId }}
              search={{ tab: "lots", itemId }}
            />
          }
        >
          {t("lots:item.showAll")}
        </Button>
      }
    >
      {lots.isPending ? (
        <RowsSkeleton rows={2} />
      ) : !lots.data ? (
        <LoadError onRetry={() => void lots.refetch()} />
      ) : lots.data.lots.length === 0 ? (
        <SectionEmpty>{t("lots:fields.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {lots.data.lots.map((lot) => (
            <li
              key={`${lot.id}|${lot.site?.id}|${lot.bin?.id ?? ""}`}
              className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 text-sm pointer-coarse:min-h-11"
            >
              <span className="flex min-w-0 flex-1 basis-40 flex-col">
                <LotNumber
                  workspaceId={workspaceId}
                  lot={lot}
                  className="font-medium"
                />
                <span className="text-muted-foreground text-xs">
                  {[
                    lot.bin?.code ?? t("inventory:stock.item.noBin"),
                    lot.site?.name,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              {lot.expiresOn && (
                <span
                  className={
                    lot.expired || lot.nearExpiry
                      ? "text-warning-foreground text-xs"
                      : "text-muted-foreground text-xs"
                  }
                >
                  {lot.expired
                    ? t("lots:fields.expired", {
                        date: formatDay(lot.expiresOn, i18n.language),
                      })
                    : t("lots:fields.expires", {
                        date: formatDay(lot.expiresOn, i18n.language),
                      })}
                </span>
              )}
              {lot.status !== "available" && (
                <LotStatusBadge status={lot.status} />
              )}
              <span className="shrink-0 tabular-nums">
                {lot.onHand === null
                  ? t("inventory:scan.hidden")
                  : format(lot.onHand, lots.data.unit.code)}
              </span>
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

const MODES = ["none", "fixed", "on_receipt"] as const;
const POLICIES = ["block", "block_with_reason", "warn"] as const;

/** Shelf life, what happens after it, numbering and what is written on each. */
function LotRules({
  workspaceId,
  itemId,
  serial,
}: {
  workspaceId: string;
  itemId: string;
  serial: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const settings = useItemLotSettings(workspaceId, itemId);
  return (
    <RecordSection
      id={id}
      title={serial ? t("lots:item.rulesSerial") : t("lots:item.rules")}
    >
      {settings.isPending ? (
        <RowsSkeleton rows={3} />
      ) : !settings.data ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <RuleRows
          workspaceId={workspaceId}
          serial={serial}
          settings={settings.data}
        />
      )}
    </RecordSection>
  );
}

function RuleRows({
  workspaceId,
  serial,
  settings,
}: {
  workspaceId: string;
  serial: boolean;
  settings: ItemLotSettings;
}) {
  const { t } = useTranslation();
  const base = useId();
  const policies = useExpiredPolicyLabels();
  const { canUpdateItems } = useWorkspacePermission();
  const fixed = !canUpdateItems();
  const { update } = useItemLotSettingsActions(workspaceId, settings.item.id);
  const [numbering, setNumbering] = useState(false);
  /** Shown at once: the days are only saved together with the choice. */
  const [mode, setMode] = useState(settings.shelfLifeMode);
  const save = (input: UpdateItemLotSettingsInput) =>
    update.mutate(input, {
      onSuccess: (saved) => {
        setMode(saved.shelfLifeMode);
        toast.success(t("lots:settings.saved"));
      },
      onError: (caught) => {
        setMode(settings.shelfLifeMode);
        toast.error(inventoryErrorText(caught, t("lots:settings.failed")));
      },
    });
  const modes: Record<(typeof MODES)[number], string> = {
    none: t("lots:item.shelfLife.none"),
    fixed: t("lots:item.shelfLife.fixed"),
    on_receipt: t("lots:item.shelfLife.onReceipt"),
  };
  const expires = mode !== "none";
  return (
    <SettingsGroup>
      <SettingsRow
        label={t("lots:item.shelfLife.label")}
        htmlFor={`${base}-mode`}
        description={t("lots:item.shelfLife.hint")}
      >
        <div className="flex flex-wrap items-center gap-2">
          <OptionSelect
            id={`${base}-mode`}
            className="w-full sm:w-64"
            disabled={fixed}
            value={mode}
            options={MODES.map((value) => ({ value, label: modes[value] }))}
            onChange={(next) => {
              const chosen = MODES.find((known) => known === next);
              if (!chosen || chosen === mode) return;
              setMode(chosen);
              // A fixed shelf life needs its days first.
              if (chosen !== "fixed" || settings.shelfLifeDays) {
                save({ shelfLifeMode: chosen });
              }
            }}
          />
        </div>
      </SettingsRow>
      {mode === "fixed" && (
        <SettingsRow
          label={t("lots:item.shelfLife.days")}
          htmlFor={`${base}-days`}
        >
          <DaysInput
            id={`${base}-days`}
            disabled={fixed}
            min={1}
            max={36_500}
            value={settings.shelfLifeDays}
            onSave={(days) =>
              days !== null &&
              save({ shelfLifeMode: "fixed", shelfLifeDays: days })
            }
          />
        </SettingsRow>
      )}
      {expires && (
        <>
          <SettingsRow
            label={t("lots:settings.expired.label")}
            htmlFor={`${base}-policy`}
          >
            <OptionSelect
              id={`${base}-policy`}
              className="w-full sm:w-64"
              disabled={fixed}
              value={settings.expiredPolicy}
              noneLabel={t("lots:item.asWorkspace", {
                value: policies[settings.workspace.expiredPolicy],
              })}
              options={POLICIES.map((value) => ({
                value,
                label: policies[value],
              }))}
              onChange={(next) =>
                save({
                  expiredPolicy:
                    POLICIES.find((known) => known === next) ?? null,
                })
              }
            />
          </SettingsRow>
          <SettingsRow
            label={t("lots:settings.nearExpiry.label")}
            htmlFor={`${base}-near`}
            description={t("lots:item.nearExpiryHint", {
              count: settings.workspace.nearExpiryDays,
            })}
          >
            <DaysInput
              id={`${base}-near`}
              disabled={fixed}
              optional
              value={settings.nearExpiryDays}
              onSave={(nearExpiryDays) => save({ nearExpiryDays })}
            />
          </SettingsRow>
          <SettingsRow
            label={t("lots:item.expiryFromComponents")}
            htmlFor={`${base}-components`}
            description={t("lots:item.expiryFromComponentsHint")}
          >
            <Switch
              id={`${base}-components`}
              disabled={fixed || update.isPending}
              checked={settings.expiryFromComponents}
              onCheckedChange={(expiryFromComponents) =>
                save({ expiryFromComponents })
              }
            />
          </SettingsRow>
        </>
      )}
      <SettingsRow
        label={
          serial ? t("lots:item.ownSerialNumbers") : t("lots:item.ownNumbers")
        }
        htmlFor={`${base}-own`}
        description={t("records:numbering.nextIs", {
          number: settings.numbering.preview,
        })}
      >
        <Switch
          id={`${base}-own`}
          disabled={fixed || update.isPending}
          checked={settings.ownNumbers}
          onCheckedChange={(ownNumbers) => save({ ownNumbers })}
        />
      </SettingsRow>
      {settings.ownNumbers && !fixed && (
        <SettingsRow label={t("lots:item.numberFormat")}>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setNumbering(true)}
          >
            <Pencil aria-hidden />
            {t("records:numbering.edit")}
          </Button>
        </SettingsRow>
      )}
      <Properties
        workspaceId={workspaceId}
        settings={settings}
        serial={serial}
        fixed={fixed}
      />
      {numbering && (
        <SequenceDialog
          sequence={settings.numbering}
          name={settings.item.number}
          saving={update.isPending}
          onSave={(next, handlers) =>
            update.mutate({ numbering: next }, handlers)
          }
          onClose={() => setNumbering(false)}
        />
      )}
    </SettingsGroup>
  );
}

type Property = ItemLotSettings["properties"][number];
type PropertyDraft = Omit<Property, "id" | "options"> & {
  id?: string;
  /** One choice per line. */
  options: string;
};

const MAX_PROPERTIES = 20;
const TYPES = ["text", "number", "date", "boolean", "select"] as const;

function usePropertyTypeLabels(): Record<Property["type"], string> {
  const { t } = useTranslation();
  return {
    text: t("lots:item.property.types.text"),
    number: t("lots:item.property.types.number"),
    date: t("lots:item.property.types.date"),
    boolean: t("lots:item.property.types.boolean"),
    select: t("lots:item.property.types.select"),
  };
}

/** What is written down for each new lot, such as a heat number. */
function Properties({
  workspaceId,
  settings,
  serial,
  fixed,
}: {
  workspaceId: string;
  settings: ItemLotSettings;
  serial: boolean;
  fixed: boolean;
}) {
  const { t } = useTranslation();
  const types = usePropertyTypeLabels();
  const { saveProperties } = useItemLotSettingsActions(
    workspaceId,
    settings.item.id,
  );
  const preflight = usePreflight<ItemLotSettings>();
  const [editing, setEditing] = useState<PropertyDraft | null>(null);
  const { properties } = settings;

  const save = (
    next: SaveLotPropertiesInput["properties"],
    onSaved?: () => void,
  ) =>
    void preflight
      .run((acknowledgedWarnings) =>
        saveProperties.mutateAsync(
          { properties: next, acknowledgedWarnings },
          {
            onSuccess: () => {
              toast.success(t("lots:settings.saved"));
              onSaved?.();
            },
            onError: (caught) => {
              if (!readPreflight(caught)) {
                toast.error(
                  inventoryErrorText(caught, t("lots:settings.failed")),
                );
              }
            },
          },
        ),
      )
      // Shown by onError above.
      .catch(() => undefined);
  const describe = (problem: PostingProblem) => {
    const property = String(problem.values?.property ?? "");
    return problem.code === "lot_property_used"
      ? t("lots:item.property.used", {
          property,
          count: Number(problem.values?.count ?? 0),
        })
      : problem.code === "lot_property_type"
        ? t("lots:item.property.typeFixed", { property })
        : undefined;
  };

  return (
    <SettingsRow
      stacked
      label={
        serial
          ? t("lots:item.property.titleSerial")
          : t("lots:item.property.title")
      }
      description={t("lots:item.property.hint")}
    >
      <div className="flex w-full min-w-0 max-w-lg flex-col items-start gap-2">
        {properties.length > 0 && (
          <ul className="w-full divide-y divide-border rounded-md border border-border">
            {properties.map((property) => (
              <li
                key={property.id}
                className="flex min-h-10 min-w-0 items-center gap-2 px-3 py-1.5 text-sm"
              >
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-medium">
                    {property.label}
                  </span>
                  <span className="block text-muted-foreground text-xs">
                    {[
                      types[property.type],
                      property.required && t("lots:item.property.required"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {!fixed && (
                  <>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("lots:item.property.editNamed", {
                        property: property.label,
                      })}
                      title={t("lots:item.property.editNamed", {
                        property: property.label,
                      })}
                      onClick={() =>
                        setEditing({
                          ...property,
                          options: property.options.join("\n"),
                        })
                      }
                    >
                      <Pencil aria-hidden />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={t("lots:item.property.removeNamed", {
                        property: property.label,
                      })}
                      title={t("lots:item.property.removeNamed", {
                        property: property.label,
                      })}
                      disabled={preflight.pending}
                      onClick={() =>
                        save(properties.filter((row) => row !== property))
                      }
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {properties.length === 0 && fixed && (
          <p className="text-muted-foreground text-sm">
            {t("lots:item.property.none")}
          </p>
        )}
        {!fixed && properties.length < MAX_PROPERTIES && (
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setEditing({
                label: "",
                type: "text",
                options: "",
                required: false,
              })
            }
          >
            <Plus aria-hidden />
            {t("lots:item.property.add")}
          </Button>
        )}
      </div>
      {editing && (
        <PropertyDialog
          draft={editing}
          saving={preflight.pending}
          onClose={() => setEditing(null)}
          onSave={(next) =>
            save(
              next.id
                ? properties.map((row) =>
                    row.id === next.id ? { ...next, id: row.id } : row,
                  )
                : [...properties, next],
              () => setEditing(null),
            )
          }
        />
      )}
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </SettingsRow>
  );
}

function PropertyDialog({
  draft: initial,
  saving,
  onClose,
  onSave,
}: {
  draft: PropertyDraft;
  saving: boolean;
  onClose: () => void;
  onSave: (property: SaveLotPropertiesInput["properties"][number]) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const types = usePropertyTypeLabels();
  const [draft, setDraft] = useState(initial);
  const options = draft.options
    .split("\n")
    .map((option) => option.trim())
    .filter(Boolean);
  const ready =
    Boolean(draft.label.trim()) &&
    (draft.type !== "select" || options.length > 0);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready) return;
            onSave({
              ...(draft.id ? { id: draft.id } : {}),
              label: draft.label.trim(),
              type: draft.type,
              required: draft.required,
              options: draft.type === "select" ? options : [],
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {draft.id
                ? t("lots:item.property.edit")
                : t("lots:item.property.add")}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-label`}>
                {t("lots:item.property.name")}
              </Label>
              <Input
                id={`${id}-label`}
                autoFocus
                maxLength={80}
                placeholder={t("lots:item.property.namePlaceholder")}
                value={draft.label}
                onChange={(event) =>
                  setDraft({ ...draft, label: event.target.value })
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-type`}>
                {t("lots:item.property.type")}
              </Label>
              <OptionSelect
                id={`${id}-type`}
                value={draft.type}
                options={TYPES.map((value) => ({
                  value,
                  label: types[value],
                }))}
                onChange={(next) =>
                  setDraft({
                    ...draft,
                    type: TYPES.find((known) => known === next) ?? "text",
                  })
                }
              />
            </div>
            {draft.type === "select" && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-options`}>
                  {t("lots:item.property.options")}
                </Label>
                <Textarea
                  id={`${id}-options`}
                  rows={4}
                  value={draft.options}
                  onChange={(event) =>
                    setDraft({ ...draft, options: event.target.value })
                  }
                />
              </div>
            )}
            {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
            <label className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11">
              <Checkbox
                checked={draft.required}
                onCheckedChange={(checked) =>
                  setDraft({ ...draft, required: checked === true })
                }
              />
              {t("lots:item.property.requiredLabel")}
            </label>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={!ready} loading={saving}>
              {t("records:numbering.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
