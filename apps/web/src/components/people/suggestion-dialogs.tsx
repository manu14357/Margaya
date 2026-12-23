import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type { Suggestion } from "@/fetchers/people/suggestions";
import {
  useCreateSuggestion,
  useSuggestionMutations,
} from "@/hooks/mutations/people/use-suggestion-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

/** A new idea for the box; anonymous hides who sent it from reviewers. */
export function NewIdeaDialog({
  workspaceId,
  onClose,
}: {
  workspaceId: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const create = useCreateSuggestion(workspaceId);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [anonymous, setAnonymous] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setError(null);
    try {
      await create.mutateAsync({
        title: title.trim(),
        body: orNull(body),
        anonymous,
      });
      toast.success(t("people:suggestions.sent"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:suggestions.failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("people:suggestions.new")}
      description={t("people:suggestions.newDescription")}
      submitLabel={t("people:suggestions.send")}
      submitDisabled={!title.trim()}
      pending={create.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      <FormField
        id={`${id}-title`}
        label={t("people:suggestions.fields.title")}
      >
        <Input
          id={`${id}-title`}
          autoFocus
          required
          maxLength={200}
          value={title}
          placeholder={t("people:suggestions.fields.titlePlaceholder")}
          onChange={(event) => setTitle(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-body`} label={t("people:suggestions.fields.body")}>
        <Textarea
          id={`${id}-body`}
          rows={5}
          maxLength={5000}
          value={body}
          onChange={(event) => setBody(event.target.value)}
        />
      </FormField>
      <label
        htmlFor={`${id}-anonymous`}
        className="flex items-start gap-3 rounded-md border border-border px-3 py-2.5 text-sm"
      >
        <Switch
          id={`${id}-anonymous`}
          checked={anonymous}
          onCheckedChange={setAnonymous}
        />
        <span className="min-w-0">
          <span className="block font-medium">
            {t("people:suggestions.fields.anonymous")}
          </span>
          <span className="block text-muted-foreground text-xs">
            {t("people:suggestions.fields.anonymousHint")}
          </span>
        </span>
      </label>
    </FormDialog>
  );
}

/** Turns an idea into a task in a project the reviewer may add tasks to. */
export function IdeaToTaskDialog({
  workspaceId,
  suggestion,
  onClose,
}: {
  workspaceId: string;
  suggestion: Suggestion;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canInProject } = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const { toTask } = useSuggestionMutations(workspaceId);
  const list = (
    (projects ?? []) as { id: string; name: string; archivedAt?: unknown }[]
  ).filter(
    (project) => !project.archivedAt && canInProject(project.id, "createTasks"),
  );
  const [projectId, setProjectId] = useState<string | null>(
    list.length === 1 ? (list[0]?.id ?? null) : null,
  );
  const [title, setTitle] = useState(suggestion.title);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!projectId) return;
    setError(null);
    try {
      await toTask.mutateAsync({
        suggestionId: suggestion.id,
        projectId,
        title: title.trim() || null,
      });
      toast.success(t("people:suggestions.converted"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:suggestions.failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("people:suggestions.toTask.title")}
      description={t("people:suggestions.toTask.description")}
      submitLabel={t("people:suggestions.toTask.action")}
      submitDisabled={!projectId || !title.trim()}
      pending={toTask.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {list.length === 0 ? (
        <SectionEmpty>{t("people:suggestions.toTask.noProjects")}</SectionEmpty>
      ) : (
        <>
          <FormField
            id={`${id}-project`}
            label={t("people:suggestions.toTask.project")}
          >
            <OptionSelect
              id={`${id}-project`}
              value={projectId}
              onChange={setProjectId}
              options={list.map((project) => ({
                value: project.id,
                label: project.name,
              }))}
            />
          </FormField>
          <FormField
            id={`${id}-title`}
            label={t("people:suggestions.toTask.taskTitle")}
          >
            <Input
              id={`${id}-title`}
              required
              maxLength={200}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </FormField>
        </>
      )}
    </FormDialog>
  );
}
