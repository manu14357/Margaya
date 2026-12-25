import { useNavigate } from "@tanstack/react-router";
import { CalendarX, Plus, ShieldAlert } from "lucide-react";
import { useDeferredValue, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarLabel } from "@/components/common/header/top-bar-label";
import { PageActions } from "@/components/common/page-actions";
import {
  type PurchaseItem,
  PurchaseItemPicker,
} from "@/components/purchasing/purchase-item-picker";
import { Button } from "@/components/ui/button";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  RiskBand,
  RiskKind,
  RiskListQuery,
  RiskStatus,
} from "@/fetchers/quality/risks";
import {
  useCreateFmea,
  useCreateRisk,
} from "@/hooks/mutations/quality/use-risks-mutations";
import { useFmeas, useRisks } from "@/hooks/queries/quality/use-risks";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { OperationSelect } from "../operation-select";
import {
  FilterSelect,
  ListRow,
  ListToolbar,
  ToolbarSearch,
} from "../quality-list";
import {
  errorText,
  QualityEmpty,
  QualityLoadError,
  QualityRowsSkeleton,
  shortDate,
} from "../quality-states";
import { MetaLine } from "../quality-ui";
import {
  RISK_BANDS,
  RISK_KINDS,
  RISK_STATUSES,
  RiskBandChip,
  ScoreSelect,
  useImpactScale,
  useRiskLabels,
} from "./risk-ui";

type View = "risks" | "fmeas";
type StatusFilter = RiskStatus | "active" | "all" | "overdue";

/**
 * The risk register, and the failure mode analyses (FMEA) of items and
 * operations. One list at a time: "Show" switches between them.
 */
export function RisksTab({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const labels = useRiskLabels();
  const can = useWorkspacePermission();
  const mayCreate = !can.isCheckingPermissions && can.canCreateRisks();
  const [view, setView] = useState<View>("risks");
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const [status, setStatus] = useState<StatusFilter>("active");
  const [band, setBand] = useState<RiskBand | "all">("all");
  const [kind, setKind] = useState<RiskKind | "all">("all");
  const [creating, setCreating] = useState(false);
  const newLabel =
    view === "risks" ? t("quality:risks.new") : t("quality:fmea.new");
  const onNew = mayCreate ? () => setCreating(true) : undefined;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListToolbar>
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={
            view === "risks"
              ? t("quality:risks.search")
              : t("quality:fmea.search")
          }
        />
        <FilterSelect<View>
          label={t("quality:risks.show")}
          value={view}
          onChange={setView}
          options={[
            { value: "risks", label: t("quality:tabs.risks") },
            { value: "fmeas", label: t("quality:fmea.plural") },
          ]}
        />
        {view === "risks" && (
          <>
            <FilterSelect<StatusFilter>
              label={t("quality:risks.statusFilter")}
              value={status}
              onChange={setStatus}
              options={[
                { value: "active", label: t("quality:risks.filter.active") },
                { value: "overdue", label: t("quality:risks.filter.overdue") },
                ...RISK_STATUSES.map((value) => ({
                  value,
                  label: labels.status[value],
                })),
                { value: "all", label: t("quality:risks.filter.allStatuses") },
              ]}
            />
            <FilterSelect<RiskKind | "all">
              label={t("quality:risks.typeFilter")}
              value={kind}
              onChange={setKind}
              options={[
                { value: "all", label: t("quality:risks.filter.allTypes") },
                ...RISK_KINDS.map((value) => ({
                  value,
                  label: labels.type[value],
                })),
              ]}
            />
            <FilterSelect<RiskBand | "all">
              label={t("quality:risks.bandFilter")}
              value={band}
              onChange={setBand}
              options={[
                { value: "all", label: t("quality:risks.filter.allBands") },
                ...RISK_BANDS.map((value) => ({
                  value,
                  label: labels.band[value],
                })),
              ]}
            />
          </>
        )}
      </ListToolbar>
      {onNew && (
        <PageActions>
          <Button
            size="xs"
            className="gap-1"
            aria-label={newLabel}
            data-tip="page.primary"
            onClick={onNew}
          >
            <Plus aria-hidden className="size-3" />
            <TopBarLabel className="hidden sm:inline">{newLabel}</TopBarLabel>
          </Button>
        </PageActions>
      )}
      {view === "risks" ? (
        <RiskList
          workspaceId={workspaceId}
          q={q}
          status={status}
          band={band}
          kind={kind}
          onNew={onNew}
        />
      ) : (
        <FmeaList workspaceId={workspaceId} q={q} onNew={onNew} />
      )}
      {mayCreate && view === "risks" && (
        <NewRiskDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
      {mayCreate && view === "fmeas" && (
        <NewFmeaDialog
          workspaceId={workspaceId}
          open={creating}
          onOpenChange={setCreating}
        />
      )}
    </div>
  );
}

function RiskList({
  workspaceId,
  q,
  status,
  band,
  kind,
  onNew,
}: {
  workspaceId: string;
  q: string;
  status: StatusFilter;
  band: RiskBand | "all";
  kind: RiskKind | "all";
  onNew?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useRiskLabels();
  const query: RiskListQuery = {
    ...(q ? { q } : {}),
    ...(status === "overdue"
      ? { overdue: "true" as const }
      : status !== "all"
        ? { status }
        : {}),
    ...(band !== "all" ? { band } : {}),
    ...(kind !== "all" ? { kind } : {}),
  };
  const risks = useRisks(workspaceId, query);
  const rows = risks.data?.risks ?? [];
  const filtered =
    Boolean(q) || status !== "active" || band !== "all" || kind !== "all";
  if (risks.isPending) return <QualityRowsSkeleton />;
  if (risks.isError) {
    return <QualityLoadError onRetry={() => void risks.refetch()} />;
  }
  if (rows.length === 0) {
    return filtered ? (
      <QualityEmpty
        icon={<ShieldAlert aria-hidden />}
        title={t("quality:risks.emptyFilteredTitle")}
        description={t("quality:risks.emptyFilteredDescription")}
      />
    ) : (
      <QualityEmpty
        icon={<ShieldAlert aria-hidden />}
        title={t("quality:risks.emptyTitle")}
        description={t("quality:risks.emptyDescription")}
        action={
          onNew && (
            <Button size="sm" onClick={onNew}>
              <Plus aria-hidden />
              {t("quality:risks.new")}
            </Button>
          )
        }
      />
    );
  }
  return (
    <ul aria-label={t("quality:tabs.risks")}>
      {rows.map((risk) => (
        <li key={risk.id}>
          <ListRow
            number={risk.number}
            title={risk.title}
            muted={risk.status === "closed"}
            onClick={() =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality/risks/$riskId",
                params: { workspaceId, riskId: risk.id },
              })
            }
            meta={
              <>
                <RiskBandChip
                  band={risk.band}
                  score={risk.score}
                  kind={risk.kind}
                />
                <MetaLine
                  parts={[
                    labels.status[risk.status],
                    risk.target?.label,
                    risk.owner?.name,
                    risk.reviewDate &&
                      (risk.overdue ? (
                        <span className="inline-flex items-center gap-1 font-medium text-destructive-foreground">
                          <CalendarX aria-hidden className="size-3" />
                          {t("quality:risks.reviewOverdue", {
                            date: shortDate(
                              `${risk.reviewDate}T00:00:00`,
                              i18n.language,
                            ),
                          })}
                        </span>
                      ) : (
                        t("quality:risks.reviewOn", {
                          date: shortDate(
                            `${risk.reviewDate}T00:00:00`,
                            i18n.language,
                          ),
                        })
                      )),
                  ]}
                />
              </>
            }
          />
        </li>
      ))}
    </ul>
  );
}

function FmeaList({
  workspaceId,
  q,
  onNew,
}: {
  workspaceId: string;
  q: string;
  onNew?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const labels = useRiskLabels();
  const fmeas = useFmeas(workspaceId, q ? { q } : {});
  const rows = fmeas.data?.fmeas ?? [];
  if (fmeas.isPending) return <QualityRowsSkeleton />;
  if (fmeas.isError) {
    return <QualityLoadError onRetry={() => void fmeas.refetch()} />;
  }
  if (rows.length === 0) {
    return q ? (
      <QualityEmpty
        icon={<ShieldAlert aria-hidden />}
        title={t("quality:fmea.emptyFilteredTitle")}
        description={t("quality:fmea.emptyFilteredDescription")}
      />
    ) : (
      <QualityEmpty
        icon={<ShieldAlert aria-hidden />}
        title={t("quality:fmea.emptyTitle")}
        description={t("quality:fmea.emptyDescription")}
        action={
          onNew && (
            <Button size="sm" onClick={onNew}>
              <Plus aria-hidden />
              {t("quality:fmea.new")}
            </Button>
          )
        }
      />
    );
  }
  return (
    <ul aria-label={t("quality:fmea.plural")}>
      {rows.map((fmea) => (
        <li key={fmea.id}>
          <ListRow
            number={fmea.number}
            title={fmea.title}
            onClick={() =>
              void navigate({
                to: "/dashboard/workspace/$workspaceId/quality/fmea/$fmeaId",
                params: { workspaceId, fmeaId: fmea.id },
              })
            }
            meta={
              <MetaLine
                parts={[
                  labels.kind[fmea.kind],
                  fmea.item?.number,
                  fmea.operation?.name,
                  t("quality:fmea.rowCount", { count: fmea.rowCount }),
                  fmea.topRpn !== null &&
                    t("quality:fmea.topRpn", { value: fmea.topRpn }),
                  shortDate(fmea.updatedAt, i18n.language),
                ]}
              />
            }
          />
        </li>
      ))}
    </ul>
  );
}

/** What a new risk is about when it starts from a record's page. */
export type NewRiskTarget =
  | { targetType: "item"; itemId: string }
  | { targetType: "supplier"; supplierId: string }
  | { targetType: "work_center"; workCenterId: string };

export function NewRiskDialog({
  workspaceId,
  open,
  onOpenChange,
  target,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target?: NewRiskTarget;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useRiskLabels();
  const ids = {
    title: useId(),
    type: useId(),
    likelihood: useId(),
    severity: useId(),
  };
  const create = useCreateRisk(workspaceId);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<RiskKind>("risk");
  const impact = useImpactScale(kind);
  const [likelihood, setLikelihood] = useState(3);
  const [severity, setSeverity] = useState(3);
  useEffect(() => {
    if (open) {
      setTitle("");
      setKind("risk");
      setLikelihood(3);
      setSeverity(3);
    }
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim()) return;
            create.mutate(
              { title: title.trim(), kind, likelihood, severity, ...target },
              {
                onSuccess: (risk) => {
                  onOpenChange(false);
                  void navigate({
                    to: "/dashboard/workspace/$workspaceId/quality/risks/$riskId",
                    params: { workspaceId, riskId: risk.id },
                  });
                },
                onError: (caught) =>
                  toast.error(errorText(caught, t("quality:toast.saveError"))),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("quality:risks.new")}</DialogTitle>
          </DialogHeader>
          <DialogPanel className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={ids.title}>
                {t("quality:risks.fields.title")}
              </Label>
              <Input
                id={ids.title}
                value={title}
                maxLength={200}
                autoFocus
                placeholder={t("quality:risks.titlePlaceholder")}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1.5 sm:col-span-2">
              <Label htmlFor={ids.type}>{t("quality:risks.fields.type")}</Label>
              <Select
                value={kind}
                onValueChange={(next) => next && setKind(next as RiskKind)}
              >
                <SelectTrigger id={ids.type}>
                  <SelectValue>{labels.type[kind]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RISK_KINDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {labels.type[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={ids.likelihood}>
                {t("quality:risks.fields.likelihood")}
              </Label>
              <ScoreSelect
                id={ids.likelihood}
                value={likelihood}
                words={labels.likelihood}
                onChange={setLikelihood}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor={ids.severity}>{impact.label}</Label>
              <ScoreSelect
                id={ids.severity}
                value={severity}
                words={impact.words}
                onChange={setSeverity}
              />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!title.trim()}
              loading={create.isPending}
            >
              {t("quality:risks.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function NewFmeaDialog({
  workspaceId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const labels = useRiskLabels();
  const apps = useWorkspaceApps(workspaceId);
  const ids = { title: useId(), kind: useId(), item: useId(), op: useId() };
  const create = useCreateFmea(workspaceId);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"design" | "process">("process");
  const [item, setItem] = useState<PurchaseItem | null>(null);
  const [operationId, setOperationId] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setTitle("");
      setKind("process");
      setItem(null);
      setOperationId(null);
    }
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (!title.trim()) return;
            create.mutate(
              {
                title: title.trim(),
                kind,
                itemId: item?.id ?? null,
                operationId: kind === "process" ? operationId : null,
              },
              {
                onSuccess: (fmea) => {
                  onOpenChange(false);
                  void navigate({
                    to: "/dashboard/workspace/$workspaceId/quality/fmea/$fmeaId",
                    params: { workspaceId, fmeaId: fmea.id },
                  });
                },
                onError: (caught) =>
                  toast.error(errorText(caught, t("quality:toast.saveError"))),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("quality:fmea.new")}</DialogTitle>
          </DialogHeader>
          <DialogPanel className="grid gap-4 sm:grid-cols-2">
            <p className="text-muted-foreground text-sm sm:col-span-2">
              {t("quality:fmea.newDescription")}
            </p>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={ids.title}>
                {t("quality:fmea.fields.title")}
              </Label>
              <Input
                id={ids.title}
                value={title}
                maxLength={200}
                autoFocus
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>
            <div className="min-w-0 space-y-1.5 sm:col-span-2">
              <Label htmlFor={ids.kind}>{t("quality:fmea.fields.kind")}</Label>
              <Select
                value={kind}
                onValueChange={(next) =>
                  next && setKind(next as "design" | "process")
                }
              >
                <SelectTrigger id={ids.kind}>
                  <SelectValue>{labels.kind[kind]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {(["process", "design"] as const).map((value) => (
                    <SelectItem key={value} value={value}>
                      {labels.kind[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {apps.isEnabled("items") && (
              <>
                <div className="min-w-0 space-y-1.5">
                  <Label htmlFor={ids.item}>
                    {t("quality:fmea.fields.itemOptional")}
                  </Label>
                  <PurchaseItemPicker
                    id={ids.item}
                    workspaceId={workspaceId}
                    value={item}
                    onChange={(next) => {
                      setItem(next);
                      setOperationId(null);
                    }}
                  />
                </div>
                {kind === "process" && (
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={ids.op}>
                      {t("quality:record.operationOptional")}
                    </Label>
                    <OperationSelect
                      id={ids.op}
                      workspaceId={workspaceId}
                      itemId={item?.id ?? null}
                      value={operationId}
                      onChange={setOperationId}
                      noneLabel={t("quality:record.wholeItem")}
                    />
                  </div>
                )}
              </>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={!title.trim()}
              loading={create.isPending}
            >
              {t("quality:fmea.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
