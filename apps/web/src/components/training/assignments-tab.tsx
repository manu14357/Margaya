import { Building2, ClipboardList, User, UserPlus, Wrench } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowStatic,
  LoadError,
  MetaLine,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { PersonLine } from "@/components/people/people-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetFooter,
  SheetPanel,
} from "@/components/ui/sheet";
import { SheetHeaderBar } from "@/components/ui/sheet-header-bar";
import type {
  Assignment,
  CourseDetail,
  RosterRow,
} from "@/fetchers/training/training";
import { useAssignmentMutations } from "@/hooks/mutations/training/use-training-mutations";
import {
  useCourseAssignments,
  useRoster,
} from "@/hooks/queries/training/use-training";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { AssignmentDialog, CompleteDialog } from "./course-dialogs";
import { StateBadge, useDayText } from "./training-ui";

const TARGET_ICONS = { person: User, department: Building2, skill: Wrench };

/** Who the course is assigned to; results open per assignment. */
export function AssignmentsTab({
  workspaceId,
  course,
  onAssign,
}: {
  workspaceId: string;
  course: CourseDetail;
  onAssign?: () => void;
}) {
  const { t } = useTranslation();
  const day = useDayText();
  const { canAssignTraining } = useWorkspacePermission();
  const assigns = canAssignTraining();
  const list = useCourseAssignments(workspaceId, course.id);
  const [openId, setOpenId] = useState<string | null>(null);
  const rows = list.data?.assignments ?? [];
  const opened = rows.find((row) => row.id === openId) ?? null;
  const kindLabels = {
    person: t("training:assign.kinds.person"),
    department: t("training:assign.kinds.department"),
    skill: t("training:assign.kinds.skill"),
  };

  if (list.isPending) return <RowsSkeleton rows={3} />;
  if (!list.data) return <LoadError onRetry={() => void list.refetch()} />;
  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<ClipboardList aria-hidden />}
        title={t("training:assignments.emptyTitle")}
        description={
          course.status === "active"
            ? t("training:assignments.emptyDescription")
            : t("training:assignments.publishFirst")
        }
        action={
          onAssign ? (
            <Button size="sm" onClick={onAssign}>
              <UserPlus aria-hidden />
              {t("training:assign.action")}
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <>
      <SectionList>
        {rows.map((row) => {
          const Icon = TARGET_ICONS[row.targetKind];
          const name = row.targetName ?? t("training:assignments.gone");
          return (
            <li key={row.id}>
              <ListRowStatic
                title={
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Icon aria-hidden className="size-4 shrink-0 opacity-70" />
                    <span className="min-w-0 truncate">{name}</span>
                  </span>
                }
                meta={
                  <>
                    {row.overdue > 0 && (
                      <Badge variant="error">
                        {t("training:assignments.overdue", {
                          count: row.overdue,
                        })}
                      </Badge>
                    )}
                    <MetaLine
                      parts={[
                        kindLabels[row.targetKind],
                        t("training:assignments.progress", {
                          done: row.done,
                          people: row.people,
                        }),
                        row.dueOn
                          ? t("training:state.dueOn", { date: day(row.dueOn) })
                          : t("training:state.noDue"),
                      ]}
                    />
                  </>
                }
                actions={
                  assigns && (
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t("training:assignments.open", { name })}
                      onClick={() => setOpenId(row.id)}
                    >
                      {t("training:assignments.results")}
                    </Button>
                  )
                }
              />
            </li>
          );
        })}
      </SectionList>
      <Sheet
        open={opened !== null}
        onOpenChange={(open) => !open && setOpenId(null)}
      >
        <SheetContent side="right" className="sm:max-w-lg">
          {opened && (
            <RosterSheet
              key={opened.id}
              workspaceId={workspaceId}
              assignment={opened}
              title={opened.targetName ?? t("training:assignments.gone")}
              onDone={() => setOpenId(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

type Step =
  | { kind: "edit" }
  | { kind: "delete" }
  | { kind: "complete"; row: RosterRow }
  | { kind: "uncomplete"; row: RosterRow };

/** One assignment's people: state, score and attempts (training:assign). */
function RosterSheet({
  workspaceId,
  assignment,
  title,
  onDone,
}: {
  workspaceId: string;
  assignment: Assignment;
  title: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const day = useDayText();
  const roster = useRoster(workspaceId, assignment.id);
  const { remove, uncomplete } = useAssignmentMutations(workspaceId);
  const [step, setStep] = useState<Step | null>(null);
  const close = () => setStep(null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("training:failed")));
  const people = roster.data?.people ?? [];

  return (
    <>
      <SheetHeaderBar
        title={title}
        description={
          assignment.dueOn
            ? t("training:state.dueOn", { date: day(assignment.dueOn) })
            : t("training:state.noDue")
        }
      />
      <SheetPanel className="space-y-4">
        {assignment.note && (
          <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2.5 text-sm">
            {assignment.note}
          </p>
        )}
        {roster.isPending ? (
          <RowsSkeleton rows={3} />
        ) : !roster.data ? (
          <LoadError onRetry={() => void roster.refetch()} />
        ) : people.length === 0 ? (
          <SectionEmpty>{t("training:roster.none")}</SectionEmpty>
        ) : (
          <SectionList>
            {people.map((row) => (
              <li key={row.person.id}>
                <ListRowStatic
                  title={<PersonLine person={row.person} />}
                  muted={!row.inTarget}
                  meta={
                    <>
                      <StateBadge
                        state={row.state}
                        dueOn={assignment.dueOn}
                        completedOn={row.completedOn}
                      />
                      <MetaLine
                        parts={[
                          row.score !== null
                            ? t("training:roster.score", { value: row.score })
                            : null,
                          row.attempts > 0
                            ? t("training:roster.attempts", {
                                count: row.attempts,
                              })
                            : null,
                          row.method === "manual"
                            ? t("training:roster.manual")
                            : row.method === "read"
                              ? t("training:roster.read")
                              : null,
                          row.inTarget ? null : t("training:roster.left"),
                        ]}
                      />
                    </>
                  }
                  actions={
                    row.completionId ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setStep({ kind: "uncomplete", row })}
                      >
                        {t("training:roster.uncomplete")}
                      </Button>
                    ) : row.inTarget ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setStep({ kind: "complete", row })}
                      >
                        {t("training:roster.complete")}
                      </Button>
                    ) : null
                  }
                />
              </li>
            ))}
          </SectionList>
        )}
      </SheetPanel>
      <SheetFooter className="flex-wrap">
        <Button variant="outline" onClick={() => setStep({ kind: "delete" })}>
          {t("training:assignments.remove")}
        </Button>
        <Button variant="outline" onClick={() => setStep({ kind: "edit" })}>
          {t("training:assignments.edit")}
        </Button>
      </SheetFooter>

      {step?.kind === "edit" && (
        <AssignmentDialog
          workspaceId={workspaceId}
          assignment={assignment}
          onClose={close}
        />
      )}
      {step?.kind === "complete" && (
        <CompleteDialog
          workspaceId={workspaceId}
          assignmentId={assignment.id}
          person={step.row.person}
          onClose={close}
        />
      )}
      <ConfirmDelete
        name={title}
        title={t("training:assignments.removeTitle", { name: title })}
        action={t("training:assignments.remove")}
        description={t("training:assignments.removeDescription")}
        open={step?.kind === "delete"}
        onOpenChange={(open) => !open && close()}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(assignment.id, {
            onSuccess: () => {
              toast.success(t("training:assignments.removed"));
              onDone();
            },
            onError: (caught) => {
              close();
              failed(caught);
            },
          })
        }
      />
      <ConfirmDelete
        name={step?.kind === "uncomplete" ? step.row.person.name : ""}
        title={t("training:roster.uncompleteTitle", {
          name: step?.kind === "uncomplete" ? step.row.person.name : "",
        })}
        action={t("training:roster.uncomplete")}
        description={t("training:roster.uncompleteDescription")}
        open={step?.kind === "uncomplete"}
        onOpenChange={(open) => !open && close()}
        pending={uncomplete.isPending}
        onConfirm={() => {
          if (step?.kind !== "uncomplete" || !step.row.completionId) return;
          uncomplete.mutate(step.row.completionId, {
            onSuccess: (result) => {
              toast.success(
                result.skillRemoved
                  ? t("training:roster.uncompletedSkill")
                  : t("training:roster.uncompleted"),
              );
              close();
            },
            onError: (caught) => {
              close();
              failed(caught);
            },
          });
        }}
      />
    </>
  );
}
