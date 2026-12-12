import { useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AddressSelect,
  ContactSelect,
} from "@/components/customers/customer-parts";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import ProjectMemberPicker from "@/components/project/project-member-picker";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  CreatedJob,
  CreateJobInput,
  ServiceCoverage,
  ServiceWorkSite,
} from "@/fetchers/service/jobs";
import { useCreateJob } from "@/hooks/mutations/service/use-job-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { useServiceSettings } from "@/hooks/queries/service/use-jobs";
import { useUnit } from "@/hooks/queries/service/use-units";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  COVERAGES,
  choices,
  PRIORITIES,
  useJobCall,
  useJobLabels,
  WORK_SITES,
} from "./job-ui";
import { UnitPicker, WarrantyBadge } from "./unit-picker";

/** What a new job already knows from where it is made. */
export type JobStart = {
  customerId?: string | null;
  unitId?: string | null;
  returnId?: string | null;
  title?: string;
  /** The task that becomes the job's card; its title and project count. */
  task?: { id: string; key: string };
};

type Draft = {
  title: string;
  customerId: string | null;
  unitId: string | null;
  problem: string;
  workSite: ServiceWorkSite;
  dueDate: string;
  projectId: string | null;
  assigneeId: string | null;
  /** Null: from the unit's warranty. */
  coverage: ServiceCoverage | null;
  priority: string;
  contactId: string | null;
  customerSiteId: string | null;
  customerReference: string;
};

const draftOf = (start: JobStart | undefined): Draft => ({
  title: start?.title ?? "",
  customerId: start?.customerId ?? null,
  unitId: start?.unitId ?? null,
  problem: "",
  // A return came back to us; everything else starts at the customer.
  workSite: start?.returnId ? "depot" : "customer_site",
  dueDate: "",
  projectId: null,
  assigneeId: null,
  coverage: null,
  priority: "no-priority",
  contactId: null,
  customerSiteId: null,
  customerReference: "",
});

/**
 * Makes a service job. The project comes from the settings and the coverage
 * from the unit's warranty; what most jobs don't need is behind "More".
 */
export function JobCreateDialog({
  workspaceId,
  open,
  onOpenChange,
  defaults,
  onCreated,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaults?: JobStart;
  /** Left out: the new job's page opens. */
  onCreated?: (job: CreatedJob) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const navigate = useNavigate();
  const labels = useJobLabels();
  const create = useCreateJob(workspaceId);
  const call = useJobCall();
  const settings = useServiceSettings(workspaceId, open);
  const { data: projects } = useGetProjects({ workspaceId });
  const [draft, setDraft] = useState<Draft>(() => draftOf(defaults));
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unit = useUnit(workspaceId, open ? draft.unitId : null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    setDraft(draftOf(defaults));
    setMore(false);
    setError(null);
  }, [open]);

  // A unit says whose it is, also when the page only knew the unit.
  const owner = unit.data?.customer.id ?? null;
  const customerId = draft.customerId ?? owner;

  const set = (patch: Partial<Draft>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const task = defaults?.task;
  const usualProject = settings.data?.jobProject?.id ?? null;
  const projectId = draft.projectId ?? usualProject;
  // Asked up front only while the settings name no project.
  const askProject = !task && settings.data !== undefined && !usualProject;
  const ready =
    Boolean(draft.title.trim()) &&
    customerId !== null &&
    (Boolean(task) || projectId !== null);

  const submit = () => {
    if (!ready || !customerId) return;
    setError(null);
    const what: CreateJobInput = {
      title: draft.title.trim(),
      customerId,
      unitId: draft.unitId,
      problem: orNull(draft.problem),
      workSite: draft.workSite,
      ...(draft.dueDate ? { dueDate: draft.dueDate } : {}),
      ...(task ? { taskId: task.id } : { projectId: projectId ?? undefined }),
      ...(defaults?.returnId ? { returnId: defaults.returnId } : {}),
      ...(draft.assigneeId ? { assigneeIds: [draft.assigneeId] } : {}),
      ...(draft.coverage ? { coverage: draft.coverage } : {}),
      ...(draft.priority === "no-priority"
        ? {}
        : { priority: draft.priority as CreateJobInput["priority"] }),
      // Left out, the customer's main contact is the job's.
      ...(draft.contactId ? { contactId: draft.contactId } : {}),
      customerSiteId: draft.customerSiteId,
      customerReference: orNull(draft.customerReference),
    };
    void call.run(
      what,
      async (extra) => {
        const job = await create.mutateAsync({ ...what, ...extra });
        toast.success(t("service:jobs.toast.created", { number: job.number }));
        onOpenChange(false);
        if (onCreated) {
          onCreated(job);
        } else {
          void navigate({
            to: "/dashboard/workspace/$workspaceId/service/jobs/$jobId",
            params: { workspaceId, jobId: job.id },
          });
        }
      },
      setError,
    );
  };

  const projectField = !task && (
    <FormField
      id={id("project")}
      label={t("service:jobs.fields.project")}
      hint={t("service:jobs.create.projectHint")}
    >
      <OptionSelect
        id={id("project")}
        value={projectId}
        onChange={(value) => set({ projectId: value })}
        noneLabel={
          usualProject ? undefined : t("service:jobs.create.chooseProject")
        }
        options={(projects ?? []).map((project) => ({
          value: project.id,
          label: project.name,
        }))}
      />
    </FormField>
  );

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("service:jobs.create.title")}
        description={
          task
            ? t("service:jobs.create.taskDescription", { key: task.key })
            : t("service:jobs.create.description")
        }
        submitLabel={t("service:jobs.create.submit")}
        submitDisabled={!ready}
        pending={call.pending}
        error={error}
        onSubmit={submit}
      >
        {!task && (
          <FormField id={id("title")} label={t("service:jobs.fields.title")}>
            <Input
              id={id("title")}
              value={draft.title}
              maxLength={200}
              autoComplete="off"
              placeholder={t("service:jobs.create.titlePlaceholder")}
              onChange={(event) => set({ title: event.target.value })}
            />
          </FormField>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("customer")}
            label={t("service:jobs.fields.customer")}
          >
            <CustomerPicker
              id={id("customer")}
              workspaceId={workspaceId}
              value={customerId}
              allowCreate
              // What a return or a unit is about stays with its customer.
              disabled={Boolean(defaults?.returnId)}
              onChange={(next) =>
                set({
                  customerId: next,
                  contactId: null,
                  customerSiteId: null,
                  ...(next === customerId ? {} : { unitId: null }),
                })
              }
            />
          </FormField>
          <FormField
            id={id("unit")}
            label={t("service:jobs.fields.unit")}
            hint={
              unit.data && draft.unitId ? (
                <WarrantyBadge unit={unit.data} />
              ) : undefined
            }
          >
            <UnitPicker
              id={id("unit")}
              workspaceId={workspaceId}
              customerId={customerId}
              value={draft.unitId}
              noneLabel={t("service:jobs.create.noUnit")}
              onChange={(unitId, picked) =>
                set({
                  unitId,
                  ...(picked ? { customerId: picked.customer.id } : {}),
                })
              }
            />
          </FormField>
        </div>
        <FormField
          id={id("problem")}
          label={t("service:jobs.fields.problem")}
          hint={t("service:jobs.create.problemHint")}
        >
          <Textarea
            id={id("problem")}
            rows={3}
            maxLength={10_000}
            value={draft.problem}
            onChange={(event) => set({ problem: event.target.value })}
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField id={id("site")} label={t("service:jobs.fields.workSite")}>
            <OptionSelect
              id={id("site")}
              value={draft.workSite}
              onChange={(value) =>
                value && set({ workSite: value as ServiceWorkSite })
              }
              options={choices(WORK_SITES, labels.workSite)}
            />
          </FormField>
          <FormField id={id("due")} label={t("service:jobs.fields.dueDate")}>
            <Input
              id={id("due")}
              type="date"
              value={draft.dueDate}
              onChange={(event) => set({ dueDate: event.target.value })}
            />
          </FormField>
        </div>
        {askProject && projectField}
        <div className="space-y-4">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ms-2"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            <ChevronRight
              aria-hidden
              className={cn("transition-transform", more && "rotate-90")}
            />
            {t("service:jobs.create.more")}
          </Button>
          {more && (
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={id("person")}
                label={t("service:jobs.fields.technician")}
              >
                <ProjectMemberPicker
                  id={id("person")}
                  workspaceId={workspaceId}
                  value={draft.assigneeId}
                  label={t("service:jobs.fields.technician")}
                  noneLabel={t("service:jobs.nobody")}
                  onChange={(assigneeId) => set({ assigneeId })}
                />
              </FormField>
              <FormField
                id={id("coverage")}
                label={t("service:jobs.fields.coverage")}
              >
                <OptionSelect
                  id={id("coverage")}
                  value={draft.coverage}
                  noneLabel={t("service:jobs.create.fromWarranty")}
                  onChange={(value) =>
                    set({ coverage: value as ServiceCoverage | null })
                  }
                  options={choices(COVERAGES, labels.coverage)}
                />
              </FormField>
              <FormField
                id={id("contact")}
                label={t("service:jobs.fields.contact")}
              >
                <ContactSelect
                  id={id("contact")}
                  workspaceId={workspaceId}
                  customerId={customerId}
                  value={draft.contactId}
                  onChange={(contactId) => set({ contactId })}
                />
              </FormField>
              <FormField
                id={id("address")}
                label={t("service:jobs.fields.address")}
              >
                <AddressSelect
                  id={id("address")}
                  workspaceId={workspaceId}
                  customerId={customerId}
                  value={draft.customerSiteId}
                  onChange={(customerSiteId) => set({ customerSiteId })}
                />
              </FormField>
              <FormField
                id={id("priority")}
                label={t("service:jobs.fields.priority")}
              >
                <OptionSelect
                  id={id("priority")}
                  value={draft.priority}
                  onChange={(value) =>
                    set({ priority: value ?? "no-priority" })
                  }
                  options={choices(PRIORITIES, labels.priority)}
                />
              </FormField>
              <FormField
                id={id("reference")}
                label={t("service:jobs.fields.customerReference")}
              >
                <Input
                  id={id("reference")}
                  maxLength={200}
                  value={draft.customerReference}
                  onChange={(event) =>
                    set({ customerReference: event.target.value })
                  }
                />
              </FormField>
              {!askProject && projectField}
            </div>
          )}
        </div>
      </FormDialog>
      {call.dialog}
    </>
  );
}
