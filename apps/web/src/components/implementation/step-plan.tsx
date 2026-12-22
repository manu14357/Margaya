import { CalendarClock } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SinglePicker } from "@/components/project/automation-rules/pickers";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { ImplementationStep } from "@/fetchers/implementation/implementation";
import { usePlanImplementationStep } from "@/hooks/queries/implementation/use-implementation-hub";
import useGetWorkspaceUsers from "@/hooks/queries/workspace-users/use-get-workspace-users";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";

// Who looks after a hub step and by when. Everyone sees the plan under the
// step; admins set it from the small calendar button beside it. Planning
// never ticks a step.

const NOBODY = "__nobody__";

/** A YYYY-MM-DD day as a local date, so it never shifts across zones. */
function localDay(day: string) {
  const [year, month, date] = day.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(year, month - 1, date);
}

function todayKey() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

/** "Priya · by Jan 5, 2027", with an overdue step's date in warning. */
export function StepPlanText({ step }: { step: ImplementationStep }) {
  const { t, i18n } = useTranslation();
  if (!step.owner && !step.dueOn) return null;
  const overdue = Boolean(step.dueOn && !step.done && step.dueOn < todayKey());
  return (
    <span className="block text-muted-foreground text-xs no-underline">
      {step.owner ? step.owner.name : null}
      {step.owner && step.dueOn ? " · " : null}
      {step.dueOn ? (
        <span className={cn(overdue && "text-warning-foreground")}>
          {t(
            overdue
              ? "settings:implementation.plan.overdue"
              : "settings:implementation.plan.dueOn",
            {
              date: formatDateMedium(
                localDay(step.dueOn),
                i18n?.resolvedLanguage,
              ),
            },
          )}
        </span>
      ) : null}
    </span>
  );
}

export function StepPlanButton({
  workspaceId,
  sectionKey,
  step,
  label,
}: {
  workspaceId: string;
  sectionKey: string;
  step: ImplementationStep;
  label: string;
}) {
  const { t } = useTranslation();
  const dueId = useId();
  const [open, setOpen] = useState(false);
  const [owner, setOwner] = useState(step.owner?.id ?? NOBODY);
  const [dueOn, setDueOn] = useState(step.dueOn ?? "");
  const plan = usePlanImplementationStep(workspaceId);
  const { data: members } = useGetWorkspaceUsers({ workspaceId });
  const options = [
    { id: NOBODY, name: t("settings:implementation.plan.nobody") },
    ...(members ?? [])
      // Guests don't see the whole hub; they never own a step.
      .filter((member) => member.role !== "guest")
      .map((member) => ({
        id: member.userId,
        name: member.user.name || member.user.email,
      })),
  ];

  const save = (next: { ownerId: string | null; dueOn: string | null }) =>
    plan.mutate(
      { sectionKey, stepKey: step.key, ...next },
      {
        onSuccess: () => {
          setOpen(false);
          toast.success(t("settings:implementation.plan.saved"));
        },
        onError: () => toast.error(t("settings:implementation.plan.saveError")),
      },
    );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setOwner(step.owner?.id ?? NOBODY);
          setDueOn(step.dueOn ?? "");
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className="me-2 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={t("settings:implementation.plan.open", { step: label })}
          title={t("settings:implementation.plan.open", { step: label })}
        >
          <CalendarClock aria-hidden className="size-4" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-3 p-3">
        <p className="border-b pb-2 font-semibold text-sm">{label}</p>
        <div className="space-y-1.5">
          {/* The picker carries the same name as its own label. */}
          <p aria-hidden className="font-medium text-sm">
            {t("settings:implementation.plan.owner")}
          </p>
          <SinglePicker
            value={owner}
            options={options}
            label={t("settings:implementation.plan.owner")}
            className="h-8 w-full text-sm"
            onChange={setOwner}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={dueId}>{t("settings:implementation.plan.due")}</Label>
          <Input
            id={dueId}
            type="date"
            value={dueOn}
            className="h-8 text-sm"
            onChange={(event) => setDueOn(event.target.value)}
          />
        </div>
        <div className="flex justify-end gap-2">
          {(step.owner || step.dueOn) && (
            <Button
              variant="ghost"
              size="sm"
              disabled={plan.isPending}
              onClick={() => save({ ownerId: null, dueOn: null })}
            >
              {t("settings:implementation.plan.clear")}
            </Button>
          )}
          <Button
            size="sm"
            loading={plan.isPending}
            onClick={() =>
              save({
                ownerId: owner === NOBODY ? null : owner,
                dueOn: dueOn || null,
              })
            }
          >
            {t("settings:implementation.plan.save")}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
