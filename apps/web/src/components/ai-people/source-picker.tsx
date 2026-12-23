import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormField } from "@/components/purchasing/supplier-ui";
import type { QuestionSource } from "@/fetchers/ai/people";
import { useGetPages } from "@/hooks/queries/page/use-get-pages";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useDocuments } from "@/hooks/queries/quality/use-documents";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

type Kind = QuestionSource["type"];
type Project = {
  id: string;
  name: string;
  archivedAt?: unknown;
  pagesEnabled?: boolean;
};

/** Projects that can hold a page. */
export function usePageProjects(workspaceId: string) {
  const { data } = useGetProjects({ workspaceId });
  return ((data ?? []) as Project[]).filter(
    (project) => !project.archivedAt && project.pagesEnabled !== false,
  );
}

/**
 * What a draft for a course is written from: the course's own pages, a page
 * of a project, or a controlled document in force (Quality on, and the right
 * to read documents). Reports null until one is chosen.
 */
export function SourcePicker({
  workspaceId,
  coursePages,
  onChange,
}: {
  workspaceId: string;
  /** The course has pages of its own to work from. */
  coursePages: boolean;
  onChange: (source: QuestionSource | null) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canReadControlledDocuments } = useWorkspacePermission();
  const documentsOn =
    useWorkspaceApps(workspaceId).isEnabled("quality") &&
    canReadControlledDocuments();
  const [kind, setKind] = useState<Kind>(coursePages ? "course" : "page");
  const [projectId, setProjectId] = useState<string | null>(null);
  const [recordId, setRecordId] = useState<string | null>(null);
  const projects = usePageProjects(workspaceId);
  const pages = useGetPages(projectId ?? "", { enabled: Boolean(projectId) });
  const documents = useDocuments(
    workspaceId,
    { state: "effective" },
    documentsOn && kind === "document",
  );
  const kinds: { value: Kind; label: string }[] = [
    ...(coursePages
      ? [{ value: "course" as const, label: t("ai:people.source.course") }]
      : []),
    { value: "page", label: t("ai:people.source.page") },
    ...(documentsOn
      ? [{ value: "document" as const, label: t("ai:people.source.document") }]
      : []),
  ];
  const choose = (next: string | null) => {
    setRecordId(next);
    onChange(
      !next
        ? null
        : kind === "document"
          ? { type: "document", documentId: next }
          : { type: "page", pageId: next },
    );
  };
  const options =
    kind === "document"
      ? (documents.data?.documents ?? []).map((one) => ({
          value: one.id,
          label: `${one.number} ${one.title}`,
        }))
      : (pages.data ?? [])
          .filter((page) => !page.archivedAt && page.access === "public")
          .map((page) => ({
            value: page.id,
            label: page.title || t("training:pages.untitled"),
          }));
  const loaded = kind === "document" ? documents.data : pages.data;

  return (
    <>
      <FormField id={`${id}-kind`} label={t("ai:people.source.label")}>
        <OptionSelect
          id={`${id}-kind`}
          value={kind}
          onChange={(next) => {
            const chosen = (next ?? "page") as Kind;
            setKind(chosen);
            setRecordId(null);
            onChange(chosen === "course" ? { type: "course" } : null);
          }}
          options={kinds}
        />
      </FormField>
      {kind === "page" && (
        <FormField id={`${id}-project`} label={t("training:pages.project")}>
          <OptionSelect
            id={`${id}-project`}
            value={projectId}
            onChange={(next) => {
              setProjectId(next);
              choose(null);
            }}
            options={projects.map((project) => ({
              value: project.id,
              label: project.name,
            }))}
          />
        </FormField>
      )}
      {(kind === "document" || (kind === "page" && projectId)) &&
        (loaded && options.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {kind === "document"
              ? t("ai:people.source.noDocuments")
              : t("ai:people.source.noPages")}
          </p>
        ) : (
          <FormField
            id={`${id}-record`}
            label={
              kind === "document"
                ? t("ai:people.source.documentLabel")
                : t("training:pages.page")
            }
          >
            <OptionSelect
              id={`${id}-record`}
              value={recordId}
              onChange={choose}
              disabled={!loaded}
              options={options}
            />
          </FormField>
        ))}
    </>
  );
}
