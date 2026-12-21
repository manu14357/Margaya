import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SitePicker } from "@/components/inventory/pickers";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  ContractorDetail,
  ContractorKind,
} from "@/fetchers/people/contractors";
import {
  useContractorMutations,
  useCreateContractor,
} from "@/hooks/mutations/people/use-contractor-mutations";
import { toast } from "@/lib/toast";
import { useContractorKindLabels } from "./contractor-ui";
import { SkillPicker } from "./person-picker";

/** A new contractor or partner, or the details of one. */
export function ContractorDialog({
  workspaceId,
  contractor,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  contractor: ContractorDetail | null;
  onClose: () => void;
  onCreated?: (contractorId: string) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kinds = useContractorKindLabels();
  const create = useCreateContractor(workspaceId);
  const { update } = useContractorMutations(workspaceId, contractor?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: contractor?.name ?? "",
    company: contractor?.company ?? "",
    kind: (contractor?.kind ?? "contractor") as ContractorKind,
    email: contractor?.email ?? "",
    phone: contractor?.phone ?? "",
    siteId: contractor?.site?.id ?? null,
    accessFrom: contractor?.accessFrom ?? "",
    accessUntil: contractor?.accessUntil ?? "",
    notes: contractor?.notes ?? "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const backwards =
    !!form.accessFrom &&
    !!form.accessUntil &&
    form.accessUntil < form.accessFrom;

  const submit = async () => {
    setError(null);
    const input = {
      name: form.name.trim(),
      company: orNull(form.company),
      kind: form.kind,
      email: orNull(form.email),
      phone: orNull(form.phone),
      siteId: form.siteId,
      accessFrom: form.accessFrom || null,
      accessUntil: form.accessUntil || null,
      notes: orNull(form.notes),
    };
    try {
      if (contractor) {
        await update.mutateAsync(input);
        toast.success(t("people:contractors.saved"));
      } else {
        const created = await create.mutateAsync(input);
        toast.success(t("people:contractors.created"));
        onCreated?.(created.id);
      }
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:contractors.failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        contractor ? t("people:contractors.edit") : t("people:contractors.add")
      }
      submitLabel={t("people:contractors.save")}
      submitDisabled={!form.name.trim() || backwards}
      pending={create.isPending || update.isPending}
      error={backwards ? t("people:contractors.access.backwards") : error}
      onSubmit={() => void submit()}
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
        <FormField
          id={`${id}-name`}
          label={t("people:contractors.fields.name")}
        >
          <Input
            id={`${id}-name`}
            autoFocus
            required
            maxLength={120}
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-kind`}
          label={t("people:contractors.fields.kind")}
        >
          <OptionSelect
            id={`${id}-kind`}
            value={form.kind}
            onChange={(value) => value && set("kind", value as ContractorKind)}
            options={[
              { value: "contractor", label: kinds.contractor },
              { value: "partner", label: kinds.partner },
            ]}
          />
        </FormField>
      </div>
      <FormField
        id={`${id}-company`}
        label={t("people:contractors.fields.company")}
      >
        <Input
          id={`${id}-company`}
          maxLength={120}
          value={form.company}
          onChange={(event) => set("company", event.target.value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-email`}
          label={t("people:contractors.fields.email")}
        >
          <Input
            id={`${id}-email`}
            type="email"
            maxLength={254}
            value={form.email}
            onChange={(event) => set("email", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-phone`}
          label={t("people:contractors.fields.phone")}
        >
          <Input
            id={`${id}-phone`}
            type="tel"
            maxLength={60}
            value={form.phone}
            onChange={(event) => set("phone", event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={`${id}-site`} label={t("people:contractors.fields.site")}>
        <SitePicker
          id={`${id}-site`}
          workspaceId={workspaceId}
          noneLabel={t("people:contractors.noSite")}
          value={form.siteId}
          onChange={(value) => set("siteId", value)}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-from`}
          label={t("people:contractors.fields.accessFrom")}
        >
          <Input
            id={`${id}-from`}
            type="date"
            value={form.accessFrom}
            onChange={(event) => set("accessFrom", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-until`}
          label={t("people:contractors.fields.accessUntil")}
          hint={t("people:contractors.access.hint")}
        >
          <Input
            id={`${id}-until`}
            type="date"
            min={form.accessFrom || undefined}
            value={form.accessUntil}
            onChange={(event) => set("accessUntil", event.target.value)}
          />
        </FormField>
      </div>
      <FormField
        id={`${id}-notes`}
        label={t("people:contractors.fields.notes")}
      >
        <Textarea
          id={`${id}-notes`}
          rows={3}
          maxLength={5000}
          value={form.notes}
          onChange={(event) => set("notes", event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

/** A skill the contractor holds, until when; again for one they hold. */
export function ContractorSkillDialog({
  workspaceId,
  contractorId,
  skill,
  onClose,
}: {
  workspaceId: string;
  contractorId: string;
  /** A held skill to change; null adds one. */
  skill: {
    skillId: string;
    name: string;
    expiresOn: string | null;
    note: string | null;
  } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { setSkill } = useContractorMutations(workspaceId, contractorId);
  const [error, setError] = useState<string | null>(null);
  const [skillId, setSkillId] = useState<string | null>(skill?.skillId ?? null);
  const [expiresOn, setExpiresOn] = useState(skill?.expiresOn ?? "");
  const [note, setNote] = useState(skill?.note ?? "");

  const submit = async () => {
    if (!skillId) return;
    setError(null);
    try {
      await setSkill.mutateAsync({
        skillId,
        expiresOn: expiresOn || null,
        note: orNull(note),
      });
      toast.success(t("people:contractors.skills.saved"));
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:contractors.failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        skill
          ? t("people:contractors.skills.editTitle", { skill: skill.name })
          : t("people:contractors.skills.add")
      }
      submitLabel={t("people:contractors.save")}
      submitDisabled={!skillId}
      pending={setSkill.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {!skill && (
        <FormField
          id={`${id}-skill`}
          label={t("people:contractors.skills.skill")}
        >
          <SkillPicker
            id={`${id}-skill`}
            workspaceId={workspaceId}
            value={skillId}
            onChange={setSkillId}
          />
        </FormField>
      )}
      <FormField
        id={`${id}-expires`}
        label={t("people:contractors.skills.lastDay")}
        hint={t("people:contractors.skills.emptyForGood")}
      >
        <Input
          id={`${id}-expires`}
          type="date"
          value={expiresOn}
          onChange={(event) => setExpiresOn(event.target.value)}
        />
      </FormField>
      <FormField id={`${id}-note`} label={t("people:contractors.skills.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}
