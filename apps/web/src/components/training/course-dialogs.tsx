import { useNavigate } from "@tanstack/react-router";
import { Building2, User, Wrench, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import {
  DepartmentPicker,
  MemberPicker,
  SkillPicker,
  useMembers,
} from "@/components/people/person-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type {
  AssignInput,
  Assignment,
  CourseDetail,
} from "@/fetchers/training/training";
import {
  useAssignmentMutations,
  useCourseMutations,
  useCreateCourse,
} from "@/hooks/mutations/training/use-training-mutations";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import { useDepartments } from "@/hooks/queries/people/use-people";
import { useSkills } from "@/hooks/queries/people/use-skills";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

const numberOrNull = (text: string) => {
  const value = Number.parseInt(text, 10);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/** A new course, or the details of one. */
export function CourseDialog({
  workspaceId,
  course,
  onClose,
}: {
  workspaceId: string;
  course?: CourseDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const { canReadSkills } = useWorkspacePermission();
  // Passing grants a skill only while the People app is on.
  const grants = useWorkspaceApps(workspaceId).isEnabled("people");
  const create = useCreateCourse(workspaceId);
  const { update } = useCourseMutations(workspaceId, course?.id ?? "");
  const [title, setTitle] = useState(course?.title ?? "");
  const [description, setDescription] = useState(course?.description ?? "");
  const [passMark, setPassMark] = useState(String(course?.passMark ?? 80));
  const [maxAttempts, setMaxAttempts] = useState(
    course?.maxAttempts ? String(course.maxAttempts) : "",
  );
  const [minutes, setMinutes] = useState(
    course?.estimatedMinutes ? String(course.estimatedMinutes) : "",
  );
  const [skillId, setSkillId] = useState<string | null>(
    course?.grantSkillId ?? null,
  );
  const [validDays, setValidDays] = useState(
    course?.skillValidDays ? String(course.skillValidDays) : "",
  );
  const [retrain, setRetrain] = useState(course?.retrainOnRevision ?? true);
  const [error, setError] = useState<string | null>(null);
  const mark = numberOrNull(passMark);

  const submit = async () => {
    setError(null);
    const input = {
      title: title.trim(),
      description: orNull(description),
      passMark: mark ?? 80,
      maxAttempts: numberOrNull(maxAttempts),
      estimatedMinutes: numberOrNull(minutes),
      grantSkillId: skillId,
      skillValidDays: skillId ? numberOrNull(validDays) : null,
      retrainOnRevision: retrain,
    };
    try {
      if (course) {
        await update.mutateAsync(input);
        toast.success(t("training:course.saved"));
        onClose();
      } else {
        const made = await create.mutateAsync(input);
        toast.success(t("training:course.created"));
        onClose();
        void navigate({
          to: "/dashboard/workspace/$workspaceId/training/courses/$courseId",
          params: { workspaceId, courseId: made.id },
        });
      }
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={course ? t("training:course.edit") : t("training:courses.new")}
      description={course ? undefined : t("training:course.newDescription")}
      submitLabel={course ? t("training:save") : t("training:course.create")}
      submitDisabled={!title.trim() || !mark || mark > 100}
      pending={create.isPending || update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField id={`${id}-title`} label={t("training:fields.title")}>
        <Input
          id={`${id}-title`}
          autoFocus
          required
          maxLength={200}
          value={title}
          placeholder={t("training:fields.titlePlaceholder")}
          onChange={(event) => setTitle(event.target.value)}
        />
      </FormField>
      <FormField
        id={`${id}-description`}
        label={t("training:fields.description")}
      >
        <Textarea
          id={`${id}-description`}
          rows={3}
          maxLength={4000}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </FormField>
      <div className="grid gap-3 sm:grid-cols-3">
        <FormField
          id={`${id}-mark`}
          label={t("training:fields.passMark")}
          hint={t("training:fields.passMarkHint")}
        >
          <Input
            id={`${id}-mark`}
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            value={passMark}
            onChange={(event) => setPassMark(event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-tries`}
          label={t("training:fields.maxAttempts")}
          hint={t("training:fields.maxAttemptsHint")}
        >
          <Input
            id={`${id}-tries`}
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            value={maxAttempts}
            onChange={(event) => setMaxAttempts(event.target.value)}
          />
        </FormField>
        <FormField id={`${id}-minutes`} label={t("training:fields.minutes")}>
          <Input
            id={`${id}-minutes`}
            type="number"
            inputMode="numeric"
            min={1}
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
        </FormField>
      </div>
      {grants && canReadSkills() && (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <FormField
            id={`${id}-skill`}
            label={t("training:fields.grantSkill")}
            hint={t("training:fields.grantSkillHint")}
          >
            <SkillPicker
              id={`${id}-skill`}
              workspaceId={workspaceId}
              value={skillId}
              valueName={course?.grantSkillName}
              noneLabel={t("training:fields.noSkill")}
              onChange={setSkillId}
            />
          </FormField>
          {skillId && (
            <FormField
              id={`${id}-days`}
              label={t("training:fields.validDays")}
              hint={t("training:fields.validDaysHint")}
            >
              <Input
                id={`${id}-days`}
                type="number"
                inputMode="numeric"
                min={1}
                value={validDays}
                onChange={(event) => setValidDays(event.target.value)}
              />
            </FormField>
          )}
        </div>
      )}
      <label
        htmlFor={`${id}-retrain`}
        className="flex min-h-8 items-start gap-2 text-sm pointer-coarse:min-h-11"
      >
        <Switch
          id={`${id}-retrain`}
          checked={retrain}
          onCheckedChange={setRetrain}
        />
        <span className="space-y-0.5">
          <span className="block">{t("training:fields.retrain")}</span>
          <span className="block text-muted-foreground text-xs">
            {t("training:fields.retrainHint")}
          </span>
        </span>
      </label>
    </FormDialog>
  );
}

/** Adds one shared page of a project to the course. */
export function AddPageDialog({
  workspaceId,
  course,
  onClose,
}: {
  workspaceId: string;
  course: CourseDetail;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { update } = useCourseMutations(workspaceId, course.id);
  const { data: projects } = useGetProjects({ workspaceId });
  const list = (
    (projects ?? []) as {
      id: string;
      name: string;
      archivedAt?: unknown;
      pagesEnabled?: boolean;
    }[]
  ).filter((project) => !project.archivedAt && project.pagesEnabled !== false);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const pages = useGetPages(projectId ?? "", { enabled: Boolean(projectId) });
  const taken = new Set(course.pages.map((page) => page.id));
  const options = (pages.data ?? [])
    .filter(
      (page) =>
        !page.archivedAt && page.access === "public" && !taken.has(page.id),
    )
    .map((page) => ({
      value: page.id,
      label: page.title || t("training:pages.untitled"),
    }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!pageId) return;
    setError(null);
    try {
      await update.mutateAsync({
        pageIds: [...course.pages.map((page) => page.id), pageId],
      });
      toast.success(t("training:pages.added"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("training:pages.add")}
      description={t("training:pages.addHint")}
      submitLabel={t("training:pages.add")}
      submitDisabled={!pageId}
      pending={update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField id={`${id}-project`} label={t("training:pages.project")}>
        <OptionSelect
          id={`${id}-project`}
          value={projectId}
          onChange={(next) => {
            setProjectId(next);
            setPageId(null);
          }}
          options={list.map((project) => ({
            value: project.id,
            label: project.name,
          }))}
        />
      </FormField>
      {projectId &&
        (pages.isPending ? null : options.length === 0 ? (
          <SectionEmpty>{t("training:pages.noneShared")}</SectionEmpty>
        ) : (
          <FormField id={`${id}-page`} label={t("training:pages.page")}>
            <OptionSelect
              id={`${id}-page`}
              value={pageId}
              onChange={setPageId}
              options={options}
            />
          </FormField>
        ))}
    </FormDialog>
  );
}

type Target = AssignInput["targets"][number] & { name: string };

/** Assigns the course to people, departments or holders of a skill. */
export function AssignDialog({
  workspaceId,
  courseId,
  onAssigned,
  onClose,
}: {
  workspaceId: string;
  courseId: string;
  onAssigned?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { assign } = useCourseMutations(workspaceId, courseId);
  const [kind, setKind] = useState<Target["kind"]>("person");
  const [targets, setTargets] = useState<Target[]>([]);
  const [dueOn, setDueOn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const kindLabels: Record<Target["kind"], string> = {
    person: t("training:assign.kinds.person"),
    department: t("training:assign.kinds.department"),
    skill: t("training:assign.kinds.skill"),
  };
  const icons = { person: User, department: Building2, skill: Wrench };
  // Departments and skills live in the People app.
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canReadPeople, canReadSkills } = useWorkspacePermission();
  const people = isEnabled("people");
  const kinds = (["person", "department", "skill"] as const).filter(
    (one) =>
      one === "person" ||
      (people && (one === "department" ? canReadPeople() : canReadSkills())),
  );
  const add = (targetId: string | null, name: string) => {
    if (!targetId) return;
    setTargets((list) =>
      list.some((one) => one.kind === kind && one.id === targetId)
        ? list
        : [...list, { kind, id: targetId, name }],
    );
  };
  const chosen = (k: Target["kind"]) =>
    targets.filter((one) => one.kind === k).map((one) => one.id);

  const submit = async () => {
    setError(null);
    try {
      const result = await assign.mutateAsync({
        targets: targets.map(({ kind: k, id: targetId }) => ({
          kind: k,
          id: targetId,
        })),
        dueOn: dueOn || null,
        note: orNull(note),
      });
      toast.success(
        result.skipped > 0
          ? t("training:assign.doneSkipped", {
              created: result.created,
              skipped: result.skipped,
            })
          : t("training:assign.done", { count: result.created }),
      );
      onAssigned?.();
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("training:assign.title")}
      description={t("training:assign.description")}
      submitLabel={t("training:assign.action")}
      submitDisabled={targets.length === 0}
      pending={assign.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {kinds.length > 1 && (
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("training:assign.kindLabel")}
          value={[kind]}
          onValueChange={([next]) => next && setKind(next as Target["kind"])}
        >
          {kinds.map((one) => (
            <Toggle key={one} value={one} className="px-2 text-xs">
              {kindLabels[one]}
            </Toggle>
          ))}
        </ToggleGroup>
      )}
      <TargetPicker
        key={kind}
        id={`${id}-target`}
        workspaceId={workspaceId}
        kind={kind}
        label={kindLabels[kind]}
        excludeIds={chosen(kind)}
        onPick={add}
      />
      {targets.length > 0 && (
        <ul
          className="flex flex-wrap gap-1.5"
          aria-label={t("training:assign.chosen")}
        >
          {targets.map((one) => {
            const Icon = icons[one.kind];
            return (
              <li key={`${one.kind}:${one.id}`}>
                <Badge variant="secondary" className="gap-1 pe-0.5">
                  <Icon aria-hidden />
                  <span className="max-w-48 truncate">{one.name}</span>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="size-5"
                    aria-label={t("training:assign.removeTarget", {
                      name: one.name,
                    })}
                    onClick={() =>
                      setTargets((list) =>
                        list.filter(
                          (other) =>
                            !(other.kind === one.kind && other.id === one.id),
                        ),
                      )
                    }
                  >
                    <X aria-hidden />
                  </Button>
                </Badge>
              </li>
            );
          })}
        </ul>
      )}
      <FormField
        id={`${id}-due`}
        label={t("training:fields.dueOn")}
        hint={t("training:assign.dueHint")}
      >
        <Input
          id={`${id}-due`}
          type="date"
          value={dueOn}
          onChange={(event) => setDueOn(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("training:fields.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** One picker per kind; a pick lands in the list and the picker clears. */
function TargetPicker({
  id,
  workspaceId,
  kind,
  label,
  excludeIds,
  onPick,
}: {
  id: string;
  workspaceId: string;
  kind: Target["kind"];
  label: string;
  excludeIds: string[];
  onPick: (id: string | null, name: string) => void;
}) {
  const { members } = useMembers(workspaceId);
  const departments = useDepartments(workspaceId, kind === "department");
  const skills = useSkills(workspaceId, kind === "skill");
  const nameOf = (value: string) =>
    (kind === "person"
      ? members.find((one) => one.id === value)?.name
      : kind === "department"
        ? departments.data?.find((one) => one.id === value)?.name
        : skills.data?.skills.find((one) => one.id === value)?.name) ?? "";
  const pick = (value: string | null) => value && onPick(value, nameOf(value));
  const field = { id, label, value: null };
  if (kind === "person") {
    return (
      <MemberPicker
        {...field}
        workspaceId={workspaceId}
        excludeIds={excludeIds}
        onChange={pick}
      />
    );
  }
  if (kind === "department") {
    return (
      <DepartmentPicker
        {...field}
        workspaceId={workspaceId}
        excludeIds={excludeIds}
        onChange={pick}
      />
    );
  }
  return <SkillPicker {...field} workspaceId={workspaceId} onChange={pick} />;
}

/** Changes an assignment's due day or note. */
export function AssignmentDialog({
  workspaceId,
  assignment,
  onClose,
}: {
  workspaceId: string;
  assignment: Assignment;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { update } = useAssignmentMutations(workspaceId);
  const [dueOn, setDueOn] = useState(assignment.dueOn ?? "");
  const [note, setNote] = useState(assignment.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try {
      await update.mutateAsync({
        assignmentId: assignment.id,
        // An unchanged day stays out: one that has passed is refused.
        ...(dueOn !== (assignment.dueOn ?? "") ? { dueOn: dueOn || null } : {}),
        note: orNull(note),
      });
      toast.success(t("training:assignments.saved"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    }
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("training:assignments.edit")}
      submitLabel={t("training:save")}
      pending={update.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField id={`${id}-due`} label={t("training:fields.dueOn")}>
        <Input
          id={`${id}-due`}
          type="date"
          value={dueOn}
          onChange={(event) => setDueOn(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("training:fields.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Records that someone finished, for training done off the app. */
export function CompleteDialog({
  workspaceId,
  assignmentId,
  person,
  onClose,
}: {
  workspaceId: string;
  assignmentId: string;
  person: { id: string; name: string };
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { complete } = useAssignmentMutations(workspaceId);
  const [completedOn, setCompletedOn] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setError(null);
    try {
      await complete.mutateAsync({
        assignmentId,
        userId: person.id,
        ...(completedOn ? { completedOn } : {}),
        note: orNull(note),
      });
      toast.success(t("training:roster.completed", { name: person.name }));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("training:failed")));
    }
  };
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("training:roster.completeTitle", { name: person.name })}
      description={t("training:roster.completeDescription")}
      submitLabel={t("training:roster.complete")}
      pending={complete.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField
        id={`${id}-day`}
        label={t("training:fields.completedOn")}
        hint={t("training:roster.todayHint")}
      >
        <Input
          id={`${id}-day`}
          type="date"
          value={completedOn}
          onChange={(event) => setCompletedOn(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("training:fields.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
