import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ProjectMemberPicker from "@/components/project/project-member-picker";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCreateIssue } from "@/hooks/mutations/quality/use-quality-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import {
  useIssueTemplates,
  useIssueTypes,
} from "@/hooks/queries/quality/use-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { EMPTY_LINE, type LineDraft, LineFields } from "./line-fields";
import {
  ACTION_KINDS,
  type ActionKind,
  SEVERITIES,
  type Severity,
  SOURCES,
  type Source,
  useQualityLabels,
} from "./quality-labels";
import { dayToIso, errorText, readQuantity } from "./quality-states";
import { SeverityMark } from "./quality-ui";

const NO_TYPE = "none";
const NO_TEMPLATE = "none";

type Props = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: (issueId: string) => void;
  /** Open the NCR on this existing task instead of a new one. */
  taskId?: string;
  /** What the opener knows already; the person can change all of it. */
  defaults?: {
    projectId?: string;
    title: string;
    description: string;
    itemId?: string;
    itemName?: string;
    /** Where the problem came from, for example a supplier return. */
    source?: Source;
    /** The affected quantity, for the NCR and its first line. */
    quantity?: string;
  };
};

/** Opens an NCR: a new task in a chosen project, or an existing task. */
export function IssueFormDialog({
  workspaceId,
  open,
  onOpenChange,
  onCreated,
  taskId,
  defaults,
}: Props) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    project: useId(),
    title: useId(),
    description: useId(),
    severity: useId(),
    source: useId(),
    type: useId(),
    quantity: useId(),
    owner: useId(),
    due: useId(),
    action: useId(),
    template: useId(),
  };
  const { canAssignTasks, canCreateTasks, canInProject } =
    useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  const types = useIssueTypes(workspaceId, false, open);
  const templates = useIssueTemplates(workspaceId, open);
  const [templateId, setTemplateId] = useState(NO_TEMPLATE);
  const create = useCreateIssue(workspaceId);
  const [projectId, setProjectId] = useState(defaults?.projectId ?? "");
  const [title, setTitle] = useState(defaults?.title ?? "");
  const [description, setDescription] = useState(defaults?.description ?? "");
  const [severity, setSeverity] = useState<Severity>("minor");
  const [source, setSource] = useState<Source>(defaults?.source ?? "internal");
  const [typeId, setTypeId] = useState(NO_TYPE);
  const [quantity, setQuantity] = useState(defaults?.quantity ?? "");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [dueDay, setDueDay] = useState("");
  const firstLine: LineDraft = defaults?.itemId
    ? {
        ...EMPTY_LINE,
        itemId: defaults.itemId,
        description: defaults.itemName ?? "",
        quantity: defaults.quantity ?? "",
      }
    : EMPTY_LINE;
  const [line, setLine] = useState<LineDraft>(firstLine);
  const [kinds, setKinds] = useState<readonly ActionKind[]>([]);
  const [error, setError] = useState<string | null>(null);

  const projectList = (
    (projects ?? []) as { id: string; name: string; archivedAt?: unknown }[]
  ).filter(
    // A new NCR is a new task in the chosen project.
    (project) => !project.archivedAt && canInProject(project.id, "createTasks"),
  );
  const chosenProject = projectList.find((project) => project.id === projectId);
  const typeList = types.data?.types ?? [];
  const onlyProject = projectList.length === 1 ? projectList[0].id : null;

  // With one project there is nothing to choose.
  useEffect(() => {
    if (open && onlyProject && !projectId) setProjectId(onlyProject);
  }, [open, onlyProject, projectId]);

  const templateList = templates.data?.templates ?? [];
  const chosen = templateList.find((one) => one.id === templateId);
  // The template's actions replace the kinds ticked here.
  const templateActions = chosen?.actions ?? [];
  /** Fills the form from a template; what the opener knew stays. */
  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const template = templateList.find((one) => one.id === id);
    if (!template) return;
    if (template.title && !defaults?.title) setTitle(template.title);
    if (template.description && !defaults?.description) {
      setDescription(template.description);
    }
    if (template.severity) setSeverity(template.severity);
    if (template.source) setSource(template.source);
    if (
      template.issueTypeId &&
      typeList.some((type) => type.id === template.issueTypeId)
    ) {
      setTypeId(template.issueTypeId);
    }
    if (template.lineDescription && !line.description.trim()) {
      setLine({ ...line, description: template.lineDescription });
    }
  };

  const reset = () => {
    setTemplateId(NO_TEMPLATE);
    setTitle(defaults?.title ?? "");
    setDescription(defaults?.description ?? "");
    setSeverity("minor");
    setSource(defaults?.source ?? "internal");
    setTypeId(NO_TYPE);
    setQuantity(defaults?.quantity ?? "");
    setOwnerId(null);
    setDueDay("");
    setLine(firstLine);
    setKinds([]);
    setError(null);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const amount = readQuantity(quantity);
    const lineAmount = readQuantity(line.quantity);
    if (amount === undefined || lineAmount === undefined) {
      setError(t("quality:form.quantityInvalid"));
      return;
    }
    try {
      const issue = await create.mutateAsync({
        ...(taskId
          ? { taskId }
          : {
              projectId,
              title: title.trim(),
              // A cleared description stays cleared, not the template's.
              ...(description.trim() || chosen
                ? { description: description.trim() }
                : {}),
              ...(ownerId ? { assigneeIds: [ownerId] } : {}),
              ...(dueDay ? { dueDate: dayToIso(dueDay) } : {}),
            }),
        ...(chosen ? { templateId: chosen.id } : {}),
        severity,
        source,
        issueTypeId: typeId === NO_TYPE ? null : typeId,
        quantity: amount,
        ...(line.description.trim()
          ? {
              lines: [
                {
                  itemId: line.itemId,
                  description: line.description.trim(),
                  lotOrSerial: line.lot.trim() || null,
                  ...(line.lotId ? { lotId: line.lotId } : {}),
                  quantity: lineAmount,
                },
              ],
            }
          : chosen
            ? { lines: [] }
            : {}),
        // Without task:create, no sub-task can open: the template's actions
        // are left out rather than refusing the NCR.
        ...(templateActions.length > 0 && !canCreateTasks()
          ? { actions: [] }
          : {}),
        // In the order the work happens, whatever order they were ticked in.
        ...(templateActions.length === 0 && kinds.length > 0
          ? {
              actions: ACTION_KINDS.filter((kind) => kinds.includes(kind)).map(
                (kind) => ({
                  kind,
                  title: (title.trim()
                    ? t("quality:form.actionTitle", {
                        kind: labels.actionKind[kind],
                        title: title.trim(),
                      })
                    : labels.actionKind[kind]
                  ).slice(0, 200),
                }),
              ),
            }
          : {}),
      });
      toast.success(t("quality:toast.issueCreated", { number: issue.number }));
      reset();
      onOpenChange(false);
      onCreated?.(issue.id);
    } catch (caught) {
      setError(errorText(caught, t("quality:toast.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:form.newTitle")}</DialogTitle>
            <DialogDescription>
              {taskId
                ? t("quality:form.onTaskDescription")
                : t("quality:form.newDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            {templateList.length > 0 && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.template}>
                  {t("quality:templates.use")}
                </Label>
                <Select
                  value={templateId}
                  onValueChange={(value) =>
                    applyTemplate(String(value ?? NO_TEMPLATE))
                  }
                >
                  <SelectTrigger id={ids.template} className="w-full">
                    <SelectValue>
                      {templateList.find((one) => one.id === templateId)
                        ?.name ?? t("quality:templates.none")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_TEMPLATE}>
                      {t("quality:templates.none")}
                    </SelectItem>
                    {templateList.map((one) => (
                      <SelectItem key={one.id} value={one.id}>
                        {one.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            {!taskId && (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.project}>
                    {t("quality:form.project")}
                  </Label>
                  <Select
                    value={projectId}
                    onValueChange={(value) => setProjectId(String(value ?? ""))}
                  >
                    <SelectTrigger id={ids.project} className="w-full">
                      <SelectValue>
                        {chosenProject?.name ??
                          t("quality:form.projectPlaceholder")}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {projectList.map((project) => (
                        <SelectItem key={project.id} value={project.id}>
                          {project.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.title}>{t("quality:form.title")}</Label>
                  <Input
                    id={ids.title}
                    required
                    maxLength={200}
                    value={title}
                    placeholder={t("quality:form.titlePlaceholder")}
                    onChange={(event) => setTitle(event.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.description}>
                    {t("quality:form.description")}
                  </Label>
                  <Textarea
                    id={ids.description}
                    maxLength={5000}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                </div>
              </>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={ids.severity}>
                  {t("quality:fields.severity")}
                </Label>
                <Select
                  value={severity}
                  onValueChange={(value) =>
                    setSeverity((value as Severity) ?? "minor")
                  }
                >
                  <SelectTrigger id={ids.severity} className="w-full">
                    <SelectValue>
                      <SeverityMark
                        severity={severity}
                        className="font-normal text-sm"
                      />
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {SEVERITIES.map((value) => (
                      <SelectItem key={value} value={value}>
                        <SeverityMark
                          severity={value}
                          className="font-normal text-sm"
                        />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.source}>{t("quality:fields.source")}</Label>
                <Select
                  value={source}
                  onValueChange={(value) =>
                    setSource((value as Source) ?? "internal")
                  }
                >
                  <SelectTrigger id={ids.source} className="w-full">
                    <SelectValue>{labels.source[source]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {SOURCES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {labels.source[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.type}>{t("quality:fields.type")}</Label>
                <Select
                  value={typeId}
                  onValueChange={(value) => setTypeId(String(value ?? NO_TYPE))}
                >
                  <SelectTrigger id={ids.type} className="w-full">
                    <SelectValue>
                      {typeList.find((type) => type.id === typeId)?.name ??
                        t("quality:fields.noType")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NO_TYPE}>
                      {t("quality:fields.noType")}
                    </SelectItem>
                    {typeList.map((type) => (
                      <SelectItem key={type.id} value={type.id}>
                        {type.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.quantity}>
                  {t("quality:fields.quantity")}
                </Label>
                <Input
                  id={ids.quantity}
                  inputMode="decimal"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </div>
              {!taskId && canAssignTasks() && (
                <div className="min-w-0 space-y-1.5 [&_button]:w-full">
                  <Label htmlFor={ids.owner}>
                    {t("quality:fields.assignees")}
                  </Label>
                  <ProjectMemberPicker
                    id={ids.owner}
                    workspaceId={workspaceId}
                    value={ownerId}
                    onChange={setOwnerId}
                    label={t("quality:fields.assignees")}
                    noneLabel={t("quality:actions.noOwner")}
                  />
                </div>
              )}
              {!taskId && (
                <div className="space-y-1.5">
                  <Label htmlFor={ids.due}>{t("quality:fields.dueDate")}</Label>
                  <Input
                    id={ids.due}
                    type="date"
                    value={dueDay}
                    onChange={(event) => setDueDay(event.target.value)}
                  />
                </div>
              )}
            </div>
            <fieldset className="space-y-2 border-t pt-4">
              <legend className="sr-only">{t("quality:form.material")}</legend>
              <p aria-hidden className="font-medium text-sm">
                {t("quality:form.material")}
              </p>
              <LineFields
                workspaceId={workspaceId}
                value={line}
                onChange={setLine}
                withNote={false}
                required={false}
              />
            </fieldset>
            {canCreateTasks() && (
              <fieldset className="space-y-2 border-t pt-4">
                <legend className="sr-only">{t("quality:form.more")}</legend>
                <p aria-hidden className="font-medium text-sm">
                  {t("quality:form.more")}
                </p>
                {templateActions.length > 0 ? (
                  <>
                    <p className="text-muted-foreground text-xs">
                      {t("quality:templates.steps.fromTemplate")}
                    </p>
                    <ol className="list-decimal space-y-1 ps-5 text-sm">
                      {templateActions.map((action, index) => (
                        <li
                          // biome-ignore lint/suspicious/noArrayIndexKey: the template's list is fixed while the form is open
                          key={index}
                          className="break-words"
                        >
                          <span className="text-muted-foreground">
                            {labels.actionKind[action.kind]}:
                          </span>{" "}
                          {action.title}
                          {action.dueInDays != null && (
                            <span className="text-muted-foreground">
                              {" "}
                              ·{" "}
                              {t("quality:templates.steps.dueAfter", {
                                count: action.dueInDays,
                              })}
                            </span>
                          )}
                        </li>
                      ))}
                    </ol>
                  </>
                ) : (
                  <p className="text-muted-foreground text-xs">
                    {t("quality:form.moreHint")}
                  </p>
                )}
                {templateActions.length === 0 && (
                  <div className="grid grid-cols-1 gap-x-3 min-[420px]:grid-cols-2">
                    {ACTION_KINDS.map((kind) => (
                      <div
                        key={kind}
                        className="flex min-h-8 items-center gap-2 pointer-coarse:min-h-11"
                      >
                        <Checkbox
                          id={`${ids.action}-${kind}`}
                          checked={kinds.includes(kind)}
                          onCheckedChange={(checked) =>
                            setKinds((current) =>
                              checked
                                ? [...current, kind]
                                : current.filter((entry) => entry !== kind),
                            )
                          }
                        />
                        <label
                          htmlFor={`${ids.action}-${kind}`}
                          className="text-sm"
                        >
                          {labels.actionKind[kind]}
                        </label>
                      </div>
                    ))}
                  </div>
                )}
              </fieldset>
            )}
            {chosen && chosen.reviewerIds.length > 0 && (
              <p className="text-muted-foreground text-xs">
                {t("quality:templates.steps.reviewersAsked", {
                  count: chosen.reviewerIds.length,
                })}
              </p>
            )}
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button
              type="submit"
              loading={create.isPending}
              disabled={!taskId && (!projectId || !title.trim())}
            >
              {t("quality:form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
