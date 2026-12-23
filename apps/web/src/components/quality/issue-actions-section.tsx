import { Link } from "@tanstack/react-router";
import { Plus, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ProjectMemberPicker from "@/components/project/project-member-picker";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { IssueDetail } from "@/fetchers/quality/quality";
import {
  useAddAction,
  useRemoveAction,
  useUpdateAction,
} from "@/hooks/mutations/quality/use-quality-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { ActionTaskFields } from "./issue-task-fields";
import {
  ACTION_KINDS,
  type ActionKind,
  containmentVariant,
  useQualityLabels,
} from "./quality-labels";
import { dayToIso, errorText, shortDate } from "./quality-states";
import {
  ActionDue,
  InlineAddForm,
  MetaLine,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "./quality-ui";

/**
 * CAPA actions: typed sub-tasks of the NCR's task. Containment status
 * follows the containment actions (only done ones count). Removing an
 * action keeps the sub-task; only its kind goes.
 */
export function IssueActionsSection({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t, i18n } = useTranslation();
  const labels = useQualityLabels();
  const { canAssignTasks, canInProject } = useWorkspacePermission();
  const ids = { kind: useId(), title: useId(), owner: useId(), due: useId() };
  const add = useAddAction(workspaceId, issue.id);
  const change = useUpdateAction(workspaceId, issue.id);
  const remove = useRemoveAction(workspaceId, issue.id);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<ActionKind>("containment");
  const [title, setTitle] = useState("");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [dueDay, setDueDay] = useState("");
  const reset = () => {
    setTitle("");
    setOwnerId(null);
    setDueDay("");
    setAdding(false);
  };
  const closed = Boolean(issue.closedAt);
  const mayEdit = canEdit && !closed;
  // Each action is a sub-task in the NCR's project.
  const mayAdd = mayEdit && canInProject(issue.projectId, "createTasks");
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await add.mutateAsync({
        kind,
        title: title.trim(),
        ...(ownerId ? { assigneeIds: [ownerId] } : {}),
        ...(dueDay ? { dueDate: dayToIso(dueDay) } : {}),
      });
      reset();
    } catch (caught) {
      failed(caught);
    }
  };

  return (
    <QualitySection
      id="quality-actions-heading"
      title={t("quality:actions.title")}
      badge={
        issue.containment !== "not_needed" ? (
          <Badge variant={containmentVariant(issue.containment)}>
            {labels.containment[issue.containment]}
          </Badge>
        ) : undefined
      }
      actions={
        mayAdd && !adding ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("quality:actions.add")}
          </Button>
        ) : undefined
      }
    >
      {issue.actions.length === 0 ? (
        !adding && <SectionEmpty>{t("quality:actions.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {issue.actions.map((action) => (
            <li key={action.taskId} className="flex flex-col gap-1.5 px-3 py-2">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                <div className="flex min-w-0 flex-1 items-baseline gap-2">
                  <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                    {action.key}
                  </span>
                  <Link
                    to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                    params={{
                      workspaceId,
                      projectId: issue.projectId,
                      taskId: action.taskId,
                    }}
                    className={cn(
                      "min-w-0 break-words rounded-sm font-medium text-[13px] leading-[18px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      (action.done || action.cancelled) &&
                        "text-muted-foreground line-through",
                    )}
                  >
                    {action.title}
                  </Link>
                </div>
                <div className="flex w-full items-center gap-1.5 pointer-coarse:gap-3 sm:w-auto sm:shrink-0">
                  {mayEdit ? (
                    <Select
                      value={action.kind}
                      onValueChange={(value) =>
                        value &&
                        change.mutate(
                          { taskId: action.taskId, kind: value as ActionKind },
                          { onError: failed },
                        )
                      }
                    >
                      <SelectTrigger
                        size="sm"
                        className="h-8 w-auto min-w-40 flex-1 text-sm sm:h-7 sm:flex-none"
                        aria-label={t("quality:actions.kindOf", {
                          title: action.title,
                        })}
                      >
                        <SelectValue>
                          {labels.actionKind[action.kind]}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {ACTION_KINDS.map((value) => (
                          <SelectItem key={value} value={value}>
                            {labels.actionKind[value]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Badge variant="outline">
                      {labels.actionKind[action.kind]}
                    </Badge>
                  )}
                  {mayEdit && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="shrink-0 text-muted-foreground hover:text-foreground"
                      aria-label={t("quality:actions.remove", {
                        title: action.title,
                      })}
                      title={t("quality:actions.remove", {
                        title: action.title,
                      })}
                      onClick={() =>
                        remove.mutate(action.taskId, { onError: failed })
                      }
                    >
                      <X aria-hidden />
                    </Button>
                  )}
                </div>
              </div>
              {mayEdit ? (
                <ActionTaskFields workspaceId={workspaceId} action={action} />
              ) : (
                <MetaLine
                  parts={[
                    action.assignees.map((person) => person.name).join(", "),
                    <ActionDue
                      key="due"
                      done={action.done}
                      cancelled={action.cancelled}
                      dueDate={action.dueDate}
                      dateText={shortDate(action.dueDate, i18n.language)}
                    />,
                  ]}
                />
              )}
            </li>
          ))}
        </SectionList>
      )}
      {mayEdit && adding && (
        <InlineAddForm
          label={t("quality:actions.newTitle")}
          onSubmit={submit}
          footer={
            <>
              <Button type="button" variant="ghost" size="sm" onClick={reset}>
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                size="sm"
                loading={add.isPending}
                disabled={!title.trim()}
              >
                {t("quality:actions.add")}
              </Button>
            </>
          }
        >
          <div className="grid gap-3 sm:grid-cols-[13rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor={ids.kind}>{t("quality:actions.kind")}</Label>
              <Select
                value={kind}
                onValueChange={(value) =>
                  setKind((value as ActionKind) ?? "containment")
                }
              >
                <SelectTrigger id={ids.kind} className="w-full">
                  <SelectValue>{labels.actionKind[kind]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {ACTION_KINDS.map((value) => (
                    <SelectItem key={value} value={value}>
                      {labels.actionKind[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.title}>{t("quality:actions.newTitle")}</Label>
              <Input
                id={ids.title}
                required
                maxLength={200}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder={t("quality:actions.titlePlaceholder")}
              />
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {canAssignTasks() && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.owner}>
                  {t("quality:fields.assignees")}
                </Label>
                <div className="[&_button]:w-full">
                  <ProjectMemberPicker
                    id={ids.owner}
                    workspaceId={workspaceId}
                    value={ownerId}
                    onChange={setOwnerId}
                    label={t("quality:fields.assignees")}
                    noneLabel={t("quality:actions.noOwner")}
                  />
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={ids.due}>{t("quality:fields.dueDate")}</Label>
              <Input
                id={ids.due}
                type="date"
                value={dueDay}
                onChange={(event) => setDueDay(event.target.value)}
              />
            </div>
          </div>
        </InlineAddForm>
      )}
    </QualitySection>
  );
}
