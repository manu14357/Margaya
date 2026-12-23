import {
  Award,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ConfirmDelete,
  errorText,
  ListRowStatic,
  MetaLine,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { HeldSkill } from "@/fetchers/people/skills";
import { useHeldSkillMutations } from "@/hooks/mutations/people/use-skill-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";
import { CertificateDialog, GiveSkillDialog } from "./held-skill-dialogs";
import {
  LevelBadge,
  PersonLine,
  personLink,
  SkillExpiry,
  skillLink,
} from "./people-ui";

/**
 * Who has a skill, or which skills somebody has: level, until when, the
 * certificate. The note and the files only where the API gives them.
 */
export function HeldSkillRows({
  workspaceId,
  held,
  show,
}: {
  workspaceId: string;
  held: readonly HeldSkill[];
  show: "person" | "skill" | "both";
}) {
  const { t } = useTranslation();
  const day = useDay();
  const { canUpdateSkills } = useWorkspacePermission();
  const { take } = useHeldSkillMutations(workspaceId);
  const [step, setStep] = useState<{
    kind: "renew" | "files" | "take";
    held: HeldSkill;
  } | null>(null);
  const keeps = canUpdateSkills();
  const close = () => setStep(null);

  const rowActions = (one: HeldSkill) => {
    if (!keeps) {
      return one.seesProof ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("people:skills.certificates.open")}
          title={t("people:skills.certificates.open")}
          onClick={() => setStep({ kind: "files", held: one })}
        >
          <Paperclip aria-hidden />
        </Button>
      ) : undefined;
    }
    const label = t("people:skills.actionsFor", {
      name: show === "skill" ? one.skill.name : one.person.name,
    });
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
          <MenuItem onClick={() => setStep({ kind: "renew", held: one })}>
            <RefreshCw aria-hidden />
            {t("people:skills.give.renew")}
          </MenuItem>
          <MenuItem onClick={() => setStep({ kind: "files", held: one })}>
            <Award aria-hidden />
            {t("people:skills.certificates.open")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem
            variant="destructive"
            onClick={() => setStep({ kind: "take", held: one })}
          >
            <Trash2 aria-hidden />
            {t("people:skills.take.action")}
          </MenuItem>
        </MenuPopup>
      </Menu>
    );
  };

  return (
    <>
      <ul className="divide-y divide-border/50">
        {held.map((one) => (
          <li key={one.id}>
            <ListRowStatic
              title={
                show === "skill" ? (
                  skillLink(workspaceId, one.skill.id, one.skill.name)
                ) : (
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2">
                    {personLink(
                      workspaceId,
                      one.person.id,
                      <PersonLine person={one.person}>
                        {one.person.title}
                      </PersonLine>,
                    )}
                    {show === "both" &&
                      skillLink(workspaceId, one.skill.id, one.skill.name)}
                  </span>
                )
              }
              meta={
                <>
                  <MetaLine
                    parts={[
                      one.note && (
                        <span
                          key="note"
                          className="max-w-40 truncate"
                          title={one.note}
                        >
                          {one.note}
                        </span>
                      ),
                      one.files !== null &&
                        one.files > 0 &&
                        t("people:skills.certificates.count", {
                          count: one.files,
                        }),
                      t("people:skills.trained", { date: day(one.trainedOn) }),
                    ]}
                  />
                  <SkillExpiry expiresOn={one.expiresOn} state={one.state} />
                  <LevelBadge level={one.level} />
                </>
              }
              actions={rowActions(one)}
            />
          </li>
        ))}
      </ul>
      {step?.kind === "renew" && (
        <GiveSkillDialog
          workspaceId={workspaceId}
          target={{ skill: step.held.skill, held: step.held }}
          onClose={close}
        />
      )}
      {step?.kind === "files" && (
        <CertificateDialog
          workspaceId={workspaceId}
          held={step.held}
          onClose={close}
        />
      )}
      <ConfirmDelete
        name={step?.held.skill.name ?? ""}
        title={t("people:skills.take.title", {
          name: step?.held.person.name ?? "",
          skill: step?.held.skill.name ?? "",
        })}
        action={t("people:skills.take.action")}
        description={t("people:skills.take.description")}
        open={step?.kind === "take"}
        onOpenChange={(open) => !open && close()}
        pending={take.isPending}
        onConfirm={() =>
          step &&
          take.mutate(
            { skillId: step.held.skill.id, userId: step.held.person.id },
            {
              onSuccess: () => {
                toast.success(t("people:skills.take.done"));
                close();
              },
              onError: (caught) =>
                toast.error(errorText(caught, t("people:skills.failed"))),
            },
          )
        }
      />
    </>
  );
}
