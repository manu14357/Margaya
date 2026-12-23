import { useNavigate } from "@tanstack/react-router";
import {
  GraduationCap,
  Plus,
  SearchX,
  TriangleAlert,
  Upload,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { SiteFilter, useSearchText } from "@/components/inventory/list-parts";
import { CsvButton } from "@/components/lots/csv-button";
import {
  EmptyState,
  errorText,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { WorkCenterOptions } from "@/components/maintenance/maintenance-pickers";
import { RecordImportDialog } from "@/components/record-import/record-import-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import { exportSkills, type Skill } from "@/fetchers/people/skills";
import { useImportSkills } from "@/hooks/mutations/people/use-skill-mutations";
import { useDepartments } from "@/hooks/queries/people/use-people";
import {
  useExpiringSkills,
  useSkills,
} from "@/hooks/queries/people/use-skills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { HeldSkillRows } from "./held-skills";
import { skillLink } from "./people-ui";
import { DepartmentPicker } from "./person-picker";
import { SkillDialog } from "./skill-dialogs";
import { SkillMatrixView } from "./skill-matrix";
import { useProcessSkillRule } from "./skill-needs";

const IMPORT_COLUMNS = "email, skill, level, trained_on, expires_on, note";
const VIEWS = ["list", "matrix", "expiring"] as const;
type View = (typeof VIEWS)[number];

/** What people can do: the skills, everybody's, and what runs out. */
export function SkillsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateSkills, canReadPeople, canReadWorkCenters } =
    useWorkspacePermission();
  const keeps = canUpdateSkills();
  const skills = useSkills(workspaceId);
  const departments = useDepartments(workspaceId, canReadPeople());
  const load = useImportSkills(workspaceId);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const view: View = VIEWS.find((one) => one === search.view) ?? "list";
  const labels: Record<View, string> = {
    list: t("people:skills.views.list"),
    matrix: t("people:skills.views.matrix"),
    expiring: t("people:skills.views.expiring"),
  };
  const all = skills.data?.skills ?? [];

  return (
    <>
      <PageActions>
        {keeps && (
          <>
            <HeaderAction
              icon={Plus}
              label={t("people:skills.add")}
              onClick={() => setAdding(true)}
            />
            <MoreActions
              actions={[
                {
                  id: "import",
                  label: t("people:skills.import.action"),
                  icon: Upload,
                  onSelect: () => setImporting(true),
                },
              ]}
            />
          </>
        )}
      </PageActions>
      <ListToolbar
        trailing={
          all.length > 0 ? (
            <CsvButton
              name="skills"
              download={() => exportSkills(workspaceId)}
            />
          ) : undefined
        }
      >
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("people:skills.views.label")}
          value={[view]}
          onValueChange={([next]) => {
            if (next) onSearchChange({ view: String(next) });
          }}
        >
          {VIEWS.map((one) => (
            <Toggle key={one} value={one} className="px-2 text-xs">
              {labels[one]}
            </Toggle>
          ))}
        </ToggleGroup>
        {view === "list" && all.length > 0 && (
          <ToolbarSearch
            value={text}
            onChange={setText}
            label={t("people:skills.search")}
          />
        )}
        {view === "matrix" && (
          <>
            {(departments.data?.length ?? 0) > 0 && (
              <DepartmentPicker
                size="sm"
                className={FILTER_SELECT}
                workspaceId={workspaceId}
                label={t("people:people.department")}
                noneLabel={t("people:people.allDepartments")}
                value={search.departmentId ?? null}
                onChange={(id) => onSearchChange({ departmentId: id ?? "" })}
              />
            )}
            <SiteFilter
              workspaceId={workspaceId}
              value={search.siteId}
              onChange={(siteId) => onSearchChange({ siteId })}
            />
            {canReadWorkCenters() && (
              <WorkCenterOptions
                size="sm"
                className={FILTER_SELECT}
                workspaceId={workspaceId}
                label={t("people:people.fields.workCenter")}
                noneLabel={t("people:skills.allWorkCenters")}
                value={search.workCenterId ?? null}
                onChange={(id) => onSearchChange({ workCenterId: id ?? "" })}
              />
            )}
          </>
        )}
      </ListToolbar>

      {view !== "expiring" &&
        (skills.data?.processesWithoutSkill ?? []).map((process) => (
          <ProcessWithoutSkill
            key={process.id}
            workspaceId={workspaceId}
            process={process}
          />
        ))}

      {view === "matrix" ? (
        <SkillMatrixView
          workspaceId={workspaceId}
          query={{
            ...(search.departmentId
              ? { departmentId: search.departmentId }
              : {}),
            ...(search.siteId ? { siteId: search.siteId } : {}),
            ...(search.workCenterId
              ? { workCenterId: search.workCenterId }
              : {}),
          }}
        />
      ) : view === "expiring" ? (
        <ExpiringView workspaceId={workspaceId} />
      ) : skills.isPending ? (
        <RowsSkeleton />
      ) : !skills.data ? (
        <LoadError onRetry={() => void skills.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          icon={<GraduationCap aria-hidden />}
          title={t("people:skills.emptyTitle")}
          description={t("people:skills.emptyDescription")}
          action={
            keeps ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                {t("people:skills.add")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <SkillRows workspaceId={workspaceId} skills={all} text={search.q} />
      )}

      {adding && (
        <SkillDialog
          workspaceId={workspaceId}
          skill={null}
          onClose={() => setAdding(false)}
          onCreated={(skillId) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/people/skills/$skillId",
              params: { workspaceId, skillId },
            })
          }
        />
      )}
      {keeps && (
        <RecordImportDialog
          open={importing}
          onOpenChange={setImporting}
          title={t("people:skills.import.title")}
          description={t("people:skills.import.description")}
          columns={IMPORT_COLUMNS}
          importKind="skills"
          send={load.mutateAsync}
          pending={load.isPending}
        />
      )}
    </>
  );
}

function SkillRows({
  workspaceId,
  skills,
  text = "",
}: {
  workspaceId: string;
  skills: readonly Skill[];
  text?: string;
}) {
  const { t } = useTranslation();
  const wanted = text.trim().toLocaleLowerCase();
  const shown = skills.filter((skill) =>
    `${skill.name} ${skill.process?.name ?? ""}`
      .toLocaleLowerCase()
      .includes(wanted),
  );
  if (shown.length === 0) {
    return (
      <EmptyState
        icon={<SearchX aria-hidden />}
        title={t("people:skills.noMatchTitle")}
        description={t("people:skills.noMatchDescription")}
      />
    );
  }
  return (
    <ListRows label={t("people:tabs.skills")}>
      {shown.map((skill) => (
        <li key={skill.id}>
          <ListRowLink
            link={skillLink(workspaceId, skill.id)}
            title={skill.name}
            muted={!skill.active}
            meta={
              <>
                {!skill.active && (
                  <Badge variant="outline">{t("people:skills.off")}</Badge>
                )}
                {skill.expired > 0 && (
                  <Badge variant="error">
                    {t("people:skills.expiredCount", { count: skill.expired })}
                  </Badge>
                )}
                {skill.expiring > 0 && (
                  <Badge variant="warning">
                    {t("people:skills.expiringCount", {
                      count: skill.expiring,
                    })}
                  </Badge>
                )}
                <MetaLine
                  parts={[
                    skill.process?.name,
                    t("people:skills.peopleCount", { count: skill.people }),
                  ]}
                />
              </>
            }
          />
        </li>
      ))}
    </ListRows>
  );
}

function ExpiringView({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const expiring = useExpiringSkills(workspaceId);
  if (expiring.isPending) return <RowsSkeleton />;
  if (!expiring.data) {
    return <LoadError onRetry={() => void expiring.refetch()} />;
  }
  if (expiring.data.length === 0) {
    return (
      <EmptyState
        icon={<GraduationCap aria-hidden />}
        title={t("people:skills.nothingExpiresTitle")}
        description={t("people:skills.nothingExpiresDescription")}
      />
    );
  }
  return (
    <HeldSkillRows workspaceId={workspaceId} held={expiring.data} show="both" />
  );
}

/** A process that asks for a skill nobody has set up: nobody can start it. */
function ProcessWithoutSkill({
  workspaceId,
  process,
}: {
  workspaceId: string;
  process: { id: string; name: string };
}) {
  const { t } = useTranslation();
  const rule = useProcessSkillRule(workspaceId);
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-warning/30 border-b bg-warning/8 px-3 py-2 text-sm text-warning-foreground sm:px-4"
    >
      <TriangleAlert aria-hidden className="size-4 shrink-0" />
      <p className="min-w-0 flex-1 basis-60">
        {t("people:skills.processWithout", { process: process.name })}
      </p>
      {rule.allowed && (
        <Button
          size="xs"
          variant="outline"
          loading={rule.isPending}
          onClick={() =>
            void rule
              .save(process.id, { requiresSkill: false })
              .catch((caught) =>
                toast.error(errorText(caught, t("people:skills.failed"))),
              )
          }
        >
          {t("people:skills.dontAsk")}
        </Button>
      )}
    </div>
  );
}
