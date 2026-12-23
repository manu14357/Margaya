import { ClipboardCheck, Plus, ShieldAlert, Tags, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type {
  InventorySettings,
  InventorySiteSettings,
  StorageRule,
  UpdateSettingsInput,
} from "@/fetchers/inventory/documents";
import { useInventorySettingsActions } from "@/hooks/mutations/inventory/use-document-mutations";
import {
  useInventorySettings,
  useInventorySiteSettings,
  useStockReasons,
  useStorageRules,
} from "@/hooks/queries/inventory/use-documents";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { inventoryErrorText } from "./count-errors";
import { HandlingUnitNumbering } from "./handling-unit-settings";
import { BinPicker } from "./pickers";
import { StorageRuleDialog } from "./storage-rule-dialog";
import { StorageTypeSettings } from "./storage-type-settings";

const ROW_SELECT = "w-full sm:w-64";
type NegativeStock = InventorySettings["defaultNegativeStock"];

function useNegativeStockLabels(): Record<NegativeStock, string> {
  const { t } = useTranslation();
  return {
    block: t("inventory:settings.negative.block"),
    warn: t("inventory:settings.negative.warn"),
    allow: t("inventory:settings.negative.allow"),
  };
}

const MODES: readonly NegativeStock[] = ["block", "warn", "allow"];

/** Says "Saved", or the server's reason why not. */
function useSaved() {
  const { t } = useTranslation();
  return {
    onSuccess: () => toast.success(t("inventory:settings.saved")),
    onError: (caught: unknown) =>
      toast.error(
        inventoryErrorText(caught, t("inventory:documents.toast.failed")),
      ),
  };
}

/** The stock rules of the workspace and its sites (admins). */
export function SettingsTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const settings = useInventorySettings(workspaceId);
  return (
    <div
      className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 pt-4 pb-12 md:px-6 md:pt-6"
      data-slot="settings-page"
      data-width="narrow"
    >
      {settings.isPending ? (
        <div
          role="status"
          aria-busy="true"
          aria-label={t("inventory:settings.loading")}
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-56 w-full rounded-lg" />
        </div>
      ) : !settings.data ? (
        <LoadError onRetry={() => void settings.refetch()} />
      ) : (
        <StockRules workspaceId={workspaceId} settings={settings.data} />
      )}
      <Sites workspaceId={workspaceId} />
      <Reasons workspaceId={workspaceId} />
      <StorageTypeSettings workspaceId={workspaceId} />
      <StorageRules workspaceId={workspaceId} />
      <HandlingUnitNumbering workspaceId={workspaceId} />
    </div>
  );
}

function StockRules({
  workspaceId,
  settings,
}: {
  workspaceId: string;
  settings: InventorySettings;
}) {
  const { t } = useTranslation();
  const base = useId();
  const modes = useNegativeStockLabels();
  const { update } = useInventorySettingsActions(workspaceId);
  const saved = useSaved();
  const projects = useGetProjects({ workspaceId });
  const shipsOrders = useWorkspaceApps(workspaceId).isEnabled("sales");
  const [tolerance, setTolerance] = useState(settings.overShipmentTolerancePct);
  const save = (input: UpdateSettingsInput) => update.mutate(input, saved);

  const projectList = (
    (projects.data ?? []) as {
      id: string;
      name: string;
      archivedAt?: unknown;
    }[]
  ).filter(
    (project) =>
      !project.archivedAt || project.id === settings.approvalProjectId,
  );

  const saveTolerance = () => {
    const text = tolerance.trim().replace(",", ".");
    if (!/^\d{1,3}(\.\d{1,4})?$/.test(text) || Number(text) > 100) {
      toast.error(t("inventory:settings.toleranceInvalid"));
      setTolerance(settings.overShipmentTolerancePct);
      return;
    }
    if (Number(text) !== Number(settings.overShipmentTolerancePct)) {
      save({ overShipmentTolerancePct: text });
    }
  };

  return (
    <SettingsSection
      title={t("inventory:settings.rulesTitle")}
      description={t("inventory:settings.rulesDescription")}
    >
      <SettingsGroup>
        <SettingsRow
          label={t("inventory:settings.negativeStock")}
          htmlFor={`${base}-negative`}
          description={t("inventory:settings.negativeStockHint")}
        >
          <OptionSelect
            id={`${base}-negative`}
            className={ROW_SELECT}
            value={settings.defaultNegativeStock}
            options={MODES.map((value) => ({ value, label: modes[value] }))}
            onChange={(next) =>
              next && save({ defaultNegativeStock: next as NegativeStock })
            }
          />
        </SettingsRow>
        {/* Only an order's shipments have an ordered quantity to go over. */}
        {shipsOrders && (
          <>
            <SettingsRow
              label={t("inventory:settings.tolerance")}
              htmlFor={`${base}-tolerance`}
              description={t("inventory:settings.toleranceHint")}
            >
              <div className="flex items-center gap-2">
                <Input
                  id={`${base}-tolerance`}
                  className="w-24"
                  inputMode="decimal"
                  value={tolerance}
                  onChange={(event) => setTolerance(event.target.value)}
                  onBlur={saveTolerance}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                  }}
                />
                <span className="text-muted-foreground text-sm">%</span>
              </div>
            </SettingsRow>
            <SettingsRow
              label={t("inventory:settings.withinTolerance")}
              htmlFor={`${base}-within`}
              description={t("inventory:settings.withinToleranceHint")}
            >
              <OptionSelect
                id={`${base}-within`}
                className={ROW_SELECT}
                value={settings.overShipmentWithinTolerance}
                options={[
                  { value: "warn", label: t("inventory:settings.within.warn") },
                  {
                    value: "silent",
                    label: t("inventory:settings.within.silent"),
                  },
                ]}
                onChange={(next) =>
                  next &&
                  save({
                    overShipmentWithinTolerance:
                      next === "silent" ? "silent" : "warn",
                  })
                }
              />
            </SettingsRow>
          </>
        )}
        <SettingsRow
          label={t("inventory:settings.approvalProject")}
          htmlFor={`${base}-project`}
          description={
            settings.adjustmentsNeedApproval
              ? t("inventory:settings.approvalProjectOn")
              : t("inventory:settings.approvalProjectOff")
          }
          note={
            settings.adjustmentsNeedApproval && !settings.approvalProjectId
              ? t("inventory:settings.approvalProjectMissing")
              : undefined
          }
        >
          <OptionSelect
            id={`${base}-project`}
            className={ROW_SELECT}
            value={settings.approvalProjectId}
            noneLabel={t("inventory:settings.noProject")}
            options={projectList.map((project) => ({
              value: project.id,
              label: project.name,
            }))}
            onChange={(next) => save({ approvalProjectId: next })}
          />
        </SettingsRow>
      </SettingsGroup>
    </SettingsSection>
  );
}

/** Per site: where goods arrive, where they wait, and its own stock rule. */
function Sites({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const sites = useInventorySiteSettings(workspaceId);
  return (
    <SettingsSection
      title={t("inventory:settings.sitesTitle")}
      description={t("inventory:settings.sitesDescription")}
    >
      {sites.isPending ? (
        <Skeleton className="h-40 w-full rounded-lg" />
      ) : !sites.data ? (
        <LoadError onRetry={() => void sites.refetch()} />
      ) : sites.data.sites.length === 0 ? (
        <SettingsEmptyState
          icon={<ClipboardCheck />}
          title={t("inventory:settings.noSites")}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {sites.data.sites.map((site) => (
            <SiteRows key={site.id} workspaceId={workspaceId} site={site} />
          ))}
        </div>
      )}
    </SettingsSection>
  );
}

function SiteRows({
  workspaceId,
  site,
}: {
  workspaceId: string;
  site: InventorySiteSettings;
}) {
  const { t } = useTranslation();
  const base = useId();
  const modes = useNegativeStockLabels();
  const { updateSite } = useInventorySettingsActions(workspaceId);
  const saved = useSaved();
  return (
    <section aria-labelledby={`${base}-name`} className="space-y-2">
      <h3 id={`${base}-name`} className="font-medium text-sm">
        {site.name}{" "}
        <span className="font-mono font-normal text-muted-foreground text-xs">
          {site.code}
        </span>
      </h3>
      <SettingsGroup>
        <SettingsRow
          label={t("inventory:settings.receivingBin")}
          htmlFor={`${base}-receiving`}
          description={t("inventory:settings.receivingBinHint")}
        >
          <BinPicker
            id={`${base}-receiving`}
            className={ROW_SELECT}
            workspaceId={workspaceId}
            siteId={site.id}
            value={site.receivingBin?.id ?? null}
            noneLabel={t("inventory:settings.noBin")}
            onChange={(receivingBinId) =>
              updateSite.mutate({ siteId: site.id, receivingBinId }, saved)
            }
          />
        </SettingsRow>
        <SettingsRow
          label={t("inventory:settings.inspectionBin")}
          htmlFor={`${base}-inspection`}
          description={t("inventory:settings.inspectionBinHint")}
        >
          <BinPicker
            id={`${base}-inspection`}
            className={ROW_SELECT}
            workspaceId={workspaceId}
            siteId={site.id}
            value={site.inspectionBin?.id ?? null}
            noneLabel={t("inventory:settings.noBin")}
            onChange={(inspectionBinId) =>
              updateSite.mutate({ siteId: site.id, inspectionBinId }, saved)
            }
          />
        </SettingsRow>
        <SettingsRow
          label={t("inventory:settings.rejectBin")}
          htmlFor={`${base}-reject`}
          description={t("inventory:settings.rejectBinHint")}
        >
          <BinPicker
            id={`${base}-reject`}
            className={ROW_SELECT}
            workspaceId={workspaceId}
            siteId={site.id}
            value={site.rejectBin?.id ?? null}
            noneLabel={t("inventory:settings.noBin")}
            onChange={(rejectBinId) =>
              updateSite.mutate({ siteId: site.id, rejectBinId }, saved)
            }
          />
        </SettingsRow>
        <SettingsRow
          label={t("inventory:settings.negativeStock")}
          htmlFor={`${base}-negative`}
          description={t("inventory:settings.siteNegativeHint")}
        >
          <OptionSelect
            id={`${base}-negative`}
            className={ROW_SELECT}
            value={site.negativeStock}
            noneLabel={t("inventory:settings.workspaceRule")}
            options={MODES.map((value) => ({ value, label: modes[value] }))}
            onChange={(next) =>
              updateSite.mutate(
                {
                  siteId: site.id,
                  negativeStock: next as NegativeStock | null,
                },
                saved,
              )
            }
          />
        </SettingsRow>
      </SettingsGroup>
    </section>
  );
}

/** Why stock is adjusted or scrapped. One that was used can only be off. */
function Reasons({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const base = useId();
  const reasons = useStockReasons(workspaceId);
  const { createReason, updateReason, deleteReason } =
    useInventorySettingsActions(workspaceId);
  const { onError } = useSaved();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"adjust" | "scrap">("adjust");
  const rows = reasons.data?.reasons ?? [];
  const kinds = {
    adjust: t("inventory:settings.reasonKind.adjust"),
    scrap: t("inventory:settings.reasonKind.scrap"),
  };
  return (
    <SettingsSection
      title={t("inventory:settings.reasonsTitle")}
      description={t("inventory:settings.reasonsDescription")}
    >
      {reasons.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : reasons.isError ? (
        <LoadError onRetry={() => void reasons.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState
          icon={<Tags />}
          title={t("inventory:settings.noReasons")}
        />
      ) : (
        <SettingsGroup>
          {rows.map((reason) => (
            <div
              key={reason.id}
              className="flex min-h-12 items-center gap-x-3 px-4 py-2"
            >
              <span
                className={
                  reason.active
                    ? "min-w-0 flex-1 break-words font-medium text-sm"
                    : "min-w-0 flex-1 break-words text-muted-foreground text-sm"
                }
              >
                {reason.name}
              </span>
              {reason.kind === "scrap" && (
                <Badge variant="secondary">{kinds.scrap}</Badge>
              )}
              <Switch
                checked={reason.active}
                aria-label={t("inventory:settings.reasonActive", {
                  name: reason.name,
                })}
                onCheckedChange={(active) =>
                  updateReason.mutate(
                    { reasonId: reason.id, active: active === true },
                    { onError },
                  )
                }
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("inventory:settings.deleteNamed", {
                  name: reason.name,
                })}
                title={t("inventory:settings.deleteNamed", {
                  name: reason.name,
                })}
                onClick={() => deleteReason.mutate(reason.id, { onError })}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </SettingsGroup>
      )}
      <form
        className="flex flex-col gap-2 min-[480px]:flex-row min-[480px]:items-center"
        onSubmit={(event) => {
          event.preventDefault();
          if (!name.trim()) return;
          createReason.mutate(
            { kind, name: name.trim() },
            { onSuccess: () => setName(""), onError },
          );
        }}
      >
        <label htmlFor={`${base}-reason`} className="sr-only">
          {t("inventory:settings.reasonName")}
        </label>
        <Input
          id={`${base}-reason`}
          required
          maxLength={100}
          value={name}
          placeholder={t("inventory:settings.reasonPlaceholder")}
          onChange={(event) => setName(event.target.value)}
          className="min-[480px]:max-w-72 min-[480px]:flex-1"
        />
        <OptionSelect
          className="min-[480px]:w-44"
          label={t("inventory:settings.reasonKindLabel")}
          value={kind}
          options={[
            { value: "adjust", label: kinds.adjust },
            { value: "scrap", label: kinds.scrap },
          ]}
          onChange={(next) => setKind(next === "scrap" ? "scrap" : "adjust")}
        />
        <Button
          type="submit"
          variant="outline"
          loading={createReason.isPending}
          disabled={!name.trim()}
        >
          <Plus aria-hidden />
          {t("inventory:settings.addReason")}
        </Button>
      </form>
    </SettingsSection>
  );
}

/** Which items need which kind of place, as a warning or a stop. */
function StorageRules({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const rules = useStorageRules(workspaceId);
  const { updateRule, deleteRule } = useInventorySettingsActions(workspaceId);
  const { onError } = useSaved();
  const [editing, setEditing] = useState<StorageRule | "new" | null>(null);
  const rows = rules.data?.rules ?? [];
  return (
    <SettingsSection
      title={t("inventory:settings.storageTitle")}
      description={t("inventory:settings.storageDescription")}
      actions={
        <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
          <Plus aria-hidden />
          {t("inventory:settings.addRule")}
        </Button>
      }
    >
      {rules.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : rules.isError ? (
        <LoadError onRetry={() => void rules.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState
          icon={<ShieldAlert />}
          title={t("inventory:settings.noRules")}
        />
      ) : (
        <SettingsGroup>
          {rows.map((rule) => (
            <div
              key={rule.id}
              className="flex min-h-14 items-center gap-x-3 px-4 py-2"
            >
              <button
                type="button"
                className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => setEditing(rule)}
              >
                <span className="block break-words font-medium text-sm">
                  {rule.name}
                </span>
                <span className="block break-words text-muted-foreground text-xs">
                  {t("inventory:settings.ruleText", {
                    target:
                      rule.item?.label ??
                      rule.category?.name ??
                      t("inventory:settings.ruleNothing"),
                    types: rule.storageTypes.join(", "),
                  })}
                </span>
              </button>
              <Badge variant={rule.severity === "block" ? "error" : "warning"}>
                {rule.severity === "block"
                  ? t("inventory:settings.severity.block")
                  : t("inventory:settings.severity.warn")}
              </Badge>
              <Switch
                checked={rule.active}
                aria-label={t("inventory:settings.ruleActive", {
                  name: rule.name,
                })}
                onCheckedChange={(active) =>
                  updateRule.mutate(
                    { ruleId: rule.id, active: active === true },
                    { onError },
                  )
                }
              />
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("inventory:settings.deleteNamed", {
                  name: rule.name,
                })}
                title={t("inventory:settings.deleteNamed", { name: rule.name })}
                onClick={() => deleteRule.mutate(rule.id, { onError })}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </SettingsGroup>
      )}
      <StorageRuleDialog
        workspaceId={workspaceId}
        rule={editing === "new" ? null : editing}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </SettingsSection>
  );
}
