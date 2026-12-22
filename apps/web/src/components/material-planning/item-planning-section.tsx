import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  ItemPlanning,
  UpdateItemPlanning,
} from "@/fetchers/planning/planning";
import { usePlanningMutations } from "@/hooks/mutations/planning/use-planning-mutations";
import {
  useDeliveryCheck,
  useItemBuild,
  useItemPlanning,
} from "@/hooks/queries/planning/use-planning";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { DeliveryAnswer, DeliveryWords } from "./delivery-check";
import { FieldProblem } from "./planning-ui";
import {
  isBadQuantity,
  readQuantity,
  useDay,
  useQuantity,
} from "./planning-words";

const POLICIES = [
  "lot_for_lot",
  "reorder_point",
  "fixed",
  "period",
  "manual",
] as const;
/** The most weeks one order may cover, as the API checks it. */
const MAX_PERIOD_WEEKS = 52;

/**
 * Planning on the item page: what can be built now and in which order,
 * when it could be delivered, and how it is planned at a site. Shows only
 * while Planning is on and the person may read it.
 */
export function ItemPlanningSection({
  workspaceId,
  itemId,
  supply,
}: {
  workspaceId: string;
  itemId: string;
  supply: string;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const permissions = useWorkspacePermission();
  const { data: sites } = useSites(workspaceId);
  const [siteId, setSiteId] = useState<string | null>(null);
  const site = siteId ?? sites?.[0]?.id ?? null;
  if (!isEnabled("planning") || !permissions.canReadPlanning()) return null;
  return (
    <RecordSection
      id={`item-planning-${itemId}`}
      title={t("planning:item.title")}
      actions={
        (sites?.length ?? 0) > 1 ? (
          <OptionSelect
            size="sm"
            label={t("planning:item.site")}
            value={site}
            onChange={setSiteId}
            options={(sites ?? []).map((one) => ({
              value: one.id,
              label: one.name,
            }))}
          />
        ) : undefined
      }
    >
      <div className="grid min-w-0 gap-6 lg:grid-cols-2">
        {supply === "make" && (
          <BuildPanel workspaceId={workspaceId} itemId={itemId} siteId={site} />
        )}
        <DeliveryPanel
          workspaceId={workspaceId}
          itemId={itemId}
          siteId={site}
        />
        {site && (
          <PolicyPanel
            workspaceId={workspaceId}
            itemId={itemId}
            siteId={site}
          />
        )}
      </div>
    </RecordSection>
  );
}

function BuildPanel({
  workspaceId,
  itemId,
  siteId,
}: {
  workspaceId: string;
  itemId: string;
  siteId: string | null;
}) {
  const { t } = useTranslation();
  const base = useId();
  const quantity = useQuantity();
  const day = useDay();
  const [amount, setAmount] = useState("");
  const [due, setDue] = useState("");
  const read = readQuantity(amount);
  const asked = Number(read) > 0 ? (read ?? undefined) : undefined;
  const build = useItemBuild(workspaceId, itemId, {
    siteId: siteId ?? undefined,
    quantity: asked,
    due: due || undefined,
  });
  if (build.isPending) return <Skeleton className="h-28 w-full" />;
  if (build.isError) return <LoadError onRetry={() => void build.refetch()} />;
  const data = build.data;
  if (data.buildable === null) {
    return <SectionEmpty>{t("planning:item.noParts")}</SectionEmpty>;
  }
  const limiting = data.parts.filter((part) => part.limiting);
  return (
    <div className="min-w-0 space-y-3">
      <div>
        <p className="text-muted-foreground text-xs">
          {t("planning:item.buildable")}
        </p>
        <p className="font-semibold text-lg tabular-nums">
          {quantity(data.buildable)}
        </p>
        {limiting.length > 0 && (
          <p className="text-muted-foreground text-xs">
            {t("planning:item.limitedBy", {
              parts: limiting.map((part) => part.item.number).join(", "),
            })}
          </p>
        )}
      </div>
      <div className="space-y-2">
        <p className="font-medium text-[13px]">
          {t("planning:item.buildOrder")}
        </p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col items-start gap-1">
            <Label htmlFor={`${base}-qty`} className="text-xs">
              {t("planning:item.quantity")}
            </Label>
            <Input
              id={`${base}-qty`}
              inputMode="decimal"
              className="w-24"
              value={amount}
              aria-invalid={isBadQuantity(amount) || undefined}
              onChange={(event) => setAmount(event.target.value.trim())}
            />
          </div>
          <div className="flex flex-col items-start gap-1">
            <Label htmlFor={`${base}-due`} className="text-xs">
              {t("planning:item.due")}
            </Label>
            <Input
              id={`${base}-due`}
              type="date"
              value={due}
              onChange={(event) => setDue(event.target.value)}
            />
          </div>
        </div>
        {isBadQuantity(amount) && (
          <FieldProblem>{t("planning:common.quantityProblem")}</FieldProblem>
        )}
        {asked &&
          (data.make.length === 0 && data.buy.length === 0 ? (
            <SectionEmpty>{t("planning:item.nothingToMake")}</SectionEmpty>
          ) : (
            <ol className="divide-y divide-border/50 rounded-md border border-border/60 text-xs">
              {data.make.map((step) => (
                <li
                  key={`m-${step.item.id}`}
                  className="flex flex-wrap items-center gap-2 px-3 py-1.5"
                >
                  <Badge variant="success">{t("planning:planned.make")}</Badge>
                  <span className="font-mono">{step.item.number}</span>
                  <span className="min-w-32 flex-1 truncate">
                    {step.item.name}
                  </span>
                  <span className="tabular-nums">
                    {quantity(step.quantity)} {step.item.unit}
                  </span>
                  <span
                    className={
                      step.late
                        ? "text-destructive-foreground"
                        : "text-muted-foreground"
                    }
                  >
                    {t("planning:item.startDue", {
                      start: day(step.start),
                      due: day(step.due),
                    })}
                  </span>
                </li>
              ))}
              {data.buy.map((step) => (
                <li
                  key={`b-${step.item.id}`}
                  className="flex flex-wrap items-center gap-2 px-3 py-1.5"
                >
                  <Badge variant="info">{t("planning:planned.buy")}</Badge>
                  <span className="font-mono">{step.item.number}</span>
                  <span className="min-w-32 flex-1 truncate">
                    {step.item.name}
                  </span>
                  <span className="tabular-nums">
                    {quantity(step.quantity)} {step.item.unit}
                  </span>
                  <span
                    className={
                      step.late
                        ? "text-destructive-foreground"
                        : "text-muted-foreground"
                    }
                  >
                    {t("planning:worklist.orderBy", { day: day(step.start) })}
                  </span>
                </li>
              ))}
            </ol>
          ))}
      </div>
    </div>
  );
}

function DeliveryPanel({
  workspaceId,
  itemId,
  siteId,
}: {
  workspaceId: string;
  itemId: string;
  siteId: string | null;
}) {
  const { t } = useTranslation();
  const base = useId();
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState("");
  const read = readQuantity(amount);
  const asked = Number(read) > 0 ? read : null;
  const query = asked
    ? {
        itemId,
        siteId: siteId ?? undefined,
        quantity: asked,
        date: date || undefined,
      }
    : null;
  const check = useDeliveryCheck(workspaceId, query);
  return (
    <div className="min-w-0 space-y-2">
      <p className="font-medium text-[13px]">{t("planning:delivery.title")}</p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col items-start gap-1">
          <Label htmlFor={`${base}-qty`} className="text-xs">
            {t("planning:item.quantity")}
          </Label>
          <Input
            id={`${base}-qty`}
            inputMode="decimal"
            className="w-24"
            value={amount}
            aria-invalid={isBadQuantity(amount) || undefined}
            onChange={(event) => setAmount(event.target.value.trim())}
          />
        </div>
        <div className="flex flex-col items-start gap-1">
          <Label htmlFor={`${base}-date`} className="text-xs">
            {t("planning:delivery.wanted")}
          </Label>
          <Input
            id={`${base}-date`}
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
      </div>
      {isBadQuantity(amount) ? (
        <FieldProblem>{t("planning:common.quantityProblem")}</FieldProblem>
      ) : !asked ? (
        <p className="text-muted-foreground text-xs">
          {t("planning:delivery.hint")}
        </p>
      ) : check.isError ? (
        <p role="alert" className="text-destructive-foreground text-sm">
          {errorText(check.error, t("planning:delivery.failed"))}
        </p>
      ) : !check.data ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <>
          <DeliveryAnswer check={check.data} />
          {query && <DeliveryWords workspaceId={workspaceId} query={query} />}
        </>
      )}
    </div>
  );
}

function PolicyPanel({
  workspaceId,
  itemId,
  siteId,
}: {
  workspaceId: string;
  itemId: string;
  siteId: string;
}) {
  const { t } = useTranslation();
  const base = useId();
  const quantity = useQuantity();
  const planning = useItemPlanning(workspaceId, itemId, siteId);
  const { itemPlanning } = usePlanningMutations(workspaceId);
  const mayEdit = useWorkspacePermission().canUpdatePlanning();
  const labels: Record<(typeof POLICIES)[number], string> = {
    lot_for_lot: t("planning:item.policyLotForLot"),
    reorder_point: t("planning:item.policyReorderPoint"),
    fixed: t("planning:item.policyFixed"),
    period: t("planning:item.policyPeriod"),
    manual: t("planning:item.policyManual"),
  };
  if (planning.isPending) return <Skeleton className="h-28 w-full" />;
  if (planning.isError)
    return <LoadError onRetry={() => void planning.refetch()} />;
  const data = planning.data;
  const save = (body: UpdateItemPlanning) =>
    itemPlanning.mutate(
      { itemId, siteId, body },
      {
        onSuccess: () => toast.success(t("planning:settings.saved")),
        onError: (error) =>
          toast.error(errorText(error, t("planning:settings.saveFailed"))),
      },
    );
  const amounts: {
    key: "safetyStock" | "minOrderQuantity" | "orderMultiple";
    label: string;
  }[] = [
    { key: "safetyStock", label: t("planning:item.safetyStock") },
    { key: "minOrderQuantity", label: t("planning:item.minOrder") },
    { key: "orderMultiple", label: t("planning:item.multiple") },
  ];
  return (
    <div className="min-w-0 space-y-2 lg:col-span-2">
      <p className="font-medium text-[13px]">
        {t("planning:item.policyTitle")}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr]">
        <div className="space-y-1">
          <Label htmlFor={`${base}-policy`} className="text-xs">
            {t("planning:item.policy")}
          </Label>
          <OptionSelect
            id={`${base}-policy`}
            value={data.policy}
            disabled={!mayEdit || itemPlanning.isPending}
            onChange={(next) => {
              const policy = POLICIES.find((one) => one === next);
              if (policy && policy !== data.policy) save({ policy });
            }}
            options={POLICIES.map((value) => ({ value, label: labels[value] }))}
          />
        </div>
        {amounts.map((one) => (
          <AmountField
            key={one.key}
            id={`${base}-${one.key}`}
            label={one.label}
            value={data[one.key]}
            disabled={!mayEdit || itemPlanning.isPending}
            onSave={(value) => save({ [one.key]: value })}
          />
        ))}
        {data.policy === "period" && (
          <AmountField
            id={`${base}-period`}
            label={t("planning:item.periodWeeks")}
            value={data.periodWeeks === null ? null : String(data.periodWeeks)}
            whole
            disabled={!mayEdit || itemPlanning.isPending}
            onSave={(value) =>
              save({ periodWeeks: value === null ? null : Number(value) })
            }
          />
        )}
      </div>
      <InventoryNumbers data={data} format={quantity} />
    </div>
  );
}

function InventoryNumbers({
  data,
  format,
}: {
  data: ItemPlanning;
  format: (value: string | null) => string;
}) {
  const { t } = useTranslation();
  return (
    <p className="text-muted-foreground text-xs">
      {t("planning:item.fromInventory", {
        reorderPoint: format(data.reorderPoint),
        max: format(data.maxQuantity),
        reorderQuantity: format(data.reorderQuantity),
        lead:
          data.leadTimeDays === null
            ? "—"
            : t("planning:item.days", { count: data.leadTimeDays }),
      })}
    </p>
  );
}

export function AmountField({
  id,
  label,
  value,
  whole,
  disabled,
  onSave,
}: {
  id: string;
  label: string;
  value: string | null;
  whole?: boolean;
  disabled: boolean;
  onSave: (value: string | null) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState(value ?? "");
  const [shown, setShown] = useState(value);
  const [left, setLeft] = useState(false);
  if (shown !== value) {
    setShown(value);
    setText(value ?? "");
  }
  const next = whole
    ? /^\d{1,2}$/.test(text) &&
      Number(text) >= 1 &&
      Number(text) <= MAX_PERIOD_WEEKS
      ? text
      : null
    : readQuantity(text);
  const valid = text === "" || next !== null;
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input
        id={id}
        inputMode={whole ? "numeric" : "decimal"}
        value={text}
        disabled={disabled}
        aria-invalid={!valid || undefined}
        onChange={(event) => {
          setLeft(false);
          setText(event.target.value.trim());
        }}
        onBlur={() => {
          // What was typed stays, with the reason it wasn't saved.
          setLeft(true);
          if (!valid) return;
          if (
            next !== value &&
            !(next !== null && value !== null && Number(next) === Number(value))
          ) {
            onSave(next);
          }
        }}
      />
      {left && !valid && (
        <FieldProblem>
          {whole
            ? t("planning:common.wholeProblem", {
                min: 1,
                max: MAX_PERIOD_WEEKS,
              })
            : t("planning:common.quantityProblem")}
        </FieldProblem>
      )}
    </div>
  );
}
