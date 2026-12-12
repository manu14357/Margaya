import { useNavigate } from "@tanstack/react-router";
import {
  ClipboardCheck,
  GraduationCap,
  History,
  Pencil,
  Power,
  SearchX,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import RecordFavoriteButton from "@/components/app-record/record-favorite-button";
import RecordHistory from "@/components/app-record/record-history";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSkeleton,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import {
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { SkillDetail } from "@/fetchers/people/skills";
import { useSkillMutations } from "@/hooks/mutations/people/use-skill-mutations";
import { useSkill, useSkillPeople } from "@/hooks/queries/people/use-skills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import type { ModuleSearch } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { GiveSkillDialog } from "./held-skill-dialogs";
import { HeldSkillRows } from "./held-skills";
import { useSkillHistory } from "./people-history";
import { peopleLink, SKILL_RECORD } from "./people-ui";
import { SkillDialog } from "./skill-dialogs";
import { SkillNeeds } from "./skill-needs";

const VIEWS = ["people", "needs", "history"] as const;
type View = (typeof VIEWS)[number];

type SkillPageProps = {
  workspaceId: string;
  skillId: string;
  search: ModuleSearch;
};

/** One skill: who has it, until when, and which work asks for it. */
export function SkillPage({ workspaceId, skillId, search }: SkillPageProps) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="people">
      <PageTitle title={t("people:skills.one")} />
      <SkillLoader
        workspaceId={workspaceId}
        skillId={skillId}
        search={search}
      />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while People is off. */
function SkillLoader({ workspaceId, skillId, search }: SkillPageProps) {
  const { t } = useTranslation();
  const skill = useSkill(workspaceId, skillId);
  const missing =
    skill.error instanceof HttpError &&
    (skill.error.status === 404 || skill.error.status === 403);
  const back = (
    <TopBarBack
      label={t("people:skills.back")}
      link={peopleLink(workspaceId, "skills")}
    />
  );
  if (skill.data && !missing) {
    return (
      <SkillView
        key={skill.data.id}
        workspaceId={workspaceId}
        skill={skill.data}
        back={back}
        search={search}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("people:tabs.skills")} back={back} />
      <Layout.Content>
        {skill.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("people:skills.notFoundTitle")}
            description={t("people:skills.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void skill.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

function SkillView({
  workspaceId,
  skill,
  back,
  search,
}: {
  workspaceId: string;
  skill: SkillDetail;
  back: React.ReactNode;
  search: ModuleSearch;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canUpdateSkills } = useWorkspacePermission();
  const keeps = canUpdateSkills();
  const people = useSkillPeople(workspaceId, skill.id);
  const { update, remove } = useSkillMutations(workspaceId, skill.id);
  const history = useSkillHistory();
  const [step, setStep] = useState<"edit" | "give" | "delete" | null>(null);
  const view: View = VIEWS.find((one) => one === search.view) ?? "people";
  const held = people.data ?? [];
  const asked =
    skill.requirements.length + (skill.process?.requiresSkill ? 1 : 0);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("people:skills.failed")));

  return (
    <>
      <RecordPageShell
        title={skill.name}
        place={t("people:tabs.skills")}
        back={back}
        status={
          !skill.active && (
            <Badge variant="outline">{t("people:skills.off")}</Badge>
          )
        }
        meta={skill.description && <span>{skill.description}</span>}
        primaryAction={
          <>
            <RecordFavoriteButton
              workspaceId={workspaceId}
              recordType={SKILL_RECORD}
              recordId={skill.id}
              name={skill.name}
              path={`people/skills/${skill.id}`}
            />
            {keeps && skill.active && (
              <RecordPrimaryAction
                icon={UserPlus}
                label={t("people:skills.give.action")}
                onClick={() => setStep("give")}
              />
            )}
          </>
        }
        moreActions={
          keeps
            ? [
                {
                  id: "edit",
                  label: t("people:skills.editAction"),
                  icon: Pencil,
                  onSelect: () => setStep("edit"),
                },
                {
                  id: "active",
                  label: skill.active
                    ? t("people:skills.turnOff")
                    : t("people:skills.turnOn"),
                  icon: Power,
                  onSelect: () =>
                    update.mutate(
                      { active: !skill.active },
                      {
                        onSuccess: () =>
                          toast.success(t("people:skills.saved")),
                        onError: failed,
                      },
                    ),
                },
                {
                  id: "delete",
                  label: t("people:skills.delete.action"),
                  icon: Trash2,
                  destructive: true,
                  onSelect: () => setStep("delete"),
                },
              ]
            : []
        }
        tabs={[
          {
            value: "people",
            label: t("people:skills.page.people"),
            icon: Users,
            badge:
              held.length > 0 ? <TabCount count={held.length} /> : undefined,
          },
          {
            value: "needs",
            label: t("people:skills.page.needs"),
            icon: ClipboardCheck,
            badge: asked > 0 ? <TabCount count={asked} /> : undefined,
          },
          {
            value: "history",
            label: t("people:skills.page.history"),
            icon: History,
          },
        ]}
        tab={view}
        onTabChange={(next) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/people/skills/$skillId",
            params: { workspaceId, skillId: skill.id },
            search: next === "people" ? {} : { view: next },
            replace: true,
          })
        }
        properties={
          <PropertyPanel title={t("people:skills.page.about")}>
            <PropertyRow label={t("people:skills.process")}>
              {skill.process?.name ?? t("people:skills.noProcess")}
            </PropertyRow>
            <PropertyRow label={t("people:skills.lasts")}>
              {skill.validDays
                ? t("people:skills.days", { count: skill.validDays })
                : t("people:skills.forGood")}
            </PropertyRow>
          </PropertyPanel>
        }
      >
        {view === "people" &&
          (people.isPending ? (
            <RowsSkeleton />
          ) : !people.data ? (
            <LoadError onRetry={() => void people.refetch()} />
          ) : held.length === 0 ? (
            <EmptyState
              icon={<GraduationCap aria-hidden />}
              title={t("people:skills.nobodyTitle")}
              description={t("people:skills.nobodyDescription")}
              action={
                keeps && skill.active ? (
                  <Button size="sm" onClick={() => setStep("give")}>
                    <UserPlus aria-hidden />
                    {t("people:skills.give.action")}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-hidden rounded-md border border-border bg-card">
              <HeldSkillRows
                workspaceId={workspaceId}
                held={held}
                show="person"
              />
            </div>
          ))}
        {view === "needs" && (
          <SkillNeeds workspaceId={workspaceId} skill={skill} />
        )}
        {view === "history" && (
          <RecordHistory
            workspaceId={workspaceId}
            recordType={SKILL_RECORD}
            recordId={skill.id}
            {...history}
          />
        )}
      </RecordPageShell>

      {step === "edit" && (
        <SkillDialog
          workspaceId={workspaceId}
          skill={skill}
          onClose={() => setStep(null)}
        />
      )}
      {step === "give" && (
        <GiveSkillDialog
          workspaceId={workspaceId}
          target={{ skill, holders: held }}
          onClose={() => setStep(null)}
        />
      )}
      <ConfirmDelete
        name={skill.name}
        description={t("people:skills.delete.description")}
        open={step === "delete"}
        onOpenChange={(open) => !open && setStep(null)}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("people:skills.delete.done"));
              void navigate({
                to: "/dashboard/workspace/$workspaceId/people",
                params: { workspaceId },
                search: { tab: "skills" },
              });
            },
            onError: (caught) => {
              failed(caught);
              setStep(null);
            },
          })
        }
      />
    </>
  );
}

function TabCount({ count }: { count: number }) {
  return (
    <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
  );
}
