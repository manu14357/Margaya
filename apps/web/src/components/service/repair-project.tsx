import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormField } from "@/components/purchasing/supplier-ui";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useServiceSettings } from "@/hooks/queries/service/use-jobs";

/**
 * A repair makes a service job. While the Service settings name no project
 * for jobs, the dialog asks for one; otherwise nothing shows.
 */
export function useRepairProject(
  workspaceId: string,
  open: boolean,
  needed: boolean,
) {
  const { t } = useTranslation();
  const id = useId();
  const settings = useServiceSettings(workspaceId, open);
  const asks =
    needed && settings.data !== undefined && !settings.data.jobProject;
  const { data: projects } = useGetProjects({ workspaceId });
  const [projectId, setProjectId] = useState<string | null>(null);
  useEffect(() => {
    if (open) setProjectId(null);
  }, [open]);
  const field = asks ? (
    <FormField
      id={id}
      label={t("service:returns.repairProject.label")}
      hint={t("service:returns.repairProject.hint")}
    >
      <OptionSelect
        id={id}
        value={projectId}
        noneLabel={t("service:returns.repairProject.choose")}
        options={(projects ?? []).map((project) => ({
          value: project.id,
          label: project.name,
        }))}
        onChange={setProjectId}
      />
    </FormField>
  ) : null;
  return {
    field,
    ready: !asks || projectId !== null,
    input: asks && projectId ? { jobProjectId: projectId } : {},
  };
}
