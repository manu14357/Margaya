import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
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
import { Textarea } from "@/components/ui/textarea";
import type {
  AmendInput,
  InspectionAnswer,
  InspectionItem,
} from "@/fetchers/inspection/inspection";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";

const STATEMENT_MAX = 500;

/** The sign-off at the end of a run: who (the caller), when (now), a statement. */
export function SignOffDialog({
  open,
  onOpenChange,
  failedCount,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  failedCount: number;
  pending: boolean;
  onConfirm: (statement: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [statement, setStatement] = useState("");
  // Fill in the default each time the dialog opens, not on every render.
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setStatement(t("inspections:signOff.defaultStatement"));
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inspections:signOff.title")}</DialogTitle>
          <DialogDescription>
            {t("inspections:signOff.description")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-3">
          {failedCount > 0 && (
            <p className="rounded-md bg-destructive/8 px-3 py-2 text-sm">
              {t("inspections:signOff.failedItems", { count: failedCount })}
            </p>
          )}
          <label htmlFor={id} className="font-medium text-sm">
            {t("inspections:signOff.statementLabel")}
          </label>
          <Textarea
            id={id}
            className="min-h-20 text-base"
            maxLength={STATEMENT_MAX}
            value={statement}
            onChange={(event) => setStatement(event.target.value)}
          />
          <p className="text-muted-foreground text-xs">
            {t("inspections:signOff.recordedNote")}
          </p>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => onOpenChange(false)}
          >
            {t("common:actions.cancel")}
          </Button>
          <Button
            className="min-h-11"
            loading={pending}
            disabled={!statement.trim()}
            onClick={() => onConfirm(statement.trim())}
          >
            {t("inspections:signOff.confirm")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

type AmendDraft = {
  result: "pass" | "fail" | "na" | null;
  number: string;
  text: string;
  comment: string;
  reason: string;
};

/** Corrects one answer of a completed run; the reason goes into its history. */
export function AmendDialog({
  item,
  answer,
  pending,
  onOpenChange,
  onConfirm,
}: {
  item: InspectionItem | null;
  answer: InspectionAnswer | undefined;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (input: AmendInput) => void;
}) {
  const { t } = useTranslation();
  const ids = { value: useId(), comment: useId(), reason: useId() };
  const [draft, setDraft] = useState<AmendDraft>({
    result: null,
    number: "",
    text: "",
    comment: "",
    reason: "",
  });
  // Start from the recorded answer each time another item opens; a refetch
  // while the dialog is open must not wipe what was typed.
  const [openFor, setOpenFor] = useState<string | null>(null);
  if ((item?.id ?? null) !== openFor) {
    setOpenFor(item?.id ?? null);
    if (item) {
      setDraft({
        result: answer?.result ?? null,
        number:
          answer?.numberValue === null || answer?.numberValue === undefined
            ? ""
            : String(answer.numberValue),
        text: answer?.textValue ?? "",
        comment: answer?.comment ?? "",
        reason: "",
      });
    }
  }

  const submit = () => {
    if (!item) return;
    const input: AmendInput = {
      itemId: item.id,
      reason: draft.reason.trim(),
      comment: draft.comment.trim() || null,
    };
    if (item.kind === "pass_fail") input.result = draft.result;
    if (item.kind === "number") {
      if (draft.result === "na") {
        input.result = "na";
      } else {
        const value = Number(draft.number.replace(",", "."));
        input.numberValue =
          draft.number.trim() === "" || !Number.isFinite(value) ? null : value;
      }
    }
    if (item.kind === "text") input.textValue = draft.text.trim() || null;
    onConfirm(input);
  };

  const results = [
    ...(item?.kind === "pass_fail"
      ? (["pass", "fail"] as const)
      : ([] as const)),
    "na" as const,
  ];

  return (
    <Dialog open={item !== null} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inspections:amend.title")}</DialogTitle>
          <DialogDescription>{item?.label}</DialogDescription>
        </DialogHeader>
        <DialogPanel className="space-y-4">
          {item && (item.kind === "pass_fail" || item.kind === "number") && (
            <div className="flex gap-2">
              {results.map((result) => (
                <button
                  key={result}
                  type="button"
                  aria-pressed={draft.result === result}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      result: current.result === result ? null : result,
                    }))
                  }
                  className={cn(
                    "min-h-12 flex-1 rounded-lg border-2 px-3 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    draft.result === result
                      ? "border-primary bg-primary/10"
                      : "border-input",
                  )}
                >
                  {t(`inspections:result.${result}`)}
                </button>
              ))}
            </div>
          )}
          {item?.kind === "number" && draft.result !== "na" && (
            <div className="space-y-1">
              <label htmlFor={ids.value} className="font-medium text-sm">
                {t("inspections:amend.value")}
              </label>
              <Input
                id={ids.value}
                inputMode="decimal"
                className="h-11"
                value={draft.number}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    number: event.target.value,
                  }))
                }
              />
            </div>
          )}
          {item?.kind === "text" && (
            <div className="space-y-1">
              <label htmlFor={ids.value} className="font-medium text-sm">
                {t("inspections:amend.value")}
              </label>
              <Textarea
                id={ids.value}
                value={draft.text}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    text: event.target.value,
                  }))
                }
              />
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor={ids.comment} className="font-medium text-sm">
              {t("inspections:run.comment")}
            </label>
            <Textarea
              id={ids.comment}
              value={draft.comment}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  comment: event.target.value,
                }))
              }
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={ids.reason} className="font-medium text-sm">
              {t("inspections:amend.reason")}
            </label>
            <Textarea
              id={ids.reason}
              required
              placeholder={t("inspections:amend.reasonPlaceholder")}
              value={draft.reason}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  reason: event.target.value,
                }))
              }
            />
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => onOpenChange(false)}
          >
            {t("common:actions.cancel")}
          </Button>
          <Button
            className="min-h-11"
            loading={pending}
            disabled={!draft.reason.trim()}
            onClick={submit}
          >
            {t("inspections:amend.confirm")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

const DEFAULT_PROJECT = "__default__";

/** Picks where a follow-up task goes: the checklist's default, or a project. */
export function FollowUpDialog({
  workspaceId,
  item,
  pending,
  onOpenChange,
  onConfirm,
}: {
  workspaceId: string;
  item: InspectionItem | null;
  pending: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (projectId: string | undefined) => void;
}) {
  const { t } = useTranslation();
  const { data: projects } = useGetProjects({ workspaceId });
  const { canInProject } = useWorkspacePermission();
  const [target, setTarget] = useState(DEFAULT_PROJECT);
  useEffect(() => {
    if (item) setTarget(DEFAULT_PROJECT);
  }, [item]);
  const choices = (projects ?? []).filter((project) =>
    canInProject(project.id, "createTasks"),
  );

  return (
    <Dialog open={item !== null} onOpenChange={onOpenChange}>
      <DialogPopup className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("inspections:followUp.title")}</DialogTitle>
          <DialogDescription>
            {t("inspections:followUp.description", { item: item?.label ?? "" })}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Select
            value={target}
            onValueChange={(value) => setTarget(value ?? DEFAULT_PROJECT)}
          >
            <SelectTrigger
              className="min-h-11"
              aria-label={t("inspections:followUp.project")}
            >
              <SelectValue>
                {target === DEFAULT_PROJECT
                  ? t("inspections:followUp.defaultProject")
                  : choices.find((project) => project.id === target)?.name}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT_PROJECT}>
                {t("inspections:followUp.defaultProject")}
              </SelectItem>
              {choices.map((project) => (
                <SelectItem key={project.id} value={project.id}>
                  {project.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            className="min-h-11"
            onClick={() => onOpenChange(false)}
          >
            {t("common:actions.cancel")}
          </Button>
          <Button
            className="min-h-11"
            loading={pending}
            onClick={() =>
              onConfirm(target === DEFAULT_PROJECT ? undefined : target)
            }
          >
            {t("inspections:followUp.confirm")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
