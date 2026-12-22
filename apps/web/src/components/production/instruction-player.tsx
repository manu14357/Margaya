import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { ArrowLeft, ArrowRight, Check, CircleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TranslationToggle } from "@/components/ai/translate/translatable-content";
import { CheckThis } from "@/components/ai-plant/plant-ui";
import { useInstructionTranslation } from "@/components/ai-plant/use-instruction-translation";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DialogPortal } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type {
  InstructionRun,
  StepAnswerInput,
} from "@/fetchers/production/instructions";
import { useRunMutations } from "@/hooks/queries/production/use-instructions";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import {
  getOfflineTasksState,
  isCapturingOffline,
  OfflineStorageFullError,
} from "@/lib/offline-tasks/runtime";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { WaitingChanges } from "./floor-ui";
import {
  draftOf,
  InstructionAnswer,
  pendingAnswer,
} from "./instruction-answer";
import { holdStepModels } from "./instruction-model-view";
import {
  InstructionReview,
  InstructionStepScreen,
  isOpenStep,
} from "./instruction-screens";

export { OperationInstruction } from "./operation-instruction";

const BIG = "h-14 text-base sm:h-14 sm:text-base";

/** A refusal as a sentence the floor can act on. */
function reason(caught: unknown, fallback: string) {
  const problem = readPreflight(caught)?.problems[0];
  if (problem) return problem.message;
  return caught instanceof HttpError && caught.message && caught.status < 500
    ? caught.message
    : fallback;
}

/** Something of this run still has to be sent. */
const isWaiting = (runId: string) =>
  getOfflineTasksState().items.some(
    (item) => item.payload.runId === runId && item.state !== "synced",
  );

/** The first step nobody answered, or the review after the last. */
function startPlace(run: InstructionRun) {
  if (!run.canRun) return 0;
  const next = run.steps.findIndex((step) => !step.record);
  return next < 0 ? run.steps.length : next;
}

/**
 * One run, full screen: a step at a time with its pictures, its check and
 * big Back and Next buttons, then a review and Finish. It covers the app, so
 * it works the same on a phone, a tablet on a machine and a desk.
 */
export function InstructionPlayer({
  workspaceId,
  run,
  onClose,
}: {
  workspaceId: string;
  run: InstructionRun;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { steps } = run;
  const mutate = useRunMutations(workspaceId, run);
  const translation = useInstructionTranslation(
    workspaceId,
    run.instruction.id,
    run.versionId,
    steps,
  );
  const [place, setPlace] = useState(() => startPlace(run));
  const step = steps[place];
  const [draft, setDraft] = useState(() =>
    step ? draftOf(step) : { value: "", note: "" },
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [overriding, setOverriding] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const busy = mutate.answer.isPending || mutate.photo.isPending;

  // The 3D views are read while there is a connection, for the floor.
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per opened version
  useEffect(() => {
    holdStepModels(steps.map((one) => one.model));
  }, [run.versionId]);

  // What is saved shows in the fields; what is being typed is left alone.
  const record = step?.record ?? null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another answer refills it
  useEffect(() => {
    if (step?.record) setDraft(draftOf(step));
  }, [record?.recordedAt, step?.id]);

  // A new step starts at its top, and a screen reader reads its title.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the place moves the view
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [place]);

  const go = (next: number) => {
    const to = Math.min(Math.max(next, 0), steps.length);
    const target = steps[to];
    setProblem(null);
    setDraft(target ? draftOf(target) : { value: "", note: "" });
    setPlace(to);
  };

  const send = async (input: StepAnswerInput): Promise<boolean> => {
    if (!step) return false;
    setProblem(null);
    try {
      await mutate.answer.mutateAsync({
        stepId: step.id,
        title: step.title,
        answer: input,
      });
      return true;
    } catch (caught) {
      setProblem(
        reason(caught, t("production:instructions.player.saveFailed")),
      );
      return false;
    }
  };

  /** Saves what is typed or confirmed here; false keeps the person here. */
  const settle = async () => {
    if (!step || !run.canRun) return true;
    const input = pendingAnswer(step, draft);
    if (input === null) return true;
    if (input === "invalid") {
      setProblem(
        step.checkKind === "number"
          ? t("production:instructions.player.typeNumber")
          : t("production:instructions.player.required"),
      );
      return false;
    }
    return send(input);
  };

  /** Leaves the step; typed text is kept, but going away confirms nothing. */
  const leaveFor = async (next: number) => {
    const onlyRead =
      step?.checkKind === null && !step.record && !draft.note.trim();
    if (onlyRead || (await settle())) go(next);
  };

  const onPhoto = async (file: File) => {
    setProblem(null);
    try {
      const fileId = await mutate.photo.mutateAsync(file);
      await send({ fileId, note: draft.note.trim() || null });
    } catch (caught) {
      setProblem(
        caught instanceof OfflineStorageFullError
          ? t("offline:queued.storageFull")
          : reason(caught, t("production:instructions.player.photoFailed")),
      );
    }
  };

  const finish = async (overrideReason: string | null) => {
    setProblem(null);
    try {
      await mutate.finish.mutateAsync(overrideReason);
      toast.success(
        isWaiting(run.id)
          ? t("production:instructions.player.finishedLater")
          : t("production:instructions.player.finished"),
      );
      onClose();
    } catch (caught) {
      setProblem(
        reason(caught, t("production:instructions.player.finishFailed")),
      );
    } finally {
      setOverriding(false);
    }
  };

  const discard = () =>
    mutate.discard.mutate(undefined, {
      onSuccess: () => {
        toast.success(t("production:instructions.player.discarded"));
        onClose();
      },
      onError: (caught) => {
        setDiscarding(false);
        setProblem(
          reason(
            caught,
            isCapturingOffline()
              ? t("production:instructions.player.needsConnection")
              : t("production:instructions.actions.failed"),
          ),
        );
      },
    });

  const open = steps.filter(isOpenStep).length;
  const review = place >= steps.length;
  // Read in another language, saved under the step's own words.
  const shown = step && translation.read(step);
  const counter = t("production:instructions.player.step", {
    number: place + 1,
    count: steps.length,
  });
  const nextLabel =
    run.canRun && step?.required && step.checkKind === null && !step.record
      ? t("production:instructions.player.done")
      : place === steps.length - 1
        ? t("production:instructions.player.review")
        : t("production:instructions.player.next");

  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && onClose()}>
      <DialogPortal>
        <DialogPrimitive.Popup
          data-slot="instruction-player"
          className="fixed inset-0 z-(--z-overlay) flex h-dvh flex-col bg-background text-foreground outline-none"
        >
          <header className="flex shrink-0 items-center gap-2 border-border border-b bg-card px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:gap-3 sm:px-4">
            <DialogPrimitive.Close
              aria-label={t("production:instructions.player.close")}
              title={t("production:instructions.player.close")}
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-11 sm:size-11"
                />
              }
            >
              <X aria-hidden />
            </DialogPrimitive.Close>
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="truncate font-semibold text-base">
                {run.instruction.name}
              </DialogPrimitive.Title>
              <p className="truncate text-muted-foreground text-sm">
                {[
                  run.operation?.workOrder.number ?? run.task.key,
                  run.operation?.name ?? run.task.title,
                  run.lot?.number,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {!review && steps.length > 0 && (
              <Button
                variant="outline"
                className="h-11 shrink-0 text-base tabular-nums sm:h-11 sm:text-base"
                aria-label={`${counter}. ${t("production:instructions.player.overview")}`}
                title={t("production:instructions.player.overview")}
                disabled={busy}
                onClick={() => void leaveFor(steps.length)}
              >
                {t("production:instructions.player.stepOf", {
                  number: place + 1,
                  count: steps.length,
                })}
              </Button>
            )}
          </header>
          <div aria-hidden className="h-1 shrink-0 bg-muted">
            <div
              className="h-full bg-primary transition-[width] duration-200"
              style={{
                width: `${steps.length ? (place / steps.length) * 100 : 0}%`,
              }}
            />
          </div>

          <div
            ref={scroller}
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
          >
            {review ? (
              <InstructionReview
                run={run}
                headingRef={heading}
                onOpenStep={go}
                onDiscard={run.canDiscard ? () => setDiscarding(true) : null}
              />
            ) : (
              step &&
              shown && (
                <InstructionStepScreen
                  key={step.id}
                  step={shown.step}
                  counter={counter}
                  headingRef={heading}
                >
                  <TranslationToggle
                    translation={translation.toggle}
                    className="text-sm [&_button]:min-h-11"
                  />
                  {shown.numbersDiffer && (
                    <CheckThis>{t("ai:plant.originalKept")}</CheckThis>
                  )}
                  <InstructionAnswer
                    step={shown.step}
                    draft={draft}
                    onDraftChange={setDraft}
                    enabled={run.canRun}
                    busy={busy}
                    onAnswer={(input) => void send(input)}
                    onSaveDraft={() => void settle()}
                    onPhoto={(file) => void onPhoto(file)}
                  />
                </InstructionStepScreen>
              )
            )}
          </div>

          <footer className="shrink-0 border-border border-t bg-card px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4">
            <div className="mx-auto mb-3 max-w-3xl empty:hidden">
              <WaitingChanges runId={run.id} />
            </div>
            {problem && (
              <p
                role="alert"
                className="mx-auto mb-3 flex max-w-3xl items-start gap-2 text-base text-destructive-foreground"
              >
                <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
                <span className="min-w-0 break-words">{problem}</span>
              </p>
            )}
            <div className="mx-auto grid max-w-3xl grid-cols-2 gap-3">
              <Button
                variant="outline"
                className={BIG}
                disabled={place === 0 || busy}
                onClick={() => void leaveFor(place - 1)}
              >
                <ArrowLeft aria-hidden className="rtl:rotate-180" />
                {t("production:instructions.player.back")}
              </Button>
              {!review ? (
                <Button
                  className={BIG}
                  loading={busy}
                  onClick={() =>
                    void settle().then((done) => done && go(place + 1))
                  }
                >
                  {nextLabel}
                  <ArrowRight aria-hidden className="rtl:rotate-180" />
                </Button>
              ) : open > 0 && run.canOverride ? (
                <Button
                  variant="outline"
                  className={cn(BIG, "whitespace-normal leading-tight")}
                  onClick={() => setOverriding(true)}
                >
                  {t("production:instructions.player.override")}
                </Button>
              ) : (
                <Button
                  className={BIG}
                  disabled={!run.canRun || open > 0}
                  loading={mutate.finish.isPending}
                  onClick={() => void finish(null)}
                >
                  <Check aria-hidden />
                  {t("production:instructions.player.finish")}
                </Button>
              )}
            </div>
          </footer>

          <OverrideDialog
            open={overriding}
            onOpenChange={setOverriding}
            pending={mutate.finish.isPending}
            onConfirm={(text) => void finish(text)}
          />
          <AlertDialog open={discarding} onOpenChange={setDiscarding}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {t("production:instructions.player.discardTitle")}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {t("production:instructions.player.discardDescription")}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="ghost" />}>
                  {t("production:instructions.form.cancel")}
                </AlertDialogClose>
                <Button
                  variant="destructive"
                  loading={mutate.discard.isPending}
                  onClick={discard}
                >
                  {t("production:instructions.player.discardConfirm")}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </DialogPrimitive.Popup>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
}

function OverrideDialog({
  open,
  onOpenChange,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onConfirm: (reason: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [text, setText] = useState("");
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            if (text.trim()) onConfirm(text.trim());
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("production:instructions.player.overrideTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("production:instructions.player.overrideDescription")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="space-y-1.5 px-6 pb-5">
            <Label htmlFor={id}>
              {t("production:instructions.player.overrideReason")}
            </Label>
            <Textarea
              id={id}
              required
              maxLength={500}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>
              {t("production:instructions.form.cancel")}
            </AlertDialogClose>
            <Button type="submit" loading={pending} disabled={!text.trim()}>
              {t("production:instructions.player.overrideConfirm")}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
