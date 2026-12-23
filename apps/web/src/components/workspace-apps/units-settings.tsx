import {
  UNIT_DIMENSIONS,
  UNIT_MAX_DECIMALS,
  type UnitDimension,
  type UnitSystem,
} from "@margaya/apps";
import { ArrowRightLeft, Pencil, Plus, Ruler, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsReadOnlyNotice,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { Unit, UnitConversion } from "@/fetchers/unit/unit";
import {
  useCreateConversion,
  useCreateUnit,
  useDeleteConversion,
  useDeleteUnit,
  useSetUnitSystem,
  useUpdateConversion,
  useUpdateUnit,
} from "@/hooks/mutations/unit/use-unit-mutations";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";
import { activeUnitSystem, unitDisplayName } from "@/lib/workspace-apps";

const DIMENSION_KEYS: Record<UnitDimension, string> = {
  count: "apps:units.dimension.count",
  length: "apps:units.dimension.length",
  mass: "apps:units.dimension.mass",
  volume: "apps:units.dimension.volume",
  area: "apps:units.dimension.area",
  time: "apps:units.dimension.time",
};

type Deleting =
  | { kind: "unit"; unit: Unit }
  | { kind: "conversion"; conversion: UnitConversion; label: string };

/** Settings → Units: the units quantities are counted in, and conversions. */
export function UnitsSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const units = useUnits(workspaceId);
  const setSystem = useSetUnitSystem(workspaceId);
  const updateUnit = useUpdateUnit(workspaceId);
  const deleteUnit = useDeleteUnit(workspaceId);
  const deleteConversion = useDeleteConversion(workspaceId);
  const [editingUnit, setEditingUnit] = useState<Unit | "new" | null>(null);
  const [editingConversion, setEditingConversion] = useState<
    UnitConversion | "new" | null
  >(null);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  const systemId = useId();

  const list = units.data;
  const byId = useMemo(
    () => new Map((list?.units ?? []).map((unit) => [unit.id, unit])),
    [list],
  );
  const name = (unit: Unit) => unitDisplayName(unit, t);
  const label = (unit: Unit | undefined) =>
    unit ? `${name(unit)} (${unit.code})` : "?";
  const system = list ? activeUnitSystem(list.units) : "mixed";

  const changeSystem = (next: UnitSystem) =>
    setSystem.mutate(next, {
      onSuccess: () => toast.success(t("apps:units.systemChanged")),
      onError: () => toast.error(t("apps:units.saveFailed")),
    });

  const toggleActive = (unit: Unit, active: boolean) =>
    updateUnit.mutate(
      { unitId: unit.id, json: { active } },
      { onError: () => toast.error(t("apps:units.saveFailed")) },
    );

  const confirmDelete = () => {
    if (!deleting) return;
    const onError = (error: unknown) => {
      setDeleting(null);
      toast.error(
        error instanceof HttpError && error.status === 409
          ? t("apps:units.inUse")
          : t("apps:units.deleteFailed"),
      );
    };
    const onSuccess = () => {
      setDeleting(null);
      toast.success(t("apps:units.deleted"));
    };
    if (deleting.kind === "unit") {
      deleteUnit.mutate(deleting.unit.id, { onSuccess, onError });
    } else {
      deleteConversion.mutate(deleting.conversion.id, { onSuccess, onError });
    }
  };

  if (units.isPending) {
    return (
      <SettingsGroup>
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-center gap-3 px-4 py-3">
            <Skeleton className="h-4 w-12" />
            <Skeleton className="h-4 flex-1" />
          </div>
        ))}
      </SettingsGroup>
    );
  }
  if (units.isError || !list) {
    return (
      <SettingsGroup>
        <SettingsGroupMessage tone="error">
          {t("apps:units.loadError")}{" "}
          <Button variant="link" size="xs" onClick={() => void units.refetch()}>
            {t("apps:gate.retry")}
          </Button>
        </SettingsGroupMessage>
      </SettingsGroup>
    );
  }

  return (
    <>
      {!canManage && (
        <SettingsReadOnlyNotice>
          {t("apps:units.readOnly")}
        </SettingsReadOnlyNotice>
      )}

      <SettingsSection title={t("apps:units.systemTitle")}>
        <SettingsGroup>
          <SettingsRow
            label={t("apps:units.systemLabel")}
            description={t("apps:units.systemDescription")}
            htmlFor={systemId}
          >
            <Select
              value={system}
              onValueChange={(value) => {
                if (value === "metric" || value === "imperial")
                  changeSystem(value);
              }}
              disabled={!canManage || setSystem.isPending}
            >
              <SelectTrigger id={systemId} className="w-full sm:w-44">
                <SelectValue>
                  {system === "metric"
                    ? t("apps:units.metric")
                    : system === "imperial"
                      ? t("apps:units.imperial")
                      : t("apps:units.mixed")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="metric">{t("apps:units.metric")}</SelectItem>
                <SelectItem value="imperial">
                  {t("apps:units.imperial")}
                </SelectItem>
              </SelectContent>
            </Select>
          </SettingsRow>
        </SettingsGroup>
      </SettingsSection>

      <SettingsSection
        title={t("apps:units.listTitle")}
        description={t("apps:units.listDescription")}
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setEditingUnit("new")}>
              <Plus aria-hidden />
              {t("apps:units.add")}
            </Button>
          ) : undefined
        }
      >
        {list.units.length === 0 ? (
          <SettingsEmptyState
            icon={<Ruler aria-hidden />}
            title={t("apps:units.emptyTitle")}
          />
        ) : (
          UNIT_DIMENSIONS.map((dimension) => {
            const rows = list.units.filter(
              (unit) => unit.dimension === dimension,
            );
            if (rows.length === 0) return null;
            return (
              <div key={dimension} className="space-y-2">
                <h3 className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
                  {t(DIMENSION_KEYS[dimension])}
                </h3>
                <SettingsGroup>
                  <ul aria-label={t(DIMENSION_KEYS[dimension])}>
                    {rows.map((unit) => (
                      <li
                        key={unit.id}
                        className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
                      >
                        {/* Phones: code and name, then the details under
                            the name; wider: one line. */}
                        <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-3">
                          <div className="flex min-w-0 items-center gap-2 sm:flex-1">
                            <code className="w-12 shrink-0 truncate font-mono text-muted-foreground text-xs">
                              {unit.code}
                            </code>
                            <span
                              className={cn(
                                "min-w-0 truncate text-sm",
                                !unit.active && "text-muted-foreground",
                              )}
                            >
                              {name(unit)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 ps-14 text-muted-foreground text-xs sm:shrink-0 sm:ps-0">
                            <span className="whitespace-nowrap">
                              {t("apps:units.decimalsValue", {
                                count: unit.decimals,
                              })}
                            </span>
                            {!unit.standardCode && (
                              <Badge variant="outline" size="sm">
                                {t("apps:units.custom")}
                              </Badge>
                            )}
                          </div>
                        </div>
                        <Switch
                          checked={unit.active}
                          disabled={!canManage || unit.protected}
                          onCheckedChange={(next) => toggleActive(unit, next)}
                          aria-label={t("apps:units.activeAria", {
                            unit: name(unit),
                          })}
                        />
                        {canManage && (
                          // Fixed width keeps the switches lined up when a
                          // protected unit has no delete button.
                          <div className="flex min-w-17 shrink-0 items-center gap-1 sm:min-w-15">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("apps:units.editAria", {
                                unit: name(unit),
                              })}
                              onClick={() => setEditingUnit(unit)}
                            >
                              <Pencil aria-hidden />
                            </Button>
                            {!unit.protected && (
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="text-muted-foreground hover:text-destructive-foreground"
                                aria-label={t("apps:units.deleteAria", {
                                  unit: name(unit),
                                })}
                                onClick={() =>
                                  setDeleting({ kind: "unit", unit })
                                }
                              >
                                <Trash2 aria-hidden />
                              </Button>
                            )}
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </SettingsGroup>
              </div>
            );
          })
        )}
      </SettingsSection>

      <SettingsSection
        title={t("apps:units.conversionsTitle")}
        description={t("apps:units.conversionsDescription")}
        actions={
          canManage ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditingConversion("new")}
            >
              <Plus aria-hidden />
              {t("apps:units.addConversion")}
            </Button>
          ) : undefined
        }
      >
        {list.conversions.length === 0 ? (
          <SettingsEmptyState
            icon={<ArrowRightLeft aria-hidden />}
            title={t("apps:units.conversionsEmpty")}
          />
        ) : (
          <SettingsGroup>
            <ul aria-label={t("apps:units.conversionsTitle")}>
              {list.conversions.map((conversion) => {
                const from = byId.get(conversion.fromUnitId);
                const to = byId.get(conversion.toUnitId);
                const text = t("apps:units.conversionLine", {
                  from: from?.code ?? "?",
                  factor: conversion.factor,
                  to: to?.code ?? "?",
                });
                return (
                  <li
                    key={conversion.id}
                    className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0"
                  >
                    <span className="min-w-0 flex-1 font-mono text-sm">
                      {text}
                    </span>
                    {canManage && (
                      <div className="flex items-center gap-1">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={t("apps:units.editConversionAria", {
                            conversion: text,
                          })}
                          onClick={() => setEditingConversion(conversion)}
                        >
                          <Pencil aria-hidden />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive-foreground"
                          aria-label={t("apps:units.deleteConversionAria", {
                            conversion: text,
                          })}
                          onClick={() =>
                            setDeleting({
                              kind: "conversion",
                              conversion,
                              label: text,
                            })
                          }
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </SettingsGroup>
        )}
      </SettingsSection>

      {editingUnit !== null && (
        <UnitDialog
          workspaceId={workspaceId}
          unit={editingUnit === "new" ? null : editingUnit}
          onClose={() => setEditingUnit(null)}
        />
      )}
      {editingConversion !== null && (
        <ConversionDialog
          workspaceId={workspaceId}
          conversion={editingConversion === "new" ? null : editingConversion}
          units={list.units}
          label={label}
          onClose={() => setEditingConversion(null)}
        />
      )}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {deleting?.kind === "unit"
                ? t("apps:units.deleteUnitTitle", { unit: name(deleting.unit) })
                : t("apps:units.deleteConversionTitle", {
                    conversion: deleting?.label ?? "",
                  })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {deleting?.kind === "unit"
                ? t("apps:units.deleteUnitDescription")
                : t("apps:units.deleteConversionDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("apps:settings.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={deleteUnit.isPending || deleteConversion.isPending}
              onClick={confirmDelete}
            >
              {t("apps:units.delete")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function saveError(t: (key: string) => string, caught: unknown): string {
  if (caught instanceof HttpError && caught.status === 409) {
    return t("apps:units.taken");
  }
  if (caught instanceof HttpError && caught.status === 400) {
    return t("apps:units.invalid");
  }
  return t("apps:units.saveFailed");
}

function UnitDialog({
  workspaceId,
  unit,
  onClose,
}: {
  workspaceId: string;
  unit: Unit | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateUnit(workspaceId);
  const update = useUpdateUnit(workspaceId);
  const [code, setCode] = useState(unit?.code ?? "");
  const [unitName, setUnitName] = useState(
    unit ? unitDisplayName(unit, t) : "",
  );
  const [dimension, setDimension] = useState<UnitDimension>(
    unit?.dimension ?? "count",
  );
  const [decimals, setDecimals] = useState(String(unit?.decimals ?? 0));
  const [error, setError] = useState<string | null>(null);
  const ids = {
    code: useId(),
    name: useId(),
    dimension: useId(),
    decimals: useId(),
    decimalsHint: useId(),
  };
  const locked = unit?.protected ?? false;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const places = Number(decimals);
    try {
      if (unit) {
        const json: { code?: string; name?: string; decimals?: number } = {
          decimals: places,
        };
        if (!locked) {
          json.code = code.trim();
          // Keep the stored (English) name when the translated one is unchanged.
          if (unitName.trim() !== unitDisplayName(unit, t)) {
            json.name = unitName.trim();
          }
        }
        await update.mutateAsync({ unitId: unit.id, json });
      } else {
        await create.mutateAsync({
          code: code.trim(),
          name: unitName.trim(),
          dimension,
          decimals: places,
        });
      }
      toast.success(unit ? t("apps:units.saved") : t("apps:units.created"));
      onClose();
    } catch (caught) {
      setError(saveError(t, caught));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {unit ? t("apps:units.editTitle") : t("apps:units.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("apps:units.formDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-[7rem_1fr]">
              <div className="space-y-1.5">
                <Label htmlFor={ids.code}>{t("apps:units.code")}</Label>
                <Input
                  id={ids.code}
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                  maxLength={10}
                  required
                  disabled={locked}
                  autoFocus={!locked}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.name}>{t("apps:units.name")}</Label>
                <Input
                  id={ids.name}
                  value={unitName}
                  onChange={(event) => setUnitName(event.target.value)}
                  maxLength={50}
                  required
                  disabled={locked}
                />
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.dimension}>
                  {t("apps:units.dimensionLabel")}
                </Label>
                <Select
                  value={dimension}
                  onValueChange={(value) => {
                    const next = UNIT_DIMENSIONS.find((item) => item === value);
                    if (next) setDimension(next);
                  }}
                  disabled={unit !== null}
                >
                  <SelectTrigger id={ids.dimension} className="w-full">
                    <SelectValue>{t(DIMENSION_KEYS[dimension])}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {UNIT_DIMENSIONS.map((item) => (
                      <SelectItem key={item} value={item}>
                        {t(DIMENSION_KEYS[item])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.decimals}>{t("apps:units.decimals")}</Label>
                <Input
                  id={ids.decimals}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={UNIT_MAX_DECIMALS}
                  step={1}
                  value={decimals}
                  onChange={(event) => setDecimals(event.target.value)}
                  required
                  aria-describedby={ids.decimalsHint}
                />
                <p
                  id={ids.decimalsHint}
                  className="text-muted-foreground text-xs"
                >
                  {t("apps:units.decimalsHint")}
                </p>
              </div>
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("apps:settings.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending || update.isPending}
            >
              {unit ? t("apps:units.save") : t("apps:units.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ConversionDialog({
  workspaceId,
  conversion,
  units,
  label,
  onClose,
}: {
  workspaceId: string;
  conversion: UnitConversion | null;
  units: Unit[];
  label: (unit: Unit | undefined) => string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const create = useCreateConversion(workspaceId);
  const update = useUpdateConversion(workspaceId);
  const [fromId, setFromId] = useState(conversion?.fromUnitId ?? "");
  const [toId, setToId] = useState(conversion?.toUnitId ?? "");
  const [factor, setFactor] = useState(conversion?.factor ?? "");
  const [error, setError] = useState<string | null>(null);
  const ids = { from: useId(), to: useId(), factor: useId(), hint: useId() };
  const from = units.find((unit) => unit.id === fromId);
  const to = units.find((unit) => unit.id === toId);
  // Only units of the same kind convert; the server refuses the rest too.
  const targets = units.filter(
    (unit) =>
      unit.id !== fromId && (!from || unit.dimension === from.dimension),
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      if (conversion) {
        await update.mutateAsync({
          conversionId: conversion.id,
          factor: typedDecimal(factor),
        });
      } else {
        await create.mutateAsync({
          fromUnitId: fromId,
          toUnitId: toId,
          factor: typedDecimal(factor),
        });
      }
      toast.success(t("apps:units.saved"));
      onClose();
    } catch (caught) {
      setError(saveError(t, caught));
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {conversion
                ? t("apps:units.editConversionTitle")
                : t("apps:units.addConversionTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("apps:units.conversionFormDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.from}>{t("apps:units.from")}</Label>
                <Select
                  value={fromId}
                  onValueChange={(value) => {
                    setFromId(value ?? "");
                    setToId("");
                  }}
                  disabled={conversion !== null}
                >
                  <SelectTrigger id={ids.from} className="w-full">
                    <SelectValue>
                      {from ? label(from) : t("apps:units.pickUnit")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {units.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {label(unit)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.to}>{t("apps:units.to")}</Label>
                <Select
                  value={toId}
                  onValueChange={(value) => setToId(value ?? "")}
                  disabled={conversion !== null || !from}
                >
                  <SelectTrigger id={ids.to} className="w-full">
                    <SelectValue>
                      {to ? label(to) : t("apps:units.pickUnit")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {targets.map((unit) => (
                      <SelectItem key={unit.id} value={unit.id}>
                        {label(unit)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.factor}>{t("apps:units.factor")}</Label>
              <Input
                id={ids.factor}
                value={factor}
                onChange={(event) => setFactor(event.target.value)}
                inputMode="decimal"
                pattern="\d{1,12}([.,]\d{1,12})?"
                required
                aria-describedby={ids.hint}
              />
              <p id={ids.hint} className="text-muted-foreground text-xs">
                {from && to
                  ? t("apps:units.conversionLine", {
                      from: from.code,
                      factor: factor || "…",
                      to: to.code,
                    })
                  : t("apps:units.factorHint")}
              </p>
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("apps:settings.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending || update.isPending}
              disabled={!conversion && (!fromId || !toId)}
            >
              {conversion
                ? t("apps:units.save")
                : t("apps:units.addConversion")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
