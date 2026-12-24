import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAiLocale } from "@/components/editor/ai/use-ai-locale";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  type ChecklistDraft,
  draftMaintenanceChecklist,
} from "@/fetchers/ai/plant";
import {
  createChecklist,
  createInspection,
  deleteChecklist,
  deleteInspection,
} from "@/fetchers/inspection/inspection";
import { updatePlan } from "@/fetchers/maintenance/maintenance";
import { inspectionKeys } from "@/hooks/queries/inspection/inspection-query-keys";
import { maintenanceKeys } from "@/hooks/queries/maintenance/use-maintenance";
import { useProjectFeatures } from "@/hooks/use-project-features";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { checklistInput } from "@/lib/ai/plant-drafts";
import { formatNumber } from "@/lib/format";
import { toast } from "@/lib/toast";
import {
  AskButton,
  AskProblem,
  Basis,
  CheckThis,
  Unsure,
  Working,
} from "./plant-ui";

type Item = ChecklistDraft["sections"][number]["items"][number];

type ChecklistDraftProps = {
  workspaceId: string;
  projectId: string;
  /** A plan gets the checklist for its next orders, an order for itself. */
  owner:
    | { kind: "order"; id: string; taskId: string }
    | { kind: "plan"; id: string; checklistId: string | null };
};

const at = (section: number, item: number) => `${section}:${item}`;

/**
 * A draft checklist for a repair or a maintenance plan. What the person keeps
 * is saved as an ordinary checklist of the project and put on the order or
 * the plan, so it needs the rights that takes.
 */
export function ChecklistDraftButton(props: ChecklistDraftProps) {
  const { t } = useTranslation();
  const { projectId, workspaceId } = props;
  const { isEnabled } = useProjectFeatures({ projectId, workspaceId });
  const { canInProject } = useWorkspacePermission();
  const [open, setOpen] = useState(false);
  if (!isEnabled("inspections") || !canInProject(projectId, "updateProjects")) {
    return null;
  }
  return (
    <>
      <AskButton
        app="maintenance"
        projectId={projectId}
        label={t("ai:plant.checklist.button")}
        onClick={() => setOpen(true)}
      />
      {open && (
        <ChecklistDraftDialog {...props} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function ChecklistDraftDialog({
  projectId,
  owner,
  onClose,
}: ChecklistDraftProps & { onClose: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const locale = useAiLocale();
  const id = useId();
  const [name, setName] = useState("");
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () => draftMaintenanceChecklist(owner, locale),
    onSuccess: (draft) => setName(draft.name),
  });
  // The dialog opens to do this one thing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per open
  useEffect(() => ask.mutate(), []);
  const sections = ask.data?.sections ?? [];
  const input = checklistInput(
    name,
    sections,
    (section, item) => !left.has(at(section, item)),
  );
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("ai:plant.saveFailed")));
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: inspectionKeys.all });
    void queryClient.invalidateQueries({
      queryKey: maintenanceKeys.all,
    });
  };

  const save = useMutation({
    mutationFn: async () => {
      const checklist = await createChecklist(projectId, input);
      let takeOff: () => Promise<unknown>;
      try {
        if (owner.kind === "order") {
          const run = await createInspection(owner.taskId, {
            checklistId: checklist.id,
          });
          takeOff = () => deleteInspection(run.id);
        } else {
          await updatePlan(owner.id, { checklistId: checklist.id });
          takeOff = () =>
            updatePlan(owner.id, { checklistId: owner.checklistId });
        }
      } catch (caught) {
        // Nothing uses it: a checklist nobody asked for would stay behind.
        await deleteChecklist(checklist.id).catch(() => undefined);
        throw caught;
      }
      const undo = async () => {
        try {
          await takeOff();
          await deleteChecklist(checklist.id);
          toast.success(t("ai:plant.undone"));
        } catch (caught) {
          failed(caught);
        } finally {
          refresh();
        }
      };
      toast.success(t("ai:plant.checklist.saved", { name: checklist.name }), {
        action: { label: t("ai:plant.undo"), onClick: () => void undo() },
      });
    },
    onSuccess: onClose,
    onError: failed,
    onSettled: refresh,
  });

  return (
    <Dialog open onOpenChange={(next) => !next && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
            {t("ai:plant.checklist.title")}
          </DialogTitle>
          <DialogDescription>
            {owner.kind === "order"
              ? t("ai:plant.checklist.orderDescription")
              : t("ai:plant.checklist.planDescription")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {!ask.isError && !ask.data ? (
            <Working label={t("ai:plant.checklist.drafting")} />
          ) : !ask.data ? (
            <AskProblem error={ask.error} />
          ) : sections.length === 0 ? (
            <p className="text-muted-foreground text-sm">
              {t("ai:plant.checklist.none")}
            </p>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor={id}>{t("ai:plant.checklist.name")}</Label>
                <Input
                  id={id}
                  value={name}
                  maxLength={200}
                  onChange={(event) => setName(event.target.value)}
                />
              </div>
              {ask.data.gaps.length > 0 && (
                <div className="space-y-1 rounded-md border border-dashed px-3 py-2">
                  <h3 className="font-medium text-xs">{t("ai:plant.gaps")}</h3>
                  <ul className="list-disc space-y-0.5 ps-4 text-muted-foreground text-xs">
                    {ask.data.gaps.map((gap) => (
                      <li key={gap} className="break-words">
                        {gap}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {sections.map((section, sectionIndex) => (
                <section key={section.title} className="space-y-2">
                  <h3 className="break-words font-medium text-sm">
                    {section.title}
                  </h3>
                  <ul className="divide-y rounded-md border bg-card">
                    {section.items.map((item, index) => {
                      const key = at(sectionIndex, index);
                      return (
                        <ItemProposal
                          key={key}
                          item={item}
                          keep={!left.has(key)}
                          onKeep={(keep) =>
                            setLeft((current) => {
                              const next = new Set(current);
                              if (keep) next.delete(key);
                              else next.add(key);
                              return next;
                            })
                          }
                        />
                      );
                    })}
                  </ul>
                </section>
              ))}
              <p className="text-muted-foreground text-xs">
                {t("ai:writing.preview.note")}
              </p>
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button
            type="button"
            variant="ghost"
            disabled={save.isPending}
            onClick={onClose}
          >
            {t("common:actions.cancel")}
          </Button>
          {ask.isError ? (
            <Button type="button" onClick={() => ask.mutate()}>
              {t("ai:writing.preview.retry")}
            </Button>
          ) : (
            <Button
              type="button"
              loading={save.isPending}
              disabled={input.sections.length === 0 || !input.name}
              onClick={() => save.mutate()}
            >
              {t("ai:plant.checklist.save")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ItemProposal({
  item,
  keep,
  onKeep,
}: {
  item: Item;
  keep: boolean;
  onKeep: (keep: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const id = useId();
  const kinds: Record<Item["kind"], string> = {
    pass_fail: t("inspections:kind.pass_fail"),
    number: t("inspections:kind.number"),
    text: t("inspections:kind.text"),
    photo: t("inspections:kind.photo"),
  };
  const number = (value: number) =>
    formatNumber(value, { maximumFractionDigits: 6 }, i18n.language);
  const limits = [
    item.min !== null && `≥ ${number(item.min)}`,
    item.max !== null && `≤ ${number(item.max)}`,
    item.unit,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <li className="flex min-w-0 items-start gap-3 px-3 py-2.5">
      <Checkbox
        id={id}
        checked={keep}
        onCheckedChange={(next) => onKeep(next === true)}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Label htmlFor={id} className="min-w-0 break-words">
            {item.label}
          </Label>
          <Badge variant="outline">{kinds[item.kind]}</Badge>
          {item.critical && (
            <Badge variant="warning">
              {t("quality:plans.fields.critical")}
            </Badge>
          )}
          <Unsure confidence={item.confidence} />
        </div>
        {(limits || item.help) && (
          <p className="break-words text-muted-foreground text-xs">
            {[limits, item.help].filter(Boolean).join(" · ")}
          </p>
        )}
        {item.valueLeftOut && (
          <CheckThis>{t("ai:plant.valueLeftOut")}</CheckThis>
        )}
        <Basis ids={item.basis} />
      </div>
    </li>
  );
}
