import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { useCreateInspectionPlan } from "@/hooks/queries/quality/use-inspection";
import { toast } from "@/lib/toast";
import { errorText } from "../quality-states";
import {
  type PlanTarget,
  PlanTargetFields,
  targetProblem,
} from "./plan-target-fields";

const EMPTY: PlanTarget = {
  usage: "receipt",
  item: null,
  operationId: null,
  supplierId: null,
};

/** Names a plan and what it applies to; characteristics follow on its page. */
export function NewPlanDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (planId: string) => void;
}) {
  const { t } = useTranslation();
  const nameId = useId();
  const [name, setName] = useState("");
  const [target, setTarget] = useState<PlanTarget>(EMPTY);
  const create = useCreateInspectionPlan(workspaceId);
  const problem = targetProblem(target);

  const close = (next: boolean) => {
    if (!next) {
      setName("");
      setTarget(EMPTY);
    }
    onOpenChange(next);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim() || problem) return;
    create.mutate(
      {
        name: name.trim(),
        usage: target.usage,
        itemId: target.item?.id ?? null,
        operationId: target.operationId,
        supplierId: target.supplierId,
      },
      {
        onSuccess: (plan) => {
          toast.success(t("quality:plans.toast.created"));
          close(false);
          onCreated(plan.id);
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:plans.newTitle")}</DialogTitle>
            <DialogDescription>
              {t("quality:plans.newDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={nameId}>{t("quality:plans.fields.name")}</Label>
              <Input
                id={nameId}
                value={name}
                maxLength={200}
                autoFocus
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <PlanTargetFields
              workspaceId={workspaceId}
              value={target}
              onChange={setTarget}
            />
            {problem && (
              <p className="text-muted-foreground text-xs">{t(problem)}</p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => close(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending}
              disabled={!name.trim() || Boolean(problem)}
            >
              {t("quality:plans.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
