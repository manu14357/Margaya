import { Link } from "@tanstack/react-router";
import { Link2, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AssetSelect } from "@/components/asset-register/asset-select";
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
import type { IssueDetail, IssueLink } from "@/fetchers/quality/quality";
import {
  useAddLink,
  useRemoveLink,
} from "@/hooks/mutations/quality/use-quality-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useIssueRecordLinks } from "@/hooks/queries/quality/use-quality";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { IssueRecordPicker, type PickedRecord } from "./issue-record-picker";
import {
  type LinkRecordType,
  REFERENCE_KINDS,
  type ReferenceKind,
  useQualityLabels,
} from "./quality-labels";
import { errorText } from "./quality-states";
import {
  InlineAddForm,
  QualitySection,
  SectionEmpty,
  SectionList,
} from "./quality-ui";

type AddableTarget = "record" | "project" | "asset" | "reference";

const LINK_TEXT =
  "min-w-0 flex-1 break-words rounded-sm text-[13px] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * What the NCR is about besides its task: app records (work orders, orders,
 * shipments, customers, ...), projects, assets, inspections and free-text
 * references. A target the caller can't see shows as hidden. Other tasks
 * link through the record's task panel.
 */
export function IssueLinksSection({
  workspaceId,
  issue,
  canEdit,
}: {
  workspaceId: string;
  issue: IssueDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    target: useId(),
    asset: useId(),
    project: useId(),
    referenceKind: useId(),
    referenceText: useId(),
  };
  const add = useAddLink(workspaceId, issue.id);
  const remove = useRemoveLink(workspaceId, issue.id);
  const { canReadAssets } = useWorkspacePermission();
  const { data: projects } = useGetProjects({ workspaceId });
  // The asset picker needs the register; without it, assets are not offered.
  const addable: AddableTarget[] = canReadAssets()
    ? ["record", "asset", "project", "reference"]
    : ["record", "project", "reference"];
  const [adding, setAdding] = useState(false);
  const [chosenTarget, setTarget] = useState<AddableTarget>("record");
  const [record, setRecord] = useState<PickedRecord | null>(null);
  const hasRecords = issue.links.some((link) => link.targetType === "record");
  const recordLinks = useIssueRecordLinks(workspaceId, issue.id, hasRecords);
  const recordOf = (linkId: string) =>
    recordLinks.data?.links.find((row) => row.linkId === linkId);
  const target = addable.includes(chosenTarget) ? chosenTarget : addable[0];
  const [projectId, setProjectId] = useState("");
  const [assetId, setAssetId] = useState<string | null>(null);
  const [referenceKind, setReferenceKind] = useState<ReferenceKind>("item");
  const [referenceText, setReferenceText] = useState("");
  const closed = Boolean(issue.closedAt);
  const mayEdit = canEdit && !closed;
  const projectList = (
    (projects ?? []) as { id: string; name: string; archivedAt?: unknown }[]
  ).filter((project) => !project.archivedAt);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("quality:toast.saveError")));

  const ready =
    (target === "record" && record) ||
    (target === "project" && projectId) ||
    (target === "asset" && assetId) ||
    (target === "reference" && referenceText.trim());

  const reset = () => {
    setRecord(null);
    setProjectId("");
    setAssetId(null);
    setReferenceText("");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      if (target === "record" && record) {
        await add.mutateAsync({
          targetType: "record",
          recordType: record.recordType,
          recordId: record.id,
        });
      } else if (target === "project") {
        await add.mutateAsync({ targetType: "project", projectId });
      } else if (target === "asset" && assetId) {
        await add.mutateAsync({ targetType: "asset", registerItemId: assetId });
      } else if (target === "reference") {
        await add.mutateAsync({
          targetType: "reference",
          referenceKind,
          referenceText: referenceText.trim(),
        });
      }
      reset();
      setAdding(false);
    } catch (caught) {
      failed(caught);
    }
  };

  const describe = (link: IssueLink) => {
    if (link.hidden) return t("quality:links.hidden");
    if (link.targetType === "record") {
      const kind =
        labels.recordType[link.recordType as LinkRecordType] ??
        link.recordType ??
        "";
      const found = recordOf(link.id);
      if (!found) return `${kind}: …`;
      if (found.hidden) return t("quality:links.recordHidden", { kind });
      return [kind, found.number, found.title].filter(Boolean).join(" · ");
    }
    if (link.targetType === "reference") {
      const kind = (link.referenceKind ?? "other") as ReferenceKind;
      return `${labels.referenceKind[kind] ?? kind}: ${link.referenceText ?? ""}`;
    }
    return link.label ?? t("quality:links.missing");
  };

  const linkTo = (link: IssueLink) => {
    if (link.hidden || !link.targetId) return null;
    if (link.targetType === "record") {
      const path = recordOf(link.id)?.path;
      if (!path || path.includes("..")) return null;
      return (
        <Link
          to={`/dashboard/workspace/${workspaceId}/${path}`}
          className={LINK_TEXT}
        >
          {describe(link)}
        </Link>
      );
    }
    if (link.targetType === "asset") {
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/assets/$assetId"
          params={{ workspaceId, assetId: link.targetId }}
          className={LINK_TEXT}
        >
          {describe(link)}
        </Link>
      );
    }
    if (link.targetType === "project") {
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId"
          params={{ workspaceId, projectId: link.targetId }}
          className={LINK_TEXT}
        >
          {describe(link)}
        </Link>
      );
    }
    if (link.targetType === "inspection_run" && link.projectId) {
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/inspections/$runId"
          params={{
            workspaceId,
            projectId: link.projectId,
            runId: link.targetId,
          }}
          className={LINK_TEXT}
        >
          {describe(link)}
        </Link>
      );
    }
    return null;
  };

  return (
    <QualitySection
      id="quality-links-heading"
      title={t("quality:links.title")}
      actions={
        mayEdit && !adding ? (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setAdding(true)}
          >
            <Link2 aria-hidden className="size-3" />
            {t("quality:links.addAction")}
          </Button>
        ) : undefined
      }
    >
      {issue.links.length === 0 ? (
        !adding && <SectionEmpty>{t("quality:links.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {issue.links.map((link) => (
            <li
              key={link.id}
              className="flex min-h-10 items-center gap-3 px-3 py-1.5"
            >
              <span className="w-16 shrink-0 text-muted-foreground text-xs">
                {labels.linkTarget[link.targetType]}
              </span>
              {linkTo(link) ?? (
                <span
                  className={
                    link.hidden
                      ? "min-w-0 flex-1 break-words text-[13px] text-muted-foreground italic"
                      : "min-w-0 flex-1 break-words text-[13px]"
                  }
                >
                  {describe(link)}
                </span>
              )}
              {mayEdit && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="shrink-0 text-muted-foreground hover:text-foreground"
                  aria-label={t("quality:links.remove", {
                    target: describe(link),
                  })}
                  title={t("quality:links.remove", { target: describe(link) })}
                  onClick={() => remove.mutate(link.id, { onError: failed })}
                >
                  <X aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {mayEdit && adding && (
        <InlineAddForm
          label={t("quality:links.addTitle")}
          onSubmit={submit}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  reset();
                  setAdding(false);
                }}
              >
                {t("common:actions.cancel")}
              </Button>
              <Button
                type="submit"
                size="sm"
                loading={add.isPending}
                disabled={!ready}
              >
                {t("quality:links.add")}
              </Button>
            </>
          }
        >
          <div className="grid gap-3 sm:grid-cols-[10rem_minmax(0,1fr)]">
            <div className="space-y-1.5">
              <Label htmlFor={ids.target}>
                {t("quality:links.targetType")}
              </Label>
              <Select
                value={target}
                onValueChange={(value) =>
                  setTarget((value as AddableTarget) ?? addable[0])
                }
              >
                <SelectTrigger id={ids.target} className="w-full">
                  <SelectValue>{labels.linkTarget[target]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {addable.map((value) => (
                    <SelectItem key={value} value={value}>
                      {labels.linkTarget[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {target === "record" && (
              <IssueRecordPicker
                workspaceId={workspaceId}
                value={record}
                onChange={setRecord}
              />
            )}
            {target === "asset" && (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={ids.asset}>{t("quality:links.asset")}</Label>
                <AssetSelect
                  id={ids.asset}
                  workspaceId={workspaceId}
                  projectId={issue.projectId}
                  value={assetId}
                  onChange={setAssetId}
                />
              </div>
            )}
            {target === "project" && (
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor={ids.project}>
                  {t("quality:links.project")}
                </Label>
                <Select
                  value={projectId}
                  onValueChange={(value) => setProjectId(String(value ?? ""))}
                >
                  <SelectTrigger id={ids.project} className="w-full">
                    <SelectValue>
                      {projectList.find((project) => project.id === projectId)
                        ?.name ?? t("quality:form.projectPlaceholder")}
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
            )}
            {target === "reference" && (
              <div className="grid min-w-0 gap-3 min-[480px]:grid-cols-[12rem_minmax(0,1fr)]">
                <div className="space-y-1.5">
                  <Label htmlFor={ids.referenceKind}>
                    {t("quality:links.referenceKind")}
                  </Label>
                  <Select
                    value={referenceKind}
                    onValueChange={(value) =>
                      setReferenceKind((value as ReferenceKind) ?? "other")
                    }
                  >
                    <SelectTrigger id={ids.referenceKind} className="w-full">
                      <SelectValue>
                        {labels.referenceKind[referenceKind]}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {REFERENCE_KINDS.map((value) => (
                        <SelectItem key={value} value={value}>
                          {labels.referenceKind[value]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.referenceText}>
                    {t("quality:links.referenceText")}
                  </Label>
                  <Input
                    id={ids.referenceText}
                    maxLength={200}
                    value={referenceText}
                    onChange={(event) => setReferenceText(event.target.value)}
                    placeholder={t("quality:links.referencePlaceholder")}
                  />
                </div>
              </div>
            )}
          </div>
        </InlineAddForm>
      )}
    </QualitySection>
  );
}
