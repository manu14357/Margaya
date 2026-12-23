import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import {
  ListRowLink,
  LoadError,
  MetaLine,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { CompactDate } from "@/components/ui/compact-date";
import type {
  InstructionRef,
  InstructionRunSummary,
} from "@/fetchers/production/instructions";
import {
  useInstructionRuns,
  useInstructionUse,
} from "@/hooks/queries/production/use-instructions";

/** The operations and tasks that ask for this instruction. */
export function InstructionUseLists({
  workspaceId,
  instructionId,
}: InstructionRef) {
  const { t } = useTranslation();
  const use = useInstructionUse({ workspaceId, instructionId });
  const required = (
    <Badge variant="outline" size="sm">
      {t("production:instructions.steps.required")}
    </Badge>
  );
  const operations = use.data?.operations ?? [];
  const tasks = use.data?.tasks ?? [];
  return (
    <RecordSection
      id="instruction-use"
      title={t("production:instructions.tabs.use")}
    >
      {use.isPending ? (
        <RowsSkeleton rows={2} />
      ) : use.isError && !use.data ? (
        <LoadError onRetry={() => void use.refetch()} />
      ) : operations.length + tasks.length === 0 ? (
        <SectionEmpty>{t("production:instructions.use.none")}</SectionEmpty>
      ) : (
        <SectionList>
          {operations.map((operation) => (
            <li key={operation.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                    params={{ workspaceId, itemId: operation.item.id }}
                  />
                }
                number={operation.item.number}
                title={`${operation.item.name} · ${operation.name}`}
                meta={
                  <>
                    {operation.required && required}
                    <MetaLine
                      parts={[
                        t("production:instructions.use.methodVersion", {
                          version: operation.methodVersion,
                        }),
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
          {tasks.map((task) => (
            <li key={task.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
                    params={{
                      workspaceId,
                      projectId: task.projectId,
                      taskId: task.id,
                    }}
                  />
                }
                number={task.key}
                title={task.title}
                meta={task.required ? required : undefined}
              />
            </li>
          ))}
        </SectionList>
      )}
    </RecordSection>
  );
}

/** Who followed it, newest first. */
export function InstructionRunList({
  workspaceId,
  instructionId,
}: InstructionRef) {
  const { t } = useTranslation();
  const runs = useInstructionRuns({ workspaceId, instructionId });
  return (
    <RecordSection
      id="instruction-runs"
      title={t("production:instructions.runs.title")}
    >
      {runs.isPending ? (
        <RowsSkeleton rows={2} />
      ) : runs.isError && !runs.data ? (
        <LoadError onRetry={() => void runs.refetch()} />
      ) : runs.data.runs.length === 0 ? (
        <SectionEmpty>{t("production:instructions.runs.empty")}</SectionEmpty>
      ) : (
        <>
          <SectionList>
            {runs.data.runs.map((run) => (
              <li key={run.id}>
                <RunRow workspaceId={workspaceId} run={run} />
              </li>
            ))}
          </SectionList>
          {runs.data.more && (
            <p className="text-muted-foreground text-xs">
              {t("production:instructions.runs.more")}
            </p>
          )}
        </>
      )}
    </RecordSection>
  );
}

function RunRow({
  workspaceId,
  run,
}: {
  workspaceId: string;
  run: InstructionRunSummary;
}) {
  const { t } = useTranslation();
  const { task, operation, lot } = run;
  return (
    <ListRowLink
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/production/floor/runs/$runId"
          params={{ workspaceId, runId: run.id }}
        />
      }
      number={operation?.workOrder.number ?? task.key}
      title={operation?.name ?? task.title}
      meta={
        <>
          <RunStatusBadge run={run} />
          <MetaLine
            parts={[
              t("production:instructions.versionShort", {
                version: run.version,
              }),
              lot?.number,
              run.finishedBy ?? run.startedBy,
              <CompactDate
                key="date"
                value={run.finishedAt ?? run.startedAt}
              />,
            ]}
          />
        </>
      }
    />
  );
}

export function RunStatusBadge({
  run,
}: {
  run: Pick<InstructionRunSummary, "finishedAt" | "overrideReason">;
}) {
  const { t } = useTranslation();
  if (!run.finishedAt) {
    return (
      <Badge variant="info" size="sm">
        {t("production:instructions.runs.open")}
      </Badge>
    );
  }
  return run.overrideReason ? (
    <Badge variant="warning" size="sm">
      {t("production:instructions.runs.overridden")}
    </Badge>
  ) : (
    <Badge variant="success" size="sm">
      {t("production:instructions.runs.finished")}
    </Badge>
  );
}
