import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { StockItemPicker } from "@/components/inventory/pickers";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { WorkCenterOptions } from "@/components/maintenance/maintenance-pickers";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { SkillDetail, SkillRequirement } from "@/fetchers/people/skills";
import {
  useCreateSkill,
  useSkillMutations,
} from "@/hooks/mutations/people/use-skill-mutations";
import { useProcesses } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { LEVELS, useLevelLabels } from "./people-ui";

const readDays = (text: string) =>
  text.trim() === ""
    ? null
    : /^\d{1,4}$/.test(text.trim())
      ? Number(text)
      : Number.NaN;

/** A new skill, or the words and the process of one. */
export function SkillDialog({
  workspaceId,
  skill,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  skill: SkillDetail | null;
  onClose: () => void;
  onCreated?: (skillId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { canReadWorkCenters } = useWorkspacePermission();
  const processes = useProcesses(workspaceId, canReadWorkCenters());
  const create = useCreateSkill(workspaceId);
  const { update } = useSkillMutations(workspaceId, skill?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: skill?.name ?? "",
    description: skill?.description ?? "",
    processId: skill?.process?.id ?? null,
    validDays: skill?.validDays ? String(skill.validDays) : "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const days = readDays(form.validDays);
  const wrongDays = days !== null && !(days >= 1 && days <= 3650);

  const submit = async () => {
    setError(null);
    const input = {
      name: form.name.trim(),
      description: orNull(form.description),
      processId: form.processId,
      validDays: days,
    };
    try {
      if (skill) {
        await update.mutateAsync(input);
        toast.success(t("people:skills.saved"));
      } else {
        const created = await create.mutateAsync(input);
        toast.success(t("people:skills.created"));
        onCreated?.(created.id);
      }
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:skills.failed")));
    }
  };

  const options = (processes.data?.items ?? [])
    .filter((process) => process.active || process.id === form.processId)
    .map((process) => ({ value: process.id, label: process.name }));
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={skill ? t("people:skills.edit") : t("people:skills.add")}
      submitLabel={t("people:skills.save")}
      submitDisabled={!form.name.trim() || wrongDays}
      pending={create.isPending || update.isPending}
      error={wrongDays ? t("people:skills.daysRange") : error}
      onSubmit={() => void submit()}
    >
      <FormField id={`${id}-name`} label={t("people:skills.name")}>
        <Input
          id={`${id}-name`}
          autoFocus
          required
          maxLength={120}
          value={form.name}
          placeholder={t("people:skills.namePlaceholder")}
          onChange={(event) => set("name", event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-about`} label={t("people:skills.description")}>
        <Textarea
          id={`${id}-about`}
          rows={2}
          maxLength={2000}
          value={form.description}
          onChange={(event) => set("description", event.target.value)}
        />
      </FormField>
      {(options.length > 0 || form.processId) && (
        <FormField
          id={`${id}-process`}
          label={t("people:skills.process")}
          hint={t("people:skills.processHint")}
        >
          <OptionSelect
            id={`${id}-process`}
            noneLabel={t("people:skills.noProcess")}
            value={form.processId}
            onChange={(value) => set("processId", value)}
            options={options}
          />
        </FormField>
      )}
      <FormField
        id={`${id}-days`}
        label={t("people:skills.validDays")}
        hint={t("people:skills.validDaysHint")}
      >
        <Input
          id={`${id}-days`}
          inputMode="numeric"
          maxLength={4}
          className="sm:max-w-40"
          value={form.validDays}
          onChange={(event) => set("validDays", event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** Work that asks for the skill: one work center or one item. */
export function RequirementDialog({
  workspaceId,
  skillId,
  requirement,
  onClose,
}: {
  workspaceId: string;
  skillId: string;
  requirement: SkillRequirement | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const levels = useLevelLabels();
  const { canReadStock, canReadWorkCenters } = useWorkspacePermission();
  const { setRequirement } = useSkillMutations(workspaceId, skillId);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    kind: requirement?.item ? ("item" as const) : ("center" as const),
    workCenterId: requirement?.workCenter?.id ?? null,
    itemId: requirement?.item?.id ?? null,
    minLevel: requirement?.minLevel ?? 2,
    policy: requirement?.policy ?? ("block" as const),
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const of = form.kind === "item" ? form.itemId : form.workCenterId;
  const policies = useSkillPolicyLabels();

  const submit = async () => {
    if (!of) return;
    setError(null);
    try {
      await setRequirement.mutateAsync({
        ...(form.kind === "item" ? { itemId: of } : { workCenterId: of }),
        minLevel: form.minLevel,
        policy: form.policy,
      });
      toast.success(t("people:skills.saved"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:skills.failed")));
    }
  };

  const named =
    requirement?.workCenter?.name ??
    (requirement?.item &&
      `${requirement.item.number} · ${requirement.item.name}`);
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={named ?? t("people:skills.needs.add")}
      submitLabel={t("people:skills.save")}
      submitDisabled={!of}
      pending={setRequirement.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {!requirement && (
        <>
          <FormField id={`${id}-kind`} label={t("people:skills.needs.where")}>
            <OptionSelect
              id={`${id}-kind`}
              value={form.kind}
              onChange={(value) =>
                set("kind", value === "item" ? "item" : "center")
              }
              options={[
                ...(canReadWorkCenters()
                  ? [
                      {
                        value: "center",
                        label: t("people:skills.needs.workCenter"),
                      },
                    ]
                  : []),
                ...(canReadStock()
                  ? [{ value: "item", label: t("people:skills.needs.item") }]
                  : []),
              ]}
            />
          </FormField>
          {form.kind === "center" ? (
            <FormField
              id={`${id}-center`}
              label={t("people:skills.needs.workCenter")}
            >
              <WorkCenterOptions
                id={`${id}-center`}
                workspaceId={workspaceId}
                noneLabel={t("people:skills.needs.choose")}
                value={form.workCenterId}
                onChange={(value) => set("workCenterId", value)}
              />
            </FormField>
          ) : (
            <FormField id={`${id}-item`} label={t("people:skills.needs.item")}>
              <StockItemPicker
                id={`${id}-item`}
                workspaceId={workspaceId}
                value={form.itemId}
                onChange={(value) => set("itemId", value)}
              />
            </FormField>
          )}
        </>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${id}-level`} label={t("people:skills.needs.level")}>
          <OptionSelect
            id={`${id}-level`}
            value={String(form.minLevel)}
            onChange={(value) => value && set("minLevel", Number(value))}
            options={LEVELS.map((level) => ({
              value: String(level),
              label: levels[level] ?? "",
            }))}
          />
        </FormField>
        <FormField id={`${id}-policy`} label={t("people:skills.needs.without")}>
          <OptionSelect
            id={`${id}-policy`}
            value={form.policy}
            onChange={(value) =>
              set("policy", value === "warn" ? "warn" : "block")
            }
            options={[
              { value: "block", label: policies.block },
              { value: "warn", label: policies.warn },
            ]}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

export function useSkillPolicyLabels() {
  const { t } = useTranslation();
  return {
    block: t("people:skills.policy.block"),
    warn: t("people:skills.policy.warn"),
  };
}
