import { TriangleAlert } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  type PlanTarget,
  PlanTargetFields,
  targetProblem,
} from "@/components/quality/inspection/plan-target-fields";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  AddToPlanInput,
  Drawing,
  PlanResult,
} from "@/fetchers/quality/drawing";
import {
  useAddDrawingToPlan,
  usePlanPreview,
} from "@/hooks/queries/quality/use-drawings";
import { useInspectionPlans } from "@/hooks/queries/quality/use-inspection";
import { toast } from "@/lib/toast";
import { errorText } from "../quality/quality-states";
import { BalloonMark } from "./balloon-mark";
import { Field } from "./drawing-dialogs";
import { useDrawingLabels } from "./drawing-labels";

const NEW = "new";

/**
 * The kept balloons as characteristics of a draft inspection plan. What will
 * change is shown before anything is written, and can be taken back after.
 */
export function AddToPlanDialog({
  workspaceId,
  drawing,
  onClose,
}: {
  workspaceId: string;
  drawing: Drawing;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const plans = useInspectionPlans(workspaceId, {
    status: "current",
    ...(drawing.item ? { itemId: drawing.item.id } : {}),
  });
  const known = useMemo(() => {
    const rows = [...(plans.data?.plans ?? [])];
    // A plan that shows the drawing already is the likely one.
    const shows = new Set(drawing.plans.map((plan) => plan.id));
    return rows.sort(
      (a, b) => Number(shows.has(b.id)) - Number(shows.has(a.id)),
    );
  }, [plans.data, drawing.plans]);
  const [picked, setPicked] = useState<string | null>(null);
  const choice = picked ?? (known[0]?.id || NEW);
  const [name, setName] = useState(drawing.title);
  const [target, setTarget] = useState<PlanTarget>({
    usage: drawing.item ? "final" : "receipt",
    item: drawing.item
      ? { ...drawing.item, revision: drawing.item.revision ?? "" }
      : null,
    operationId: null,
    supplierId: null,
  });
  const problem = choice === NEW ? targetProblem(target) : null;
  const body: Omit<AddToPlanInput, "dryRun"> | null = plans.isPending
    ? null
    : choice !== NEW
      ? { planId: choice }
      : problem || !name.trim()
        ? null
        : {
            newPlan: {
              name: name.trim(),
              usage: target.usage,
              itemId: target.item?.id ?? null,
              operationId: target.operationId,
              supplierId: target.supplierId,
            },
          };
  const preview = usePlanPreview(
    drawing,
    // The rows of a new plan don't depend on its name, so typing asks nothing.
    body?.newPlan ? { newPlan: { ...body.newPlan, name: "-" } } : body,
  );
  const { add, undo } = useAddDrawingToPlan(workspaceId, drawing.id);
  const changed = (preview.data?.changes ?? []).filter(
    (row) => row.action !== "same",
  );
  const chosen = known.find((plan) => plan.id === choice);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!body || add.isPending) return;
    add.mutate(body, {
      onSuccess: (result) => {
        onClose();
        const token = result.undoToken;
        toast.success(
          t("quality:drawings.plan.done", { plan: result.plan?.number ?? "" }),
          token
            ? {
                action: {
                  label: t("common:actions.undo"),
                  onClick: () =>
                    undo.mutate(token, {
                      onSuccess: () =>
                        toast.success(t("quality:drawings.plan.undone")),
                      onError: (error) =>
                        toast.error(
                          errorText(error, t("quality:toast.saveError")),
                        ),
                    }),
                },
              }
            : undefined,
        );
      },
      onError: (error) =>
        toast.error(errorText(error, t("quality:toast.saveError"))),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:drawings.plan.title")}</DialogTitle>
            <DialogDescription>
              {t("quality:drawings.plan.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <Field label={t("quality:drawings.plan.choose")}>
              {(id) => (
                <Select
                  value={choice}
                  onValueChange={(next) => next && setPicked(String(next))}
                >
                  <SelectTrigger id={id} className="w-full min-w-0">
                    <SelectValue>
                      {chosen
                        ? `${chosen.number} · ${chosen.name}`
                        : t("quality:drawings.plan.new")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {known.map((plan) => (
                      <SelectItem key={plan.id} value={plan.id}>
                        {`${plan.number} · ${plan.name}`}
                      </SelectItem>
                    ))}
                    <SelectItem value={NEW}>
                      {t("quality:drawings.plan.new")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              )}
            </Field>
            {choice === NEW && !plans.isPending && (
              <>
                <Field label={t("quality:plans.fields.name")}>
                  {(id) => (
                    <Input
                      id={id}
                      value={name}
                      maxLength={200}
                      onChange={(event) => setName(event.target.value)}
                    />
                  )}
                </Field>
                <PlanTargetFields
                  workspaceId={workspaceId}
                  value={target}
                  onChange={setTarget}
                />
                {problem && (
                  <p className="text-muted-foreground text-xs">{t(problem)}</p>
                )}
              </>
            )}
            {preview.isError ? (
              <p role="alert" className="text-destructive-foreground text-sm">
                {errorText(preview.error, t("quality:toast.saveError"))}
              </p>
            ) : preview.data ? (
              <Preview result={preview.data} />
            ) : (
              body && <Skeleton className="h-24 w-full" />
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={add.isPending}
              disabled={!body || !preview.data || changed.length === 0}
            >
              {t("quality:drawings.plan.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Preview({ result }: { result: PlanResult }) {
  const { t } = useTranslation();
  const labels = useDrawingLabels();
  const action = {
    add: t("quality:drawings.plan.action.add"),
    update: t("quality:drawings.plan.action.update"),
    drop: t("quality:drawings.plan.action.drop"),
  };
  const changed = result.changes.filter((row) => row.action !== "same");
  const same = result.changes.length - changed.length;
  const open = changed.filter(
    (row) =>
      row.action !== "drop" &&
      row.kind === "number" &&
      row.lowerLimit === null &&
      row.upperLimit === null,
  ).length;
  return (
    <section
      aria-label={t("quality:drawings.plan.preview")}
      className="space-y-2"
    >
      <p className="text-muted-foreground text-xs">
        {result.writes === "new_revision"
          ? t("quality:drawings.plan.newRevision")
          : t("quality:drawings.plan.draftOnly")}
      </p>
      {changed.length === 0 ? (
        <p className="text-sm">{t("quality:drawings.plan.nothing")}</p>
      ) : (
        <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-md border border-border">
          {changed.map((row, index) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed answer; two rows can say the same
              key={index}
              className="flex items-start gap-2 px-2.5 py-1.5 text-sm"
            >
              {row.number !== null && <BalloonMark number={row.number} />}
              <span className="min-w-0 flex-1 break-words">
                {row.name}
                <span className="block text-muted-foreground text-xs">
                  {labels.checkText({
                    ...row,
                    kind: row.kind === "number" ? "number" : "pass_fail",
                  })}
                </span>
              </span>
              <Badge
                variant={row.action === "drop" ? "warning" : "outline"}
                className="shrink-0"
              >
                {action[row.action as keyof typeof action]}
              </Badge>
            </li>
          ))}
        </ul>
      )}
      {same > 0 && (
        <p className="text-muted-foreground text-xs">
          {t("quality:drawings.plan.same", { count: same })}
        </p>
      )}
      {open > 0 && (
        <p className="flex items-start gap-1.5 text-xs">
          <TriangleAlert
            aria-hidden
            className="mt-px size-3.5 shrink-0 text-warning-foreground"
          />
          {t("quality:drawings.plan.noLimits", { count: open })}
        </p>
      )}
    </section>
  );
}
