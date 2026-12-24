import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { StepText } from "@/components/production/instruction-ui";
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
import { Label } from "@/components/ui/label";
import { type PlainSteps, rewritePlainly } from "@/fetchers/ai/plant";
import {
  updateStep,
  type VersionRef,
} from "@/fetchers/production/instructions";
import { toast } from "@/lib/toast";
import { AskButton, AskProblem, CheckThis, Working } from "./plant-ui";

type Rewrite = PlainSteps["steps"][number];

/** Rewrites the steps of a draft in plain words, one by one as accepted. */
export function PlainLanguageButton({
  versionRef,
}: {
  versionRef: VersionRef;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <AskButton
        app="production"
        label={t("ai:plant.plain.button")}
        onClick={() => setOpen(true)}
      />
      {open && (
        <PlainLanguageDialog
          versionRef={versionRef}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function PlainLanguageDialog({
  versionRef,
  onClose,
}: {
  versionRef: VersionRef;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const ask = useMutation({
    networkMode: "always",
    mutationFn: () => rewritePlainly(versionRef),
    onSuccess: ({ steps }) =>
      // Other numbers than before: the person has to choose it.
      setLeft(
        new Set(
          steps.filter((step) => step.numbersChanged).map(({ id }) => id),
        ),
      ),
  });
  // The dialog opens to do this one thing.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per open
  useEffect(() => ask.mutate(), []);
  const steps = ask.data?.steps ?? [];
  const kept = steps.filter(({ id }) => !left.has(id));
  const refresh = () =>
    void queryClient.invalidateQueries({
      queryKey: ["production", versionRef.workspaceId],
    });
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("ai:plant.saveFailed")));

  const save = useMutation({
    mutationFn: async () => {
      const done: Rewrite[] = [];
      const undo = async () => {
        try {
          for (const { id, before } of done) {
            await updateStep(versionRef, id, before);
          }
          toast.success(t("ai:plant.undone"));
        } catch (caught) {
          failed(caught);
        } finally {
          refresh();
        }
      };
      try {
        for (const step of kept) {
          const { title, content } = step;
          await updateStep(versionRef, step.id, { title, content });
          done.push(step);
        }
      } finally {
        refresh();
        if (done.length > 0) {
          toast.success(t("ai:plant.plain.saved", { count: done.length }), {
            action: { label: t("ai:plant.undo"), onClick: () => void undo() },
          });
        }
      }
    },
    onSuccess: onClose,
    onError: failed,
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
            {t("ai:plant.plain.title")}
          </DialogTitle>
          <DialogDescription>
            {t("ai:plant.plain.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          {!ask.isError && !ask.data ? (
            <Working label={t("ai:plant.plain.rewriting")} />
          ) : !ask.data ? (
            <AskProblem error={ask.error} />
          ) : (
            <>
              {steps.length === 0 ? (
                <p className="text-muted-foreground text-sm">
                  {t("ai:plant.plain.none")}
                </p>
              ) : (
                <ul className="space-y-2">
                  {steps.map((step) => (
                    <RewriteRow
                      key={step.id}
                      step={step}
                      keep={!left.has(step.id)}
                      onKeep={(keep) =>
                        setLeft((current) => {
                          const next = new Set(current);
                          if (keep) next.delete(step.id);
                          else next.add(step.id);
                          return next;
                        })
                      }
                    />
                  ))}
                </ul>
              )}
              {ask.data.checked < ask.data.total && (
                <p className="text-muted-foreground text-xs">
                  {t("ai:plant.plain.partly", {
                    checked: ask.data.checked,
                    total: ask.data.total,
                  })}
                </p>
              )}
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
              disabled={kept.length === 0}
              loading={save.isPending}
              onClick={() => save.mutate()}
            >
              {t("ai:plant.plain.use", { count: kept.length })}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RewriteRow({
  step,
  keep,
  onKeep,
}: {
  step: Rewrite;
  keep: boolean;
  onKeep: (keep: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <li className="flex min-w-0 items-start gap-3 rounded-lg border bg-card p-3">
      <Checkbox
        id={id}
        checked={keep}
        onCheckedChange={(next) => onKeep(next === true)}
        className="mt-0.5"
      />
      <div className="min-w-0 flex-1 space-y-2">
        <Label htmlFor={id} className="break-words">
          {step.title}
        </Label>
        <StepText content={step.content} />
        {step.numbersChanged && (
          <CheckThis>{t("ai:plant.plain.numbersChanged")}</CheckThis>
        )}
        <details className="text-muted-foreground text-xs">
          <summary className="w-fit cursor-pointer rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:py-2">
            {t("ai:plant.plain.before")}
          </summary>
          <div className="mt-1.5 space-y-1 border-s ps-3">
            <p className="break-words font-medium">{step.before.title}</p>
            <p className="whitespace-pre-line break-words">
              {step.before.content}
            </p>
          </div>
        </details>
      </div>
    </li>
  );
}
