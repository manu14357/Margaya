import { Link, useNavigate } from "@tanstack/react-router";
import {
  GraduationCap,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  SearchX,
  Trash2,
  Wrench,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import Layout from "@/components/common/layout";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowStatic,
  LoadError,
  PropertyPanel,
  PropertyRow,
  RecordSection,
  RecordSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import PageTitle from "@/components/page-title";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import {
  RecordPageShell,
  RecordPrimaryAction,
} from "@/components/record-page/record-page-shell";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { ContractorDetail } from "@/fetchers/people/contractors";
import { useContractorMutations } from "@/hooks/mutations/people/use-contractor-mutations";
import { useContractor } from "@/hooks/queries/people/use-contractors";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { ContractorDialog, ContractorSkillDialog } from "./contractor-dialogs";
import {
  ContractorBadges,
  useAccessText,
  useContractorKindLabels,
} from "./contractor-ui";
import { peopleLink, SkillExpiry } from "./people-ui";

type Props = { workspaceId: string; contractorId: string };
type HeldSkill = ContractorDetail["skills"][number];

/** One contractor or partner: skills until when, access, orders and jobs. */
export function ContractorPage({ workspaceId, contractorId }: Props) {
  const { t } = useTranslation();
  return (
    <AppGate workspaceId={workspaceId} appKey="people">
      <PageTitle title={t("people:contractors.one")} />
      <ContractorLoader workspaceId={workspaceId} contractorId={contractorId} />
    </AppGate>
  );
}

/** Inside the gate, so nothing is fetched while People is off. */
function ContractorLoader({ workspaceId, contractorId }: Props) {
  const { t } = useTranslation();
  const contractor = useContractor(workspaceId, contractorId);
  const missing =
    contractor.error instanceof HttpError &&
    (contractor.error.status === 404 || contractor.error.status === 403);
  const back = (
    <TopBarBack
      label={t("people:contractors.back")}
      link={peopleLink(workspaceId, "contractors")}
    />
  );
  if (contractor.data && !missing) {
    return (
      <ContractorView
        key={contractor.data.id}
        workspaceId={workspaceId}
        contractor={contractor.data}
        back={back}
      />
    );
  }
  return (
    <Layout>
      <Layout.TopBar title={t("people:tabs.contractors")} back={back} />
      <Layout.Content>
        {contractor.isPending ? (
          <RecordSkeleton />
        ) : missing ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("people:contractors.notFoundTitle")}
            description={t("people:contractors.notFoundDescription")}
          />
        ) : (
          <LoadError onRetry={() => void contractor.refetch()} />
        )}
      </Layout.Content>
    </Layout>
  );
}

type Step =
  | { kind: "edit" }
  | { kind: "delete" }
  | { kind: "skill"; held: HeldSkill | null }
  | { kind: "removeSkill"; held: HeldSkill };

function ContractorView({
  workspaceId,
  contractor,
  back,
}: {
  workspaceId: string;
  contractor: ContractorDetail;
  back: React.ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canUpdatePeople } = useWorkspacePermission();
  const keeps = canUpdatePeople();
  const kinds = useContractorKindLabels();
  const accessText = useAccessText();
  const { update, remove, removeSkill } = useContractorMutations(
    workspaceId,
    contractor.id,
  );
  const [step, setStep] = useState<Step | null>(null);
  const [view, setView] = useState<"skills" | "tasks">("skills");
  const close = () => setStep(null);
  const failed = (caught: unknown) =>
    toast.error(errorText(caught, t("people:contractors.failed")));
  const toggleActive = () =>
    update.mutate(
      { active: !contractor.active },
      {
        onSuccess: () =>
          toast.success(
            contractor.active
              ? t("people:contractors.deactivated")
              : t("people:contractors.activated"),
          ),
        onError: failed,
      },
    );

  return (
    <>
      <RecordPageShell
        title={contractor.name}
        place={t("people:tabs.contractors")}
        back={back}
        status={<ContractorBadges contractor={contractor} />}
        meta={contractor.company && <span>{contractor.company}</span>}
        primaryAction={
          keeps && (
            <RecordPrimaryAction
              icon={Plus}
              label={t("people:contractors.skills.add")}
              onClick={() => setStep({ kind: "skill", held: null })}
            />
          )
        }
        moreActions={
          keeps
            ? [
                {
                  id: "edit",
                  label: t("people:contractors.editAction"),
                  icon: Pencil,
                  onSelect: () => setStep({ kind: "edit" }),
                },
                {
                  id: "active",
                  label: contractor.active
                    ? t("people:contractors.deactivate")
                    : t("people:contractors.activate"),
                  icon: Power,
                  onSelect: toggleActive,
                },
                {
                  id: "delete",
                  label: t("people:contractors.delete.action"),
                  icon: Trash2,
                  destructive: true,
                  onSelect: () => setStep({ kind: "delete" }),
                },
              ]
            : []
        }
        tabs={[
          {
            value: "skills",
            label: t("people:contractors.skills.title"),
            icon: GraduationCap,
            badge:
              contractor.skills.length > 0 ? (
                <TabCount count={contractor.skills.length} />
              ) : undefined,
          },
          {
            value: "tasks",
            label: t("people:contractors.tasks.title"),
            icon: Wrench,
            badge:
              contractor.tasks.length > 0 ? (
                <TabCount count={contractor.tasks.length} />
              ) : undefined,
          },
        ]}
        tab={view}
        onTabChange={(next) => setView(next === "tasks" ? "tasks" : "skills")}
        propertiesOpen
        properties={
          <PropertyPanel title={t("people:contractors.about")}>
            <PropertyRow label={t("people:contractors.fields.kind")}>
              {kinds[contractor.kind]}
            </PropertyRow>
            <PropertyRow label={t("people:contractors.fields.access")}>
              {accessText(contractor)}
            </PropertyRow>
            <PropertyRow label={t("people:contractors.fields.site")}>
              {contractor.site?.name ?? t("people:contractors.noSite")}
            </PropertyRow>
            {keeps && (
              <>
                <PropertyRow label={t("people:contractors.fields.email")}>
                  {contractor.email ? (
                    <a
                      href={`mailto:${contractor.email}`}
                      className={TEXT_LINK}
                    >
                      {contractor.email}
                    </a>
                  ) : (
                    "—"
                  )}
                </PropertyRow>
                <PropertyRow label={t("people:contractors.fields.phone")}>
                  {contractor.phone ? (
                    <a href={`tel:${contractor.phone}`} className={TEXT_LINK}>
                      {contractor.phone}
                    </a>
                  ) : (
                    "—"
                  )}
                </PropertyRow>
              </>
            )}
          </PropertyPanel>
        }
      >
        <div className="flex min-w-0 flex-col gap-8">
          {view === "skills" && (
            <RecordSection
              id="contractor-skills"
              title={t("people:contractors.skills.title")}
            >
              {contractor.skills.length === 0 ? (
                <SectionEmpty>
                  {t("people:contractors.skills.none")}
                </SectionEmpty>
              ) : (
                <SectionList>
                  {contractor.skills.map((held) => (
                    <li key={held.id}>
                      <ListRowStatic
                        title={held.name}
                        meta={
                          <SkillExpiry
                            expiresOn={held.expiresOn}
                            state={held.state}
                          />
                        }
                        actions={
                          keeps && (
                            <SkillMenu
                              name={held.name}
                              onRenew={() => setStep({ kind: "skill", held })}
                              onRemove={() =>
                                setStep({ kind: "removeSkill", held })
                              }
                            />
                          )
                        }
                      />
                    </li>
                  ))}
                </SectionList>
              )}
            </RecordSection>
          )}
          {view === "skills" && keeps && contractor.notes && (
            <RecordSection
              id="contractor-notes"
              title={t("people:contractors.fields.notes")}
            >
              <p className="whitespace-pre-wrap break-words rounded-md border border-border bg-card px-3 py-2.5 text-sm">
                {contractor.notes}
              </p>
            </RecordSection>
          )}
          {view === "tasks" && (
            <RecordSection
              id="contractor-tasks"
              title={t("people:contractors.tasks.title")}
            >
              {contractor.tasks.length === 0 ? (
                <SectionEmpty>
                  {t("people:contractors.tasks.none")}
                </SectionEmpty>
              ) : (
                <SectionList>
                  {contractor.tasks.map((task) => (
                    <li key={task.id}>
                      <ListRowStatic
                        number={task.key}
                        title={
                          <TaskLink workspaceId={workspaceId} task={task} />
                        }
                        meta={
                          <span className="text-muted-foreground text-xs">
                            {task.kind === "maintenance_order"
                              ? t("people:contractors.tasks.order")
                              : t("people:contractors.tasks.job")}
                          </span>
                        }
                      />
                    </li>
                  ))}
                </SectionList>
              )}
            </RecordSection>
          )}
        </div>
      </RecordPageShell>

      {step?.kind === "edit" && (
        <ContractorDialog
          workspaceId={workspaceId}
          contractor={contractor}
          onClose={close}
        />
      )}
      {step?.kind === "skill" && (
        <ContractorSkillDialog
          workspaceId={workspaceId}
          contractorId={contractor.id}
          skill={step.held}
          onClose={close}
        />
      )}
      <ConfirmDelete
        name={step?.kind === "removeSkill" ? step.held.name : ""}
        title={
          step?.kind === "removeSkill"
            ? t("people:contractors.skills.removeTitle", {
                skill: step.held.name,
              })
            : undefined
        }
        action={t("people:contractors.skills.remove")}
        description={t("people:contractors.skills.removeDescription")}
        open={step?.kind === "removeSkill"}
        onOpenChange={(open) => !open && close()}
        pending={removeSkill.isPending}
        onConfirm={() =>
          step?.kind === "removeSkill" &&
          removeSkill.mutate(step.held.skillId, {
            onSuccess: () => {
              toast.success(t("people:contractors.skills.removed"));
              close();
            },
            onError: (caught) => {
              failed(caught);
              close();
            },
          })
        }
      />
      <ConfirmDelete
        name={contractor.name}
        description={t("people:contractors.delete.description")}
        open={step?.kind === "delete"}
        onOpenChange={(open) => !open && close()}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => {
              toast.success(t("people:contractors.delete.done"));
              void navigate({
                to: "/dashboard/workspace/$workspaceId/people",
                params: { workspaceId },
                search: { tab: "contractors" },
              });
            },
            onError: (caught) => {
              close();
              // Still on an order, a job or a tool hand-out: offer inactive.
              if (caught instanceof HttpError && caught.status === 409) {
                toast.error(t("people:contractors.delete.inUse"), {
                  action: contractor.active
                    ? {
                        label: t("people:contractors.deactivate"),
                        onClick: toggleActive,
                      }
                    : undefined,
                });
                return;
              }
              failed(caught);
            },
          })
        }
      />
    </>
  );
}

function TaskLink({
  workspaceId,
  task,
}: {
  workspaceId: string;
  task: ContractorDetail["tasks"][number];
}) {
  if (task.recordId && task.kind === "maintenance_order") {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
        params={{ workspaceId, orderId: task.recordId }}
        className={TEXT_LINK}
      >
        {task.title}
      </Link>
    );
  }
  if (task.recordId && task.kind === "service_job") {
    return (
      <Link
        to="/dashboard/workspace/$workspaceId/service/jobs/$jobId"
        params={{ workspaceId, jobId: task.recordId }}
        className={TEXT_LINK}
      >
        {task.title}
      </Link>
    );
  }
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
      params={{ workspaceId, projectId: task.projectId, taskId: task.id }}
      className={TEXT_LINK}
    >
      {task.title}
    </Link>
  );
}

function SkillMenu({
  name,
  onRenew,
  onRemove,
}: {
  name: string;
  onRenew: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const label = t("people:contractors.skills.actionsFor", { skill: name });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuItem onClick={onRenew}>
          <GraduationCap aria-hidden />
          {t("people:contractors.skills.change")}
        </MenuItem>
        <MenuSeparator />
        <MenuItem variant="destructive" onClick={onRemove}>
          <Trash2 aria-hidden />
          {t("people:contractors.skills.remove")}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function TabCount({ count }: { count: number }) {
  return (
    <span className="text-muted-foreground text-xs tabular-nums">{count}</span>
  );
}
