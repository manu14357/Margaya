import { FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsSection,
} from "@/components/settings-layout";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import type { IssueTemplate } from "@/fetchers/quality/quality";
import {
  useDeleteIssueTemplate,
  useSaveIssueTemplate,
} from "@/hooks/mutations/quality/use-quality-mutations";
import {
  useIssueTemplates,
  useIssueTypes,
} from "@/hooks/queries/quality/use-quality";
import { toast } from "@/lib/toast";
import {
  type ActionDraft,
  actionsBody,
  dueDaysValid,
  newActionKey,
  TemplateActionsField,
  TemplateReviewersField,
} from "./issue-template-steps";
import {
  SEVERITIES,
  type Severity,
  SOURCES,
  type Source,
  useQualityLabels,
} from "./quality-labels";
import { errorText, QualityLoadError } from "./quality-states";

const KEEP = "keep";

type Draft = {
  name: string;
  title: string;
  description: string;
  severity: Severity | typeof KEEP;
  source: Source | typeof KEEP;
  issueTypeId: string;
  lineDescription: string;
  actions: ActionDraft[];
  reviewerIds: string[];
  reviewersOrdered: boolean;
};

const draftOf = (template?: IssueTemplate): Draft => ({
  name: template?.name ?? "",
  title: template?.title ?? "",
  description: template?.description ?? "",
  severity: template?.severity ?? KEEP,
  source: template?.source ?? KEEP,
  issueTypeId: template?.issueTypeId ?? KEEP,
  lineDescription: template?.lineDescription ?? "",
  actions: (template?.actions ?? []).map((action) => ({
    key: newActionKey(),
    kind: action.kind,
    title: action.title,
    dueInDays: action.dueInDays == null ? "" : String(action.dueInDays),
  })),
  reviewerIds: template?.reviewerIds ?? [],
  reviewersOrdered: template?.reviewersOrdered ?? false,
});

/** NCR templates: presets that fill a new NCR (workspace admins). */
export function IssueTemplatesSettings({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const templates = useIssueTemplates(workspaceId);
  const remove = useDeleteIssueTemplate(workspaceId);
  const [editing, setEditing] = useState<IssueTemplate | "new" | null>(null);
  const rows = templates.data?.templates ?? [];

  const summary = (template: IssueTemplate) =>
    [
      template.severity ? labels.severity[template.severity] : null,
      template.source ? labels.source[template.source] : null,
      template.title,
      template.actions.length > 0
        ? t("quality:templates.steps.actionCount", {
            count: template.actions.length,
          })
        : null,
      template.reviewerIds.length > 0
        ? t("quality:templates.steps.reviewerCount", {
            count: template.reviewerIds.length,
          })
        : null,
    ]
      .filter(Boolean)
      .join(" · ");

  return (
    <SettingsSection
      title={t("quality:templates.title")}
      description={t("quality:templates.description")}
    >
      {templates.isPending ? (
        <Skeleton className="h-24 w-full rounded-lg" />
      ) : templates.isError ? (
        <QualityLoadError onRetry={() => void templates.refetch()} />
      ) : rows.length === 0 ? (
        <SettingsEmptyState
          icon={<FileText />}
          title={t("quality:templates.empty")}
        />
      ) : (
        <SettingsGroup>
          {rows.map((template) => (
            <div
              key={template.id}
              className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2"
            >
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-sm">
                  {template.name}
                </p>
                {summary(template) && (
                  <p className="break-words text-muted-foreground text-xs">
                    {summary(template)}
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("quality:templates.editNamed", {
                  name: template.name,
                })}
                title={t("quality:templates.editNamed", {
                  name: template.name,
                })}
                onClick={() => setEditing(template)}
              >
                <Pencil aria-hidden />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("quality:templates.deleteNamed", {
                  name: template.name,
                })}
                title={t("quality:templates.deleteNamed", {
                  name: template.name,
                })}
                onClick={() =>
                  remove.mutate(template.id, {
                    onError: (caught) =>
                      toast.error(
                        errorText(caught, t("quality:toast.saveError")),
                      ),
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
          ))}
        </SettingsGroup>
      )}
      <div>
        <Button variant="outline" onClick={() => setEditing("new")}>
          <Plus aria-hidden />
          {t("quality:templates.add")}
        </Button>
      </div>
      {editing && (
        <TemplateDialog
          workspaceId={workspaceId}
          template={editing === "new" ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </SettingsSection>
  );
}

function TemplateDialog({
  workspaceId,
  template,
  onClose,
}: {
  workspaceId: string;
  template?: IssueTemplate;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const types = useIssueTypes(workspaceId);
  const save = useSaveIssueTemplate(workspaceId);
  const [draft, setDraft] = useState<Draft>(() => draftOf(template));
  const ids = {
    name: useId(),
    title: useId(),
    description: useId(),
    severity: useId(),
    source: useId(),
    type: useId(),
    line: useId(),
  };
  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const typeList = types.data?.types ?? [];

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    save.mutate(
      {
        id: template?.id,
        body: {
          name: draft.name.trim(),
          title: draft.title.trim() || null,
          description: draft.description.trim() || null,
          severity: draft.severity === KEEP ? null : draft.severity,
          source: draft.source === KEEP ? null : draft.source,
          issueTypeId: draft.issueTypeId === KEEP ? null : draft.issueTypeId,
          lineDescription: draft.lineDescription.trim() || null,
          actions: actionsBody(draft.actions),
          reviewerIds: draft.reviewerIds,
          reviewersOrdered:
            draft.reviewersOrdered && draft.reviewerIds.length > 1,
        },
      },
      {
        onSuccess: () => {
          toast.success(t("quality:templates.saved"));
          onClose();
        },
        onError: (caught) =>
          toast.error(errorText(caught, t("quality:toast.saveError"))),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {template
                ? t("quality:templates.editTitle")
                : t("quality:templates.newTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("quality:templates.dialogDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("quality:templates.name")}</Label>
              <Input
                id={ids.name}
                required
                maxLength={100}
                value={draft.name}
                placeholder={t("quality:templates.namePlaceholder")}
                onChange={(event) => set({ name: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.title}>{t("quality:form.title")}</Label>
              <Input
                id={ids.title}
                maxLength={200}
                value={draft.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.description}>
                {t("quality:form.description")}
              </Label>
              <Textarea
                id={ids.description}
                maxLength={5000}
                value={draft.description}
                onChange={(event) => set({ description: event.target.value })}
              />
            </div>
            <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.severity}>
                  {t("quality:fields.severity")}
                </Label>
                <Select
                  value={draft.severity}
                  onValueChange={(value) =>
                    set({ severity: (value as Severity) ?? KEEP })
                  }
                >
                  <SelectTrigger id={ids.severity} className="w-full">
                    <SelectValue>
                      {draft.severity === KEEP
                        ? t("quality:templates.notSet")
                        : labels.severity[draft.severity]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={KEEP}>
                      {t("quality:templates.notSet")}
                    </SelectItem>
                    {SEVERITIES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {labels.severity[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.source}>{t("quality:fields.source")}</Label>
                <Select
                  value={draft.source}
                  onValueChange={(value) =>
                    set({ source: (value as Source) ?? KEEP })
                  }
                >
                  <SelectTrigger id={ids.source} className="w-full">
                    <SelectValue>
                      {draft.source === KEEP
                        ? t("quality:templates.notSet")
                        : labels.source[draft.source]}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={KEEP}>
                      {t("quality:templates.notSet")}
                    </SelectItem>
                    {SOURCES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {labels.source[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {typeList.length > 0 && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.type}>{t("quality:fields.type")}</Label>
                  <Select
                    value={draft.issueTypeId}
                    onValueChange={(value) =>
                      set({ issueTypeId: String(value ?? KEEP) })
                    }
                  >
                    <SelectTrigger id={ids.type} className="w-full">
                      <SelectValue>
                        {typeList.find((type) => type.id === draft.issueTypeId)
                          ?.name ?? t("quality:templates.notSet")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={KEEP}>
                        {t("quality:templates.notSet")}
                      </SelectItem>
                      {typeList.map((type) => (
                        <SelectItem key={type.id} value={type.id}>
                          {type.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.line}>
                {t("quality:templates.lineDescription")}
              </Label>
              <Input
                id={ids.line}
                maxLength={200}
                value={draft.lineDescription}
                placeholder={t("quality:lines.descriptionPlaceholder")}
                onChange={(event) =>
                  set({ lineDescription: event.target.value })
                }
              />
            </div>
            <TemplateActionsField
              value={draft.actions}
              onChange={(actions) => set({ actions })}
            />
            <TemplateReviewersField
              workspaceId={workspaceId}
              value={draft.reviewerIds}
              ordered={draft.reviewersOrdered}
              onChange={(reviewerIds) => set({ reviewerIds })}
              onOrderedChange={(reviewersOrdered) => set({ reviewersOrdered })}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={save.isPending}
              disabled={
                !draft.name.trim() ||
                !draft.actions.every((row) => dueDaysValid(row.dueInDays))
              }
            >
              {t("quality:lines.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
