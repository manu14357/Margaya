import { Link } from "@tanstack/react-router";
import { Plus, TriangleAlert, X } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  ListRowStatic,
  LoadError,
  MetaLine,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { TaskContractor } from "@/fetchers/people/contractors";
import { useTaskContractorMutations } from "@/hooks/mutations/people/use-contractor-mutations";
import {
  useContractors,
  useTaskContractors,
} from "@/hooks/queries/people/use-contractors";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import {
  ContractorBadges,
  useAccessText,
  useContractorWarningLabels,
} from "./contractor-ui";

/**
 * The contractors on a maintenance order or service job. Shown to people who
 * may read People records while the People app is on; a contractor who is
 * not let in today or on the planned day gets a warning, never a block.
 */
export function TaskContractors({
  workspaceId,
  taskId,
  kind,
}: {
  workspaceId: string;
  taskId: string;
  kind: "maintenance" | "service";
}) {
  const { canReadPeople } = useWorkspacePermission();
  const apps = useWorkspaceApps(workspaceId);
  if (!canReadPeople() || !apps.isEnabled("people")) return null;
  return <Section workspaceId={workspaceId} taskId={taskId} kind={kind} />;
}

function Section({
  workspaceId,
  taskId,
  kind,
}: {
  workspaceId: string;
  taskId: string;
  kind: "maintenance" | "service";
}) {
  const { t } = useTranslation();
  const { canUpdateMaintenance, canUpdateServiceJobs } =
    useWorkspacePermission();
  const canEdit =
    kind === "maintenance" ? canUpdateMaintenance() : canUpdateServiceJobs();
  const list = useTaskContractors(workspaceId, taskId);
  const { remove } = useTaskContractorMutations(workspaceId, taskId);
  const [adding, setAdding] = useState(false);
  const rows = list.data?.contractors ?? [];

  return (
    <RecordSection
      id="task-contractors"
      title={t("people:contractors.onTask.title")}
      actions={
        canEdit && list.data ? (
          <Button
            size="xs"
            variant="ghost"
            className="gap-1"
            onClick={() => setAdding(true)}
            data-tip="people.contractors.onTask"
          >
            <Plus className="size-3" aria-hidden />
            {t("people:contractors.onTask.add")}
          </Button>
        ) : undefined
      }
    >
      {list.isPending ? (
        <RowsSkeleton rows={2} />
      ) : !list.data ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("people:contractors.onTask.none")}</SectionEmpty>
      ) : (
        <SectionList>
          {rows.map((contractor) => (
            <li key={contractor.id}>
              <Row
                workspaceId={workspaceId}
                contractor={contractor}
                onRemove={
                  canEdit
                    ? () =>
                        remove.mutate(contractor.id, {
                          onSuccess: () =>
                            toast.success(
                              t("people:contractors.onTask.removed"),
                            ),
                          onError: (caught) =>
                            toast.error(
                              errorText(caught, t("people:contractors.failed")),
                            ),
                        })
                    : undefined
                }
              />
            </li>
          ))}
        </SectionList>
      )}
      {adding && (
        <AddDialog
          workspaceId={workspaceId}
          taskId={taskId}
          taken={rows.map((row) => row.id)}
          onClose={() => setAdding(false)}
        />
      )}
    </RecordSection>
  );
}

function Row({
  workspaceId,
  contractor,
  onRemove,
}: {
  workspaceId: string;
  contractor: TaskContractor;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const warnings = useContractorWarningLabels();
  const accessText = useAccessText();
  return (
    <ListRowStatic
      title={
        <Link
          to="/dashboard/workspace/$workspaceId/people/contractors/$contractorId"
          params={{ workspaceId, contractorId: contractor.id }}
          className={TEXT_LINK}
        >
          {contractor.name}
        </Link>
      }
      meta={
        <>
          <ContractorBadges contractor={contractor} />
          {contractor.warnings
            .filter((warning) => warning !== "inactive")
            .map((warning) => (
              <Badge key={warning} variant="warning">
                <TriangleAlert aria-hidden />
                {warnings[warning]}
              </Badge>
            ))}
          <MetaLine
            parts={[
              contractor.company,
              accessText(contractor),
              contractor.phone,
              contractor.email,
            ]}
          />
        </>
      }
      actions={
        onRemove && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("people:contractors.onTask.remove", {
              name: contractor.name,
            })}
            title={t("people:contractors.onTask.remove", {
              name: contractor.name,
            })}
            onClick={onRemove}
          >
            <X aria-hidden />
          </Button>
        )
      }
    />
  );
}

function AddDialog({
  workspaceId,
  taskId,
  taken,
  onClose,
}: {
  workspaceId: string;
  taskId: string;
  taken: readonly string[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const contractors = useContractors(workspaceId);
  const { add } = useTaskContractorMutations(workspaceId, taskId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options = (contractors.data?.contractors ?? [])
    .filter((one) => !taken.includes(one.id))
    .map((one) => ({
      value: one.id,
      label: one.company ? `${one.name} · ${one.company}` : one.name,
    }));

  const submit = async () => {
    if (!chosen) return;
    setError(null);
    try {
      await add.mutateAsync(chosen);
      toast.success(t("people:contractors.onTask.added"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:contractors.failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("people:contractors.onTask.addTitle")}
      description={t("people:contractors.onTask.addDescription")}
      submitLabel={t("people:contractors.onTask.add")}
      submitDisabled={!chosen}
      pending={add.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {contractors.isPending ? (
        <RowsSkeleton rows={1} />
      ) : !contractors.data ? (
        <LoadError onRetry={() => void contractors.refetch()} />
      ) : options.length === 0 ? (
        <SectionEmpty>{t("people:contractors.onTask.noneToAdd")}</SectionEmpty>
      ) : (
        <FormField
          id={`${id}-contractor`}
          label={t("people:contractors.onTask.contractor")}
        >
          <OptionSelect
            id={`${id}-contractor`}
            value={chosen}
            onChange={setChosen}
            options={options}
          />
        </FormField>
      )}
    </FormDialog>
  );
}
