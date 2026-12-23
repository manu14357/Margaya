import { Lock } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { RecordFiles } from "@/components/record-page/record-files";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { HeldSkill } from "@/fetchers/people/skills";
import { useHeldSkillMutations } from "@/hooks/mutations/people/use-skill-mutations";
import { useSkills } from "@/hooks/queries/people/use-skills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { addDays, dayOf } from "@/lib/schedule/zoned";
import { toast } from "@/lib/toast";
import { HELD_SKILL_RECORD, LEVELS, useLevelLabels } from "./people-ui";
import { MemberChecklist, SkillPicker } from "./person-picker";

const ownDay = () =>
  dayOf(Date.now(), Intl.DateTimeFormat().resolvedOptions().timeZone);

/** Which skill, how long it lasts and who has it already. */
export type GiveTarget = {
  skill: { id: string; name: string; validDays: number | null } | null;
  /** Renewing or changing this one; new when left out. */
  held?: HeldSkill | null;
  /** Given to this person, on their own page. */
  person?: { id: string; name: string };
  holders?: readonly HeldSkill[];
};

/** Gives a skill to people, or renews it for one. */
export function GiveSkillDialog({
  workspaceId,
  target,
  onClose,
}: {
  workspaceId: string;
  target: GiveTarget;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const levels = useLevelLabels();
  const { give } = useHeldSkillMutations(workspaceId);
  const { held, person, holders = [] } = target;
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    skillId: target.skill?.id ?? null,
    userIds: held ? [held.person.id] : person ? [person.id] : [],
    level: held?.level ?? 2,
    trainedOn: ownDay(),
    /** Empty: worked out from how long the skill lasts. */
    expiresOn: "",
    note: held?.note ?? "",
  });
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) =>
    setForm((before) => ({ ...before, [key]: value }));
  const skills = useSkills(workspaceId, !target.skill);
  const chosen =
    target.skill ?? skills.data?.skills.find(({ id }) => id === form.skillId);
  const validDays = chosen?.validDays ?? null;
  const worksOut =
    validDays && form.trainedOn ? addDays(form.trainedOn, validDays) : null;

  const submit = async () => {
    if (!form.skillId) return;
    setError(null);
    try {
      const { given, renewed } = await give.mutateAsync({
        skillId: form.skillId,
        userIds: form.userIds,
        level: form.level,
        trainedOn: form.trainedOn,
        ...(form.expiresOn && { expiresOn: form.expiresOn }),
        note: orNull(form.note),
      });
      toast.success(
        held
          ? t("people:skills.give.changed")
          : t("people:skills.give.done", { count: given + renewed }),
      );
      onClose();
    } catch (caught) {
      setError(errorText(caught, t("people:skills.failed")));
    }
  };

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        held
          ? t("people:skills.give.renewTitle", { name: held.person.name })
          : target.skill
            ? t("people:skills.give.title", { skill: target.skill.name })
            : t("people:skills.give.personTitle", { name: person?.name ?? "" })
      }
      description={held ? t("people:skills.give.renewHint") : undefined}
      submitLabel={t("people:skills.save")}
      submitDisabled={
        !form.skillId || form.userIds.length === 0 || !form.trainedOn
      }
      pending={give.isPending}
      error={error}
      onSubmit={() => void submit()}
    >
      {!target.skill && (
        <FormField id={`${id}-skill`} label={t("people:skills.one")}>
          <SkillPicker
            id={`${id}-skill`}
            workspaceId={workspaceId}
            value={form.skillId}
            onChange={(value) => set("skillId", value)}
          />
        </FormField>
      )}
      {!held && !person && (
        <MemberChecklist
          workspaceId={workspaceId}
          label={t("people:skills.give.to")}
          value={form.userIds}
          onChange={(userIds) => set("userIds", userIds)}
          mark={(userId) =>
            holders.some((holder) => holder.person.id === userId)
              ? t("people:skills.give.hasIt")
              : null
          }
        />
      )}
      <FormField
        id={`${id}-level`}
        label={t("people:skills.level")}
        hint={t("people:skills.levelHint")}
      >
        <OptionSelect
          id={`${id}-level`}
          value={String(form.level)}
          onChange={(value) => value && set("level", Number(value))}
          options={LEVELS.map((level) => ({
            value: String(level),
            label: levels[level] ?? "",
          }))}
        />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`${id}-trained`} label={t("people:skills.trainedOn")}>
          <Input
            id={`${id}-trained`}
            type="date"
            required
            max={ownDay()}
            value={form.trainedOn}
            onChange={(event) => set("trainedOn", event.target.value)}
          />
        </FormField>
        <FormField
          id={`${id}-expires`}
          label={t("people:skills.lastDay")}
          hint={
            validDays
              ? t("people:skills.give.worksOut", { count: validDays })
              : t("people:skills.give.emptyForGood")
          }
        >
          <Input
            id={`${id}-expires`}
            type="date"
            min={form.trainedOn}
            value={form.expiresOn || worksOut || ""}
            onChange={(event) => set("expiresOn", event.target.value)}
          />
        </FormField>
      </div>
      <FormField id={`${id}-note`} label={t("people:skills.note")}>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={1000}
          value={form.note}
          onChange={(event) => set("note", event.target.value)}
        />
      </FormField>
      <p className="flex items-start gap-2 text-muted-foreground text-xs">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t("people:skills.proofPrivate")}
      </p>
    </FormDialog>
  );
}

/** The certificate files of one person's skill. */
export function CertificateDialog({
  workspaceId,
  held,
  onClose,
}: {
  workspaceId: string;
  held: HeldSkill;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { canUpdateSkills } = useWorkspacePermission();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {t("people:skills.certificates.title", {
              name: held.person.name,
              skill: held.skill.name,
            })}
          </DialogTitle>
          <DialogDescription>
            {t("people:skills.proofPrivate")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <RecordFiles
            workspaceId={workspaceId}
            recordType={HELD_SKILL_RECORD}
            recordId={held.id}
            canEdit={canUpdateSkills()}
            title={t("people:skills.certificates.files")}
            compact
          />
        </DialogPanel>
      </DialogContent>
    </Dialog>
  );
}
