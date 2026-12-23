import { GraduationCap, Lock, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { useAuth } from "@/components/providers/auth-provider/hooks/use-auth";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useSkillPassMutations } from "@/hooks/mutations/people/use-skill-mutations";
import { useOperationSkills } from "@/hooks/queries/people/use-skills";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { PostingProblem } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { LevelBadge, PersonLine, useLevelLabels } from "./people-ui";
import { MemberPicker, useMembers } from "./person-picker";

// What the floor shows about skills: the sentence of a refusal, and which
// skill an operation needs, with the passes a supervisor gave.

/** The floor's sentence for a skill refusal, or null for other codes. */
export function useDescribeSkillProblem() {
  const { t } = useTranslation();
  const levels = useLevelLabels();
  return useCallback(
    (problem: PostingProblem): string | null => {
      const values = problem.values ?? {};
      const text = (key: string) => String(values[key] ?? "");
      switch (problem.code) {
        case "skill_missing":
          return t("people:skills.floor.missing", { skill: text("skill") });
        case "skill_expired":
          return t("people:skills.floor.expired", {
            skill: text("skill"),
            date: text("expiredOn"),
          });
        case "skill_level":
          return t("people:skills.floor.level", {
            skill: text("skill"),
            level: levels[Number(values.level)] ?? text("level"),
          });
        case "skill_not_set_up":
          return t("people:skills.floor.notSetUp", {
            process: text("process"),
          });
        default:
          return null;
      }
    },
    [levels, t],
  );
}

/**
 * The skills an operation needs, whether the reader has them, and who may
 * start it without them. Nothing when it needs none, People is off or the
 * reader can't see skills.
 */
export function OperationSkillPanel({
  workspaceId,
  operationId,
}: {
  workspaceId: string;
  operationId: string;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadSkills, canUpdateSkills } = useWorkspacePermission();
  const shown = isEnabled("people") && canReadSkills();
  const query = useOperationSkills(workspaceId, operationId, shown);
  const { remove } = useSkillPassMutations(workspaceId, operationId);
  const [granting, setGranting] = useState(false);
  const data = query.data;
  if (!shown || !data || data.needs.length === 0) return null;
  const keeper = canUpdateSkills();
  const qualified = data.qualifiedUserIds ?? [];
  const mine =
    !!user &&
    (qualified.includes(user.id) ||
      data.passes.some((pass) => pass.person.id === user.id));

  return (
    <section
      aria-label={t("people:skills.floor.title")}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card px-3 py-2.5"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
        <GraduationCap
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <ul className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-1.5">
          {data.needs.map((need, index) => (
            <li
              // A need has no id; its place in the list is stable.
              // biome-ignore lint/suspicious/noArrayIndexKey: see above
              key={index}
              className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
            >
              <span className="min-w-0 break-words font-medium">
                {need.skills.length > 0
                  ? need.skills.map((skill) => skill.name).join(" / ")
                  : t("people:skills.floor.noSkillYet", {
                      process: need.fromName ?? "",
                    })}
              </span>
              {need.minLevel > 1 && <LevelBadge level={need.minLevel} />}
              {need.policy === "warn" && (
                <Badge variant="outline">
                  {t("people:skills.policy.warn")}
                </Badge>
              )}
            </li>
          ))}
        </ul>
        {user && (
          <Badge variant={mine ? "success" : "warning"}>
            {mine
              ? t("people:skills.floor.youMay")
              : t("people:skills.floor.youMayNot")}
          </Badge>
        )}
      </div>
      {data.passes.length > 0 && (
        <ul
          aria-label={t("people:skills.floor.passes")}
          className="flex min-w-0 flex-col gap-1 border-border border-t pt-2"
        >
          {data.passes.map((pass) => (
            <li
              key={pass.id}
              className="flex min-w-0 items-center gap-2 text-sm"
            >
              <ShieldCheck
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0 flex-1">
                <PersonLine person={pass.person}>
                  {pass.reason ?? t("people:skills.floor.passed")}
                </PersonLine>
              </span>
              {keeper && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t("people:skills.floor.removePass", {
                    name: pass.person.name,
                  })}
                  disabled={remove.isPending}
                  onClick={() =>
                    remove.mutate(pass.person.id, {
                      onSuccess: () =>
                        toast.success(t("people:skills.floor.passRemoved")),
                      onError: (caught) =>
                        toast.error(
                          errorText(caught, t("people:skills.failed")),
                        ),
                    })
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {keeper && (
        <div>
          <Button variant="outline" size="sm" onClick={() => setGranting(true)}>
            <ShieldCheck aria-hidden />
            {t("people:skills.floor.pass")}
          </Button>
        </div>
      )}
      {granting && (
        <PassDialog
          workspaceId={workspaceId}
          operationId={operationId}
          excludeIds={[
            ...qualified,
            ...data.passes.map((pass) => pass.person.id),
          ]}
          onClose={() => setGranting(false)}
        />
      )}
    </section>
  );
}

function PassDialog({
  workspaceId,
  operationId,
  excludeIds,
  onClose,
}: {
  workspaceId: string;
  operationId: string;
  excludeIds: readonly string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { grant } = useSkillPassMutations(workspaceId, operationId);
  const { members } = useMembers(workspaceId);
  const [userId, setUserId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!userId || reason.trim().length < 3) return;
    setError(null);
    try {
      await grant.mutateAsync({ userId, reason: reason.trim() });
      toast.success(t("people:skills.floor.passGiven"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:skills.failed")));
    }
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("people:skills.floor.pass")}
      description={t("people:skills.floor.passHint")}
      submitLabel={t("people:skills.floor.passSubmit")}
      submitDisabled={!userId || reason.trim().length < 3}
      pending={grant.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField id={`${id}-person`} label={t("people:absences.person")}>
        <MemberPicker
          id={`${id}-person`}
          workspaceId={workspaceId}
          people={members.filter((one) => !excludeIds.includes(one.id))}
          value={userId}
          onChange={setUserId}
        />
      </FormField>
      <FormField id={`${id}-reason`} label={t("people:absences.reason")}>
        <Textarea
          id={`${id}-reason`}
          value={reason}
          maxLength={500}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      <p className="flex items-start gap-2 text-muted-foreground text-xs">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t("people:skills.floor.reasonPrivate")}
      </p>
    </FormDialog>
  );
}
